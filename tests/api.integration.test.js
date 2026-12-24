import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, SignJWT } from "jose";

import { closeDB, COLLECTIONS, connectDB, ensureIndexes, setDBForTesting } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { createApp } from "../src/app.js";
import { setJwtVerifierForTesting } from "../src/middleware/verifyToken.js";
import { setStripeClientForTesting } from "../src/modules/payments/payments.service.js";
import { setAiClientForTesting } from "../src/modules/aiAssistant/aiAssistant.service.js";
import { InMemoryDB } from "./inMemoryDb.js";

function resolveTestMongoUri() {
  if (process.env.TEST_MONGODB_URI) return process.env.TEST_MONGODB_URI;
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const frontendEnvPath = path.resolve(process.cwd(), "../my-fontend-cliend/.env");
  if (fs.existsSync(frontendEnvPath)) {
    const content = fs.readFileSync(frontendEnvPath, "utf8");
    const match = content.match(/^mongodb_url=(.+)$/m);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

describe("Bechedaw.com Backend Integration & Security Suite", () => {
  let server;
  let baseUrl;
  let privateKey;
  let localJWKS;
  let db;

  const tokens = {};
  const ids = {};

  async function issueJwt({ sub, email, name, role = "user", expiresIn = "1h", issuer = env.jwtIssuer, audience = env.jwtAudience }) {
    return new SignJWT({ sub, email, name, role })
      .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
      .setIssuedAt()
      .setIssuer(issuer)
      .setAudience(audience)
      .setExpirationTime(expiresIn)
      .sign(privateKey);
  }

  async function api(method, route, { token, body, headers = {} } = {}) {
    const reqHeaders = { ...headers };
    if (token) reqHeaders.Authorization = `Bearer ${token}`;
    if (body !== undefined && !reqHeaders["Content-Type"]) {
      reqHeaders["Content-Type"] = "application/json";
    }
    const res = await fetch(`${baseUrl}${route}`, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  before(async () => {
    const mongoUri = process.env.TEST_MONGODB_URI;
    if (mongoUri) {
      const testDbName = `bechedaw_test_${Date.now()}`;
      db = await connectDB(mongoUri, testDbName);
    } else {
      db = new InMemoryDB();
      setDBForTesting(db);
      await ensureIndexes(db);
    }

    const kp = await generateKeyPair("RS256");
    privateKey = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey);
    jwk.kid = "test-key-1";
    jwk.alg = "RS256";
    localJWKS = createLocalJWKSet({ keys: [jwk] });

    setJwtVerifierForTesting(async (token) => {
      const { payload } = await jwtVerify(token, localJWKS, {
        issuer: env.jwtIssuer,
        audience: env.jwtAudience,
        requiredClaims: ["exp", "sub"],
      });
      return payload;
    });
    env.stripeWebhookSecret = "whsec_test_secret";

    // Seed an admin account in MongoDB (server-authoritative)
    const now = new Date();
    const adminInsert = await db.collection(COLLECTIONS.USERS).insertOne({
      authUserId: "auth-admin-1",
      name: "Admin User",
      email: "admin@bechedaw.test",
      profileImage: "",
      phone: "",
      address: "",
      role: "admin",
      sellerStatus: null,
      businessName: "",
      businessDescription: "",
      isBanned: false,
      wishlist: [],
      createdAt: now,
      updatedAt: now,
    });
    ids.adminId = String(adminInsert.insertedId);

    tokens.admin = await issueJwt({ sub: "auth-admin-1", email: "admin@bechedaw.test", name: "Admin User" });
    tokens.buyer1 = await issueJwt({ sub: "auth-buyer-1", email: "buyer1@bechedaw.test", name: "Buyer One" });
    tokens.buyer2 = await issueJwt({ sub: "auth-buyer-2", email: "buyer2@bechedaw.test", name: "Buyer Two" });
    tokens.pendingSeller = await issueJwt({
      sub: "auth-seller-pending",
      email: "pendingseller@bechedaw.test",
      name: "Pending Seller",
      role: "seller",
    });

    const app = createApp();
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    setJwtVerifierForTesting(null);
    setStripeClientForTesting(null);
    setAiClientForTesting(null);
    if (db) {
      await db.dropDatabase();
    }
    await closeDB();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("GET /api/health returns healthy status and connected DB", async () => {
    const { status, json } = await api("GET", "/api/health");
    assert.equal(status, 200);
    assert.equal(json.success, true);
    assert.equal(json.data.database, "connected");
  });

  it("rejects missing, malformed, wrong-issuer, and expired JWTs with 401", async () => {
    const missing = await api("GET", "/api/users/me");
    assert.equal(missing.status, 401);

    const invalid = await api("GET", "/api/users/me", { token: "not-a-jwt" });
    assert.equal(invalid.status, 401);

    const expiredToken = await issueJwt({
      sub: "auth-buyer-1",
      email: "buyer1@bechedaw.test",
      name: "Buyer One",
      expiresIn: "-10s",
    });
    const expired = await api("GET", "/api/users/me", { token: expiredToken });
    assert.equal(expired.status, 401);

    const wrongIssToken = await issueJwt({
      sub: "auth-buyer-1",
      email: "buyer1@bechedaw.test",
      name: "Buyer One",
      issuer: "https://evil.example.com",
    });
    const wrongIss = await api("GET", "/api/users/me", { token: wrongIssToken });
    assert.equal(wrongIss.status, 401);
  });

  it("prevents users from elevating their own role or accessing admin routes", async () => {
    const me = await api("GET", "/api/users/me", { token: tokens.buyer1 });
    assert.equal(me.status, 200);
    assert.equal(me.json.data.role, "user");
    ids.buyer1Id = me.json.data._id;

    // Attempt to escalate role via PATCH /api/users/me
    const patch = await api("PATCH", "/api/users/me", {
      token: tokens.buyer1,
      body: { name: "Buyer One Updated", role: "admin", sellerStatus: "approved" },
    });
    assert.equal(patch.status, 200);
    assert.equal(patch.json.data.role, "user");
    assert.equal(patch.json.data.name, "Buyer One Updated");

    // Attempt admin route as regular user
    const adminList = await api("GET", "/api/users", { token: tokens.buyer1 });
    assert.equal(adminList.status, 403);
  });

  it("handles seller application workflow, duplicate prevention, and approval", async () => {
    // Pending seller cannot create listings
    const pendingCreate = await api("POST", "/api/listings", {
      token: tokens.pendingSeller,
      body: { title: "Blocked", description: "Should fail because pending" },
    });
    assert.equal(pendingCreate.status, 403);

    // Buyer1 applies to become a seller
    const applyRes = await api("POST", "/api/seller-applications", {
      token: tokens.buyer1,
      body: {
        businessName: "Dhaka PreOwned Tech",
        businessDescription: "Trusted pre-owned electronics in Dhaka.",
        nidOrDocument: "https://example.com/nid-secret.png",
      },
    });
    assert.equal(applyRes.status, 201);
    ids.applicationId = applyRes.json.data._id;

    // Duplicate pending application blocked with 409
    const dupApply = await api("POST", "/api/seller-applications", {
      token: tokens.buyer1,
      body: {
        businessName: "Dhaka PreOwned Tech",
        businessDescription: "Duplicate attempt",
        nidOrDocument: "https://example.com/nid-secret.png",
      },
    });
    assert.equal(dupApply.status, 409);

    // Admin approves application
    const approveRes = await api("PATCH", `/api/seller-applications/${ids.applicationId}/review`, {
      token: tokens.admin,
      body: { status: "approved" },
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.json.data.status, "approved");

    // Buyer1 is now an approved seller & received notification
    const meAfter = await api("GET", "/api/users/me", { token: tokens.buyer1 });
    assert.equal(meAfter.json.data.role, "seller");
    assert.equal(meAfter.json.data.sellerStatus, "approved");

    const notifs = await api("GET", "/api/notifications", { token: tokens.buyer1 });
    assert.equal(notifs.status, 200);
    assert.ok(notifs.json.data.length >= 1);
  });

  it("handles categories CRUD and prevents deleting categories with listings", async () => {
    const catRes = await api("POST", "/api/categories", {
      token: tokens.admin,
      body: {
        name: "Electronics",
        description: "Phones, laptops, and gadgets",
        image: "https://example.com/electronics.jpg",
        isActive: true,
      },
    });
    assert.equal(catRes.status, 201);
    ids.categoryId = catRes.json.data._id;

    // Non-admin cannot create category
    const forbiddenCat = await api("POST", "/api/categories", {
      token: tokens.buyer2,
      body: { name: "Hacked" },
    });
    assert.equal(forbiddenCat.status, 403);
  });

  it("enforces listing moderation, search/filter/sort/pagination, and ownership", async () => {
    // Approved seller (buyer1) creates 2 listings
    const l1 = await api("POST", "/api/listings", {
      token: tokens.buyer1,
      body: {
        title: "iPhone 13 Pro Used",
        description: "Clean condition iPhone 13 Pro 128GB in Dhaka",
        images: ["https://example.com/iphone13.jpg"],
        price: 28000,
        categoryId: ids.categoryId,
        condition: "used",
        location: "Dhaka",
      },
    });
    assert.equal(l1.status, 201);
    assert.equal(l1.json.data.status, "pending");
    ids.listing1Id = l1.json.data._id;

    const l2 = await api("POST", "/api/listings", {
      token: tokens.buyer1,
      body: {
        title: "Mechanical Keyboard Keychron",
        description: "Like new wireless mechanical keyboard",
        images: ["https://example.com/keychron.jpg"],
        price: 6500,
        categoryId: ids.categoryId,
        condition: "like-new",
        location: "Chattogram",
      },
    });
    assert.equal(l2.status, 201);
    ids.listing2Id = l2.json.data._id;

    // Pending listing is NOT publicly visible
    const pubBefore = await api("GET", "/api/listings");
    assert.equal(pubBefore.json.data.length, 0);
    const hiddenDetail = await api("GET", `/api/listings/${ids.listing1Id}`);
    assert.equal(hiddenDetail.status, 404);

    // Admin approves both listings & features listing1
    await api("PATCH", `/api/listings/${ids.listing1Id}/moderate`, {
      token: tokens.admin,
      body: { status: "approved" },
    });
    await api("PATCH", `/api/listings/${ids.listing2Id}/moderate`, {
      token: tokens.admin,
      body: { status: "approved" },
    });
    await api("PATCH", `/api/listings/${ids.listing1Id}/feature`, {
      token: tokens.admin,
      body: { isFeatured: true },
    });

    // Category deletion blocked because listings reference it
    const delCat = await api("DELETE", `/api/categories/${ids.categoryId}`, { token: tokens.admin });
    assert.equal(delCat.status, 409);

    // Search, filter, sort, pagination
    const searchRes = await api(
      "GET",
      "/api/listings?search=iPhone&maxPrice=30000&condition=used&location=Dhaka&sort=price_asc&page=1&limit=1"
    );
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.json.data.length, 1);
    assert.equal(searchRes.json.data[0].title, "iPhone 13 Pro Used");
    assert.equal(searchRes.json.meta.totalItems, 1);

    // Cross-seller update blocked
    const crossUpdate = await api("PATCH", `/api/listings/${ids.listing1Id}`, {
      token: tokens.pendingSeller,
      body: { title: "Hijacked" },
    });
    assert.equal(crossUpdate.status, 403);
  });

  it("handles wishlist, orders, Stripe payment verification, delivery, and reviews", async () => {
    // Buyer2 adds listing1 to wishlist (duplicate prevented)
    const w1 = await api("POST", `/api/wishlist/${ids.listing1Id}`, { token: tokens.buyer2 });
    assert.equal(w1.status, 200);
    assert.equal(w1.json.data.length, 1);
    await api("POST", `/api/wishlist/${ids.listing1Id}`, { token: tokens.buyer2 });
    const wList = await api("GET", "/api/wishlist", { token: tokens.buyer2 });
    assert.equal(wList.json.data.length, 1);

    // Seller cannot buy own listing
    const selfOrder = await api("POST", "/api/orders", {
      token: tokens.buyer1,
      body: { listingId: ids.listing1Id, shippingAddress: "123 Banani, Dhaka" },
    });
    assert.equal(selfOrder.status, 403);

    // Buyer2 creates order (tampered price ignored; DB price 28000 used)
    const orderRes = await api("POST", "/api/orders", {
      token: tokens.buyer2,
      body: { listingId: ids.listing1Id, shippingAddress: "45 Dhanmondi, Dhaka", amount: 1 },
    });
    assert.equal(orderRes.status, 201);
    assert.equal(orderRes.json.data.amount, 28000);
    assert.equal(orderRes.json.data.status, "pending");
    assert.equal(orderRes.json.data.paymentStatus, "unpaid");
    ids.orderId = orderRes.json.data._id;

    // Cross-user order access blocked
    const crossOrder = await api("GET", `/api/orders/${ids.orderId}`, { token: tokens.pendingSeller });
    assert.equal(crossOrder.status, 403);

    // Mock Stripe client
    setStripeClientForTesting({
      checkout: {
        sessions: {
          create: async (params) => ({
            id: "cs_test_12345",
            url: "https://checkout.stripe.com/pay/cs_test_12345",
            metadata: params.metadata,
          }),
          retrieve: async () => ({
            id: "cs_test_12345",
            payment_status: "paid",
            payment_intent: "pi_test_999",
            metadata: {
              orderId: ids.orderId,
              buyerId: ids.buyer2Id || "",
            },
          }),
        },
      },
      webhooks: {
        constructEvent: (rawBody, sig) => {
          if (sig !== "valid_sig") throw new Error("Invalid signature");
          return JSON.parse(rawBody.toString("utf8"));
        },
      },
    });

    const checkout = await api("POST", "/api/payments/checkout", {
      token: tokens.buyer2,
      body: { orderId: ids.orderId },
    });
    assert.equal(checkout.status, 201);
    assert.equal(checkout.json.data.sessionId, "cs_test_12345");

    // Invalid webhook signature rejected
    const badWebhook = await api("POST", "/api/payments/webhook", {
      headers: { "stripe-signature": "bad_sig", "Content-Type": "application/json" },
      body: JSON.stringify({ type: "checkout.session.completed" }),
    });
    assert.equal(badWebhook.status, 400);

    // Valid webhook marks order paid & confirmed and listing sold
    const goodWebhook = await api("POST", "/api/payments/webhook", {
      headers: { "stripe-signature": "valid_sig", "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "evt_test_1",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_12345",
            payment_status: "paid",
            payment_intent: "pi_test_999",
            metadata: { orderId: ids.orderId },
          },
        },
      }),
    });
    assert.equal(goodWebhook.status, 200);

    // Duplicate checkout on paid order blocked with 409
    const dupCheckout = await api("POST", "/api/payments/checkout", {
      token: tokens.buyer2,
      body: { orderId: ids.orderId },
    });
    assert.equal(dupCheckout.status, 409);

    // Review before delivery blocked
    const earlyReview = await api("POST", "/api/reviews", {
      token: tokens.buyer2,
      body: { orderId: ids.orderId, rating: 5, comment: "Great phone!" },
    });
    assert.equal(earlyReview.status, 400);

    // Seller marks shipped -> Buyer marks delivered -> Buyer submits review
    const shipRes = await api("PATCH", `/api/orders/${ids.orderId}/ship`, { token: tokens.buyer1 });
    assert.equal(shipRes.status, 200);
    assert.equal(shipRes.json.data.status, "shipped");

    const delivRes = await api("PATCH", `/api/orders/${ids.orderId}/deliver`, { token: tokens.buyer2 });
    assert.equal(delivRes.status, 200);
    assert.equal(delivRes.json.data.status, "delivered");

    const reviewRes = await api("POST", "/api/reviews", {
      token: tokens.buyer2,
      body: { orderId: ids.orderId, rating: 5, comment: "Exact match, fast delivery!" },
    });
    assert.equal(reviewRes.status, 201);

    // Duplicate review blocked
    const dupReview = await api("POST", "/api/reviews", {
      token: tokens.buyer2,
      body: { orderId: ids.orderId, rating: 4, comment: "Second review" },
    });
    assert.equal(dupReview.status, 409);
  });

  it("runs Gemini AI assistant safely and computes MongoDB aggregation analytics", async () => {
    setAiClientForTesting(async (promptText) => {
      // Ensure private NID document is never leaked into AI prompt
      assert.equal(promptText.includes("nid-secret.png"), false);
      return "We found a like-new Mechanical Keyboard Keychron for 6,500 BDT in Chattogram.";
    });

    const aiRes = await api("POST", "/api/ai/chat", {
      body: { message: "I need a keyboard under 10000 BDT" },
    });
    assert.equal(aiRes.status, 200);
    assert.ok(aiRes.json.data.reply.includes("Keychron"));
    assert.ok(Array.isArray(aiRes.json.data.recommendedListings));

    const userStats = await api("GET", "/api/analytics/user", { token: tokens.buyer2 });
    assert.equal(userStats.status, 200);
    assert.equal(userStats.json.data.totalOrders, 1);
    assert.equal(userStats.json.data.totalSpent, 28000);

    const sellerStats = await api("GET", "/api/analytics/seller", { token: tokens.buyer1 });
    assert.equal(sellerStats.status, 200);
    assert.equal(sellerStats.json.data.salesRevenue, 28000);

    const adminStats = await api("GET", "/api/analytics/admin", { token: tokens.admin });
    assert.equal(adminStats.status, 200);
    assert.equal(adminStats.json.data.totalRevenue, 28000);
    assert.ok(adminStats.json.data.popularCategories.length >= 1);
  });

  it("enforces banned user restrictions", async () => {
    const me2 = await api("GET", "/api/users/me", { token: tokens.buyer2 });
    const banRes = await api("PATCH", `/api/users/${me2.json.data._id}/ban`, {
      token: tokens.admin,
      body: { isBanned: true },
    });
    assert.equal(banRes.status, 200);

    const blocked = await api("POST", "/api/orders", {
      token: tokens.buyer2,
      body: { listingId: ids.listing2Id, shippingAddress: "Dhaka" },
    });
    assert.equal(blocked.status, 403);
  });

  it("verifies audit fixes: admin search, sellerId filter, sold edit block, address validation, CORS, and JWT claims", async () => {
    // 1. Admin can search orders by buyer email/name & invalid date returns 400
    const orderByEmail = await api("GET", "/api/orders/admin/all?search=buyer2@bechedaw.test", {
      token: tokens.admin,
    });
    assert.equal(orderByEmail.status, 200);
    assert.equal(orderByEmail.json.data.length, 1);

    const badDate = await api("GET", "/api/orders/admin/all?from=not-a-date", {
      token: tokens.admin,
    });
    assert.equal(badDate.status, 400);

    // 2. Admin can filter listings by sellerId
    const sellerListings = await api("GET", `/api/listings/admin/all?sellerId=${ids.buyer1Id}`, {
      token: tokens.admin,
    });
    assert.equal(sellerListings.status, 200);
    assert.equal(sellerListings.json.data.length, 2);

    // 3. Seller cannot edit a sold listing
    const editSold = await api("PATCH", `/api/listings/${ids.listing1Id}`, {
      token: tokens.buyer1,
      body: { title: "Should fail on sold listing" },
    });
    assert.equal(editSold.status, 400);

    // 4. Empty object shippingAddress rejected
    const badAddress = await api("POST", "/api/orders", {
      token: tokens.buyer1,
      body: { listingId: ids.listing2Id, shippingAddress: {} },
    });
    assert.equal(badAddress.status, 400);

    // 5. Disallowed CORS origin returns 403
    const corsRes = await api("GET", "/api/health", {
      headers: { Origin: "https://malicious.example.com" },
    });
    assert.equal(corsRes.status, 403);

    // 6. JWT without exp claim is rejected with 401
    const noExpJwt = await new SignJWT({ sub: "auth-buyer-1", email: "buyer1@bechedaw.test" })
      .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
      .setIssuedAt()
      .setIssuer(env.jwtIssuer)
      .setAudience(env.jwtAudience)
      .sign(privateKey);
    const noExpRes = await api("GET", "/api/users/me", { token: noExpJwt });
    assert.equal(noExpRes.status, 401);
  });
});
