import { execFile } from "node:child_process";
import dns from "node:dns";
import { promisify } from "node:util";
import { MongoClient } from "mongodb";
import { env } from "./env.js";

const execFileAsync = promisify(execFile);

let client = null;
let dbInstance = null;

export const COLLECTIONS = {
  USERS: "users",
  CATEGORIES: "categories",
  LISTINGS: "listings",
  ORDERS: "orders",
  PAYMENTS: "payments",
  REVIEWS: "reviews",
  SELLER_APPLICATIONS: "sellerApplications",
  NOTIFICATIONS: "notifications",
};

/**
 * Redact credentials from any MongoDB URI if present in error messages.
 */
export function redactMongoUri(text) {
  return String(text || "").replace(/(mongodb(?:\+srv)?:\/\/)([^/@\s]+@)/gi, "$1***:***@");
}

function validateMongoUri(uri) {
  const trimmedUri = typeof uri === "string" ? uri.trim() : "";
  if (!trimmedUri) {
    throw new Error("MONGODB_URI is not configured. Please set it in .env.");
  }
  if (!trimmedUri.startsWith("mongodb://") && !trimmedUri.startsWith("mongodb+srv://")) {
    throw new Error("Invalid MONGODB_URI format. Must start with 'mongodb://' or 'mongodb+srv://'.");
  }
  if (/<[^>]+>/.test(trimmedUri)) {
    throw new Error(
      "MONGODB_URI contains placeholder values. Replace <username>, <password>, and <cluster> with your actual MongoDB connection details."
    );
  }
  if (trimmedUri.startsWith("mongodb+srv://")) {
    const hostPart = extractSrvHost(trimmedUri);
    if (/:\d+/.test(hostPart)) {
      throw new Error(
        "Invalid MONGODB_URI: 'mongodb+srv://' URIs cannot contain a port number (such as ':27017'). Remove the port from the cluster hostname."
      );
    }
  }
  return trimmedUri;
}

function extractSrvHost(uri) {
  const afterScheme = uri.slice("mongodb+srv://".length);
  const hostAndPath = afterScheme.includes("@")
    ? afterScheme.slice(afterScheme.lastIndexOf("@") + 1)
    : afterScheme;
  return hostAndPath.split(/[/?]/)[0];
}

async function getWindowsDnsServers() {
  if (process.platform !== "win32") return [];
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object { $_.ServerAddresses.Count -gt 0 } | ForEach-Object { $_.ServerAddresses }) -join ','",
      ],
      { timeout: 3000 }
    );
    return stdout
      .trim()
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s && !/^127\./.test(s));
  } catch {
    return [];
  }
}

function isDnsSrvError(err) {
  const msg = String(err?.message || "");
  return /querySrv|queryTxt|ECONNREFUSED|ETIMEOUT|ENOTFOUND|ESERVFAIL/i.test(msg);
}

async function resolveSrvAndTxt(host, servers = null) {
  const resolver = new dns.promises.Resolver({ timeout: 2500, tries: 1 });
  if (Array.isArray(servers) && servers.length > 0) {
    resolver.setServers(servers);
  }
  await resolver.resolveSrv(`_mongodb._tcp.${host}`);
  await resolver.resolveTxt(host);
}

async function resolveStandardUriViaWindowsDns(srvUri) {
  if (process.platform !== "win32") return null;
  const host = extractSrvHost(srvUri);
  if (!/^[a-zA-Z0-9.-]+$/.test(host)) return null;

  let hosts = "";
  let txtStr = "";

  // Fast DNS-over-HTTPS lookup (<300ms) before spawning PowerShell
  try {
    const [srvRes, txtRes] = await Promise.all([
      fetch(`https://cloudflare-dns.com/dns-query?name=_mongodb._tcp.${host}&type=SRV`, {
        headers: { Accept: "application/dns-json" },
        signal: AbortSignal.timeout(3000),
      }),
      fetch(`https://cloudflare-dns.com/dns-query?name=${host}&type=TXT`, {
        headers: { Accept: "application/dns-json" },
        signal: AbortSignal.timeout(3000),
      }).catch(() => null),
    ]);
    if (srvRes?.ok) {
      const srvJson = await srvRes.json();
      const srvHosts = (srvJson?.Answer || [])
        .filter((a) => a.type === 33 && typeof a.data === "string")
        .map((a) => {
          const parts = a.data.trim().split(/\s+/);
          const port = parts[2];
          const target = (parts[3] || "").replace(/\.$/, "");
          return target && port ? `${target}:${port}` : null;
        })
        .filter(Boolean);
      if (srvHosts.length > 0) {
        hosts = srvHosts.join(",");
        if (txtRes?.ok) {
          const txtJson = await txtRes.json().catch(() => null);
          txtStr = (txtJson?.Answer || [])
            .filter((a) => a.type === 16 && typeof a.data === "string")
            .map((a) => a.data.replace(/^"|"$/g, ""))
            .join("&");
        }
      }
    }
  } catch {
    // Fall through to PowerShell Resolve-DnsName fallback
  }

  if (!hosts) {
    try {
      const cmd =
        `$srv = $null; $txt = $null; ` +
        `foreach ($s in @('1.1.1.1', '8.8.8.8', $null)) { ` +
        `  try { ` +
        `    $argsSrv = @{ Name = '_mongodb._tcp.${host}'; Type = 'SRV'; DnsOnly = $true; ErrorAction = 'Stop' }; ` +
        `    if ($s) { $argsSrv.Server = $s }; ` +
        `    $srv = Resolve-DnsName @argsSrv | Where-Object { $_.NameTarget } | ForEach-Object { "$($_.NameTarget):$($_.Port)" }; ` +
        `    if ($srv) { ` +
        `      $argsTxt = @{ Name = '${host}'; Type = 'TXT'; DnsOnly = $true; ErrorAction = 'SilentlyContinue' }; ` +
        `      if ($s) { $argsTxt.Server = $s }; ` +
        `      $txt = (Resolve-DnsName @argsTxt | Select-Object -First 1 -ExpandProperty Strings) -join '&'; ` +
        `      break ` +
        `    } ` +
        `  } catch {} ` +
        `}; ` +
        `Write-Output ("SRV=" + ($srv -join ',')); Write-Output ("TXT=" + $txt)`;
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", cmd],
        { timeout: 25000 }
      );
      const srvMatch = stdout.match(/^SRV=(.+)$/m);
      const txtMatch = stdout.match(/^TXT=(.*)$/m);
      hosts = srvMatch?.[1]?.trim() || "";
      txtStr = txtMatch?.[1]?.trim() || "";
    } catch {
      return null;
    }
  }

  if (!hosts) return null;

  try {
    const parsed = new URL(srvUri.replace(/^mongodb\+srv:/i, "https:"));
    const params = new URLSearchParams(txtStr);
    if (!params.has("tls") && !params.has("ssl")) {
      params.set("tls", "true");
    }
    parsed.searchParams.forEach((value, key) => {
      params.set(key, value);
    });
    const authPart = parsed.username
      ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ""}@`
      : "";
    const pathname = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "/";
    const query = params.toString();
    return `mongodb://${authPart}${hosts}${pathname}${query ? `?${query}` : ""}`;
  } catch {
    return null;
  }
}

/**
 * Ensure Node's c-ares DNS resolver can query SRV/TXT records for mongodb+srv:// URIs.
 * Handles Windows environments where Node defaults to 127.0.0.1 while the active adapter uses another local/upstream DNS.
 */
async function ensureSrvDnsResolution(srvHost) {
  if (env.mongodbDnsServers.length > 0) {
    dns.setServers(env.mongodbDnsServers);
    return;
  }

  if (process.platform !== "win32") {
    return;
  }

  try {
    await resolveSrvAndTxt(srvHost);
    return;
  } catch (initialErr) {
    if (!isDnsSrvError(initialErr)) {
      return;
    }
  }

  const winServers = await getWindowsDnsServers();
  const candidates = [
    winServers.length > 0 ? winServers : null,
    ["1.1.1.1", "8.8.8.8"],
  ].filter(Boolean);

  for (const servers of candidates) {
    try {
      await resolveSrvAndTxt(srvHost, servers);
      dns.setServers(servers);
      return;
    } catch {
      // Try next DNS candidate
    }
  }
}

async function connectWithUri(uri, resolvedDbName) {
  const nextClient = new MongoClient(uri, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 10000,
  });

  try {
    await nextClient.connect();
    const nextDb = nextClient.db(resolvedDbName);
    await ensureIndexes(nextDb);
    client = nextClient;
    dbInstance = nextDb;
    return dbInstance;
  } catch (err) {
    await nextClient.close().catch(() => {});
    client = null;
    dbInstance = null;
    throw err;
  }
}

/**
 * Connect to MongoDB using the native driver and ensure indexes.
 */
export async function connectDB(uri = env.mongodbUri, dbName = env.dbName) {
  if (dbInstance) return dbInstance;

  const trimmedUri = validateMongoUri(uri);
  const resolvedDbName = (typeof dbName === "string" && dbName.trim()) || "bechedaw_db";

  if (trimmedUri.startsWith("mongodb+srv://")) {
    await ensureSrvDnsResolution(extractSrvHost(trimmedUri));
  }

  try {
    return await connectWithUri(trimmedUri, resolvedDbName);
  } catch (err) {
    if (trimmedUri.startsWith("mongodb+srv://") && isDnsSrvError(err)) {
      const fallbackRaw =
        env.mongodbUriStandard || (await resolveStandardUriViaWindowsDns(trimmedUri));
      if (fallbackRaw) {
        const standardUri = validateMongoUri(fallbackRaw);
        try {
          return await connectWithUri(standardUri, resolvedDbName);
        } catch (fallbackErr) {
          throw new Error(
            `MongoDB connection failed (${resolvedDbName}): ${redactMongoUri(fallbackErr?.message)}`
          );
        }
      }
    }

    throw new Error(`MongoDB connection failed (${resolvedDbName}): ${redactMongoUri(err?.message)}`);
  }
}

/**
 * Return active database instance.
 */
export function getDB() {
  if (!dbInstance) {
    throw new Error("Database not initialized. Call connectDB() first.");
  }
  return dbInstance;
}

/**
 * Return a typed collection handle.
 */
export function getCollection(name) {
  return getDB().collection(name);
}

/**
 * Allow injecting a test/mock DB instance in tests.
 */
export function setDBForTesting(db) {
  dbInstance = db;
}

export async function closeDB() {
  if (client) {
    await client.close();
    client = null;
    dbInstance = null;
  }
}

/**
 * Create indexes across all 8 collections.
 */
export async function ensureIndexes(db) {
  await Promise.all([
    // 1. users
    db.collection(COLLECTIONS.USERS).createIndex({ email: 1 }, { unique: true }),
    db.collection(COLLECTIONS.USERS).createIndex({ authUserId: 1 }, { unique: true, sparse: true }),
    db.collection(COLLECTIONS.USERS).createIndex({ role: 1, sellerStatus: 1 }),
    db.collection(COLLECTIONS.USERS).createIndex({ isBanned: 1 }),

    // 2. categories
    db.collection(COLLECTIONS.CATEGORIES).createIndex({ name: 1 }, { unique: true }),
    db.collection(COLLECTIONS.CATEGORIES).createIndex({ isActive: 1 }),

    // 3. listings
    db.collection(COLLECTIONS.LISTINGS).createIndex({ title: "text", description: "text" }),
    db.collection(COLLECTIONS.LISTINGS).createIndex({ status: 1, categoryId: 1, price: 1 }),
    db.collection(COLLECTIONS.LISTINGS).createIndex({ sellerId: 1, status: 1 }),
    db.collection(COLLECTIONS.LISTINGS).createIndex({ isFeatured: 1, status: 1, createdAt: -1 }),
    db.collection(COLLECTIONS.LISTINGS).createIndex({ views: -1 }),

    // 4. orders
    db.collection(COLLECTIONS.ORDERS).createIndex({ buyerId: 1, createdAt: -1 }),
    db.collection(COLLECTIONS.ORDERS).createIndex({ sellerId: 1, createdAt: -1 }),
    db.collection(COLLECTIONS.ORDERS).createIndex({ listingId: 1, status: 1 }),
    db.collection(COLLECTIONS.ORDERS).createIndex({ status: 1, paymentStatus: 1 }),

    // 5. payments
    db.collection(COLLECTIONS.PAYMENTS).createIndex({ transactionId: 1 }, { unique: true }),
    db.collection(COLLECTIONS.PAYMENTS).createIndex({ orderId: 1, status: 1 }),
    db.collection(COLLECTIONS.PAYMENTS).createIndex({ stripeSessionId: 1 }, { sparse: true }),

    // 6. reviews
    db.collection(COLLECTIONS.REVIEWS).createIndex({ orderId: 1 }, { unique: true }),
    db.collection(COLLECTIONS.REVIEWS).createIndex({ sellerId: 1, createdAt: -1 }),
    db.collection(COLLECTIONS.REVIEWS).createIndex({ listingId: 1, createdAt: -1 }),

    // 7. notifications
    db.collection(COLLECTIONS.NOTIFICATIONS).createIndex({ userId: 1, isRead: 1, createdAt: -1 }),

    // 8. sellerApplications
    db.collection(COLLECTIONS.SELLER_APPLICATIONS).createIndex({ userId: 1, status: 1 }),
    db.collection(COLLECTIONS.SELLER_APPLICATIONS).createIndex({ status: 1, createdAt: -1 }),
  ]);
}
