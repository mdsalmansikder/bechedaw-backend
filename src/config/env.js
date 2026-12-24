import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ENV_PATH = path.resolve(__dirname, "../../.env");

if (fs.existsSync(ENV_PATH)) {
  dotenv.config({ path: ENV_PATH });
} else {
  dotenv.config();
}

const parseCsv = (value) =>
  (value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const parseOrigins = (value) => parseCsv(value || "http://localhost:3000");

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  mongodbUri: (process.env.MONGODB_URI || "").trim(),
  mongodbUriStandard: (process.env.MONGODB_URI_STANDARD || "").trim(),
  mongodbDnsServers: parseCsv(process.env.MONGODB_DNS_SERVERS),
  dbName: (process.env.DB_NAME || "bechedaw_db").trim(),
  clientUrls: parseOrigins(process.env.CLIENT_URL),
  betterAuthUrl: (process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/+$/, ""),
  jwtIssuer: process.env.JWT_ISSUER || process.env.BETTER_AUTH_URL || "http://localhost:3000",
  jwtAudience: process.env.JWT_AUDIENCE || process.env.BETTER_AUTH_URL || "http://localhost:3000",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
  paymentGateway: process.env.PAYMENT_GATEWAY || "stripe",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
};

export function validateEnv() {
  if (!env.mongodbUri) {
    const envHint = fs.existsSync(ENV_PATH)
      ? "Set MONGODB_URI in your .env file."
      : "No .env file found in the backend root. Copy .env.example to .env and set MONGODB_URI.";
    throw new Error(`MONGODB_URI is not configured. ${envHint}`);
  }

  if (env.nodeEnv === "production") {
    const recommended = ["BETTER_AUTH_URL", "JWT_ISSUER", "JWT_AUDIENCE"];
    const missing = recommended.filter((key) => !process.env[key]);
    if (missing.length > 0) {
      throw new Error(`Missing required production environment variables: ${missing.join(", ")}`);
    }
  }
}
