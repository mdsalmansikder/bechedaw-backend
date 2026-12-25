import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, SignJWT } from "jose";

import { closeDB, COLLECTIONS, connectDB, ensureIndexes, setDBForTesting } from "../src/config/db.js";
import { ensureDefaultProducts } from "../src/config/seedDefaultProducts.js";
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

    // Approved sellers and admins cannot submit seller applications; unapproved sellers follow duplicate-pending rule
    const validAppBody = {
      businessName: "Duplicate Store",
      businessDescription: "Valid description with enough length.",
      nidOrDocument: "https://example.com/nid-doc.png",
    };

    const approvedSellerApply = await api("POST", "/api/seller-applications", {
      token: tokens.buyer1,
      body: validAppBody,
    });
    assert.equal(approvedSellerApply.status, 400);

    const adminApply = await api("POST", "/api/seller-applications", {
      token: tokens.admin,
      body: validAppBody,
    });
    assert.equal(adminApply.status, 403);

    await db.collection(COLLECTIONS.USERS).insertOne({
      authUserId: "auth-seller-rejected",
      name: "Rejected Seller",
      email: "rejectedseller@bechedaw.test",
      profileImage: "",
      phone: "",
      address: "",
      role: "  Seller  ",
      sellerStatus: "rejected",
      businessName: "",
      businessDescription: "",
      isBanned: false,
      wishlist: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const rejectedSellerToken = await issueJwt({
      sub: "auth-seller-rejected",
      email: "rejectedseller@bechedaw.test",
      name: "Rejected Seller",
    });
    const rejectedMe = await api("GET", "/api/users/me", { token: rejectedSellerToken });
    assert.equal(rejectedMe.status, 200);
    assert.equal(rejectedMe.json.data.role, "seller");

    const rejectedSubmit = await api("POST", "/api/seller-applications", {
      token: rejectedSellerToken,
      body: validAppBody,
    });
    assert.equal(rejectedSubmit.status, 201);
    const rejectedDupSubmit = await api("POST", "/api/seller-applications", {
      token: rejectedSellerToken,
      body: validAppBody,
    });
    assert.equal(rejectedDupSubmit.status, 409);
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
    const mockSessions = new Map();
    let sessionSeq = 0;
    setStripeClientForTesting({
      checkout: {
        sessions: {
          create: async (params) => {
            sessionSeq += 1;
            const id = sessionSeq === 1 ? "cs_test_12345" : `cs_test_${sessionSeq}`;
            const session = {
              id,
              url: `https://checkout.stripe.com/pay/${id}`,
              payment_status: "paid",
              payment_intent: `pi_test_${sessionSeq}`,
              metadata: params.metadata,
            };
            mockSessions.set(id, session);
            return session;
          },
          retrieve: async (id) =>
            mockSessions.get(id) || {
              id: "cs_test_12345",
              payment_status: "paid",
              payment_intent: "pi_test_999",
              metadata: {
                orderId: ids.orderId,
                buyerId: ids.buyer2Id || "",
              },
            },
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

  it("returns structured admin user details with business info, populated orders, and accurate role/status flags", async () => {
    // Approved seller with businessInfo & completed order
    const sellerDetails = await api("GET", `/api/users/${ids.buyer1Id}`, { token: tokens.admin });
    assert.equal(sellerDetails.status, 200);
    assert.equal(sellerDetails.json.data.user.role, "seller");
    assert.equal(sellerDetails.json.data.user.sellerStatus, "approved");
    assert.equal(sellerDetails.json.data.user.isBanned, false);
    assert.ok(sellerDetails.json.data.businessInfo);
    assert.ok(sellerDetails.json.data.businessInfo.businessName);
    assert.equal(sellerDetails.json.data.recentOrders.length, 1);
    assert.ok(sellerDetails.json.data.recentOrders[0].orderNumber);
    assert.equal(sellerDetails.json.data.recentOrders[0].userRoleInOrder, "seller");
    assert.ok(sellerDetails.json.data.recentOrders[0].listing?.title);

    // Suspended user with order as buyer
    const me2 = await api("GET", "/api/users/me", { token: tokens.buyer2 });
    const buyerDetails = await api("GET", `/api/users/${me2.json.data._id}`, { token: tokens.admin });
    assert.equal(buyerDetails.status, 200);
    assert.equal(buyerDetails.json.data.user.role, "user");
    assert.equal(buyerDetails.json.data.user.isBanned, true);
    assert.equal(buyerDetails.json.data.businessInfo, null);
    assert.equal(buyerDetails.json.data.recentOrders.length, 1);
    assert.equal(buyerDetails.json.data.recentOrders[0].userRoleInOrder, "buyer");

    // Pending seller with zero orders
    const pendingMe = await api("GET", "/api/users/me", { token: tokens.pendingSeller });
    const pendingDetails = await api("GET", `/api/users/${pendingMe.json.data._id}`, { token: tokens.admin });
    assert.equal(pendingDetails.status, 200);
    assert.equal(pendingDetails.json.data.user.role, "seller");
    assert.equal(pendingDetails.json.data.user.sellerStatus, "pending");
    assert.equal(pendingDetails.json.data.user.isBanned, false);
    assert.equal(pendingDetails.json.data.recentOrders.length, 0);

    // Admin details
    const adminDetails = await api("GET", `/api/users/${ids.adminId}`, { token: tokens.admin });
    assert.equal(adminDetails.status, 200);
    assert.equal(adminDetails.json.data.user.role, "admin");
    assert.equal(adminDetails.json.data.user.isBanned, false);
    assert.equal(adminDetails.json.data.businessInfo, null);
  });

  it("supports multi-quantity discounted listings, multi-seller cart orders, and COD delivery + collection lifecycle", async () => {
    // Reactivate buyer2 via admin so buyer2 can place COD cart order
    const unbanRes = await api("PATCH", `/api/users/${(await api("GET", "/api/users/me", { token: tokens.buyer2 })).json.data._id}/ban`, {
      token: tokens.admin,
      body: { isBanned: false },
    });
    assert.equal(unbanRes.status, 200);

    // Promote pendingSeller to approved seller to have 2 distinct sellers
    const pendingMe = await api("GET", "/api/users/me", { token: tokens.pendingSeller });
    const promoteRes = await api("PATCH", `/api/users/${pendingMe.json.data._id}/promote`, {
      token: tokens.admin,
    });
    assert.equal(promoteRes.status, 200);

    // Fetch a category id
    const catsRes = await api("GET", "/api/categories");
    assert.ok(catsRes.json.data.length >= 1);
    const catId = catsRes.json.data[0]._id;

    // Create 2 multi-stock listings across 2 different sellers
    const prodARes = await api("POST", "/api/listings", {
      token: tokens.buyer1,
      body: {
        title: "Cotton Panjabi Edition",
        description: "Premium cotton panjabi in Dhaka with fast nationwide shipping.",
        price: 2000,
        discountPrice: 1500,
        quantity: 5,
        deliveryInfo: "2-3 days inside Dhaka",
        specifications: "Fabric: 100% Cotton",
        categoryId: catId,
        condition: "new",
        location: "Dhaka",
        images: ["https://i.ibb.co/test/panjabi.jpg"],
      },
    });
    assert.equal(prodARes.status, 201);
    assert.equal(prodARes.json.data.status, "pending");
    assert.equal(prodARes.json.data.discountPrice, 1500);
    assert.equal(prodARes.json.data.quantity, 5);

    const prodBRes = await api("POST", "/api/listings", {
      token: tokens.pendingSeller,
      body: {
        title: "Wireless Mouse Pro",
        description: "Ergonomic silent wireless mouse for productivity and gaming.",
        price: 1200,
        quantity: 3,
        categoryId: catId,
        condition: "new",
        location: "Chattogram",
        images: ["https://i.ibb.co/test/mouse.jpg"],
      },
    });
    assert.equal(prodBRes.status, 201);

    // Approve both products as Admin
    assert.equal((await api("PATCH", `/api/listings/${prodARes.json.data._id}/moderate`, { token: tokens.admin, body: { status: "approved" } })).status, 200);
    assert.equal((await api("PATCH", `/api/listings/${prodBRes.json.data._id}/moderate`, { token: tokens.admin, body: { status: "approved" } })).status, 200);

    // Customer places multi-seller COD cart order (2 * 1500 + 1 * 1200 = 4200)
    const cartRes = await api("POST", "/api/orders/cart", {
      token: tokens.buyer2,
      body: {
        items: [
          { listingId: prodARes.json.data._id, quantity: 2 },
          { listingId: prodBRes.json.data._id, quantity: 1 },
        ],
        shippingAddress: "House 12, Mirpur, Dhaka",
        customerPhone: "01700000000",
        paymentMethod: "cod",
      },
    });
    assert.equal(cartRes.status, 201);
    assert.equal(cartRes.json.data.orders.length, 2);
    assert.equal(cartRes.json.data.totalAmount, 4200);

    const orderA = cartRes.json.data.orders[0];
    const orderB = cartRes.json.data.orders[1];
    assert.equal(orderA.amount, 3000);
    assert.equal(orderA.paymentMethod, "cod");
    assert.equal(orderA.paymentStatus, "unpaid");
    assert.equal(String(orderA.sellerId), ids.buyer1Id);
    assert.equal(String(orderB.sellerId), pendingMe.json.data._id);

    // Seller cannot mark delivered before shipping
    const prematureDeliver = await api("PATCH", `/api/orders/${orderA._id}/status`, {
      token: tokens.buyer1,
      body: { status: "delivered" },
    });
    assert.equal(prematureDeliver.status, 400);

    // Full seller transition: confirmed -> processing -> ready_for_shipment -> shipped -> out_for_delivery -> delivered -> collect-cod
    assert.equal((await api("PATCH", `/api/orders/${orderA._id}/status`, { token: tokens.buyer1, body: { status: "confirmed" } })).status, 200);
    assert.equal((await api("PATCH", `/api/orders/${orderA._id}/status`, { token: tokens.buyer1, body: { status: "processing" } })).status, 200);
    assert.equal((await api("PATCH", `/api/orders/${orderA._id}/status`, { token: tokens.buyer1, body: { status: "ready_for_shipment" } })).status, 200);
    assert.equal((await api("PATCH", `/api/orders/${orderA._id}/status`, { token: tokens.buyer1, body: { status: "shipped" } })).status, 200);
    assert.equal((await api("PATCH", `/api/orders/${orderA._id}/status`, { token: tokens.buyer1, body: { status: "out_for_delivery" } })).status, 200);
    assert.equal((await api("PATCH", `/api/orders/${orderA._id}/status`, { token: tokens.buyer1, body: { status: "delivered" } })).status, 200);

    // Stock decremented from 5 to 3
    const updatedListingA = await api("GET", `/api/listings/${prodARes.json.data._id}`);
    assert.equal(updatedListingA.json.data.quantity, 3);

    // Seller records COD payment collection
    const collectRes = await api("PATCH", `/api/orders/${orderA._id}/collect-cod`, {
      token: tokens.buyer1,
    });
    assert.equal(collectRes.status, 200);
    assert.equal(collectRes.json.data.paymentStatus, "paid");

    // Admin sees COD transaction
    const codPayments = await api("GET", "/api/payments/admin/all?method=cod", { token: tokens.admin });
    assert.equal(codPayments.status, 200);
    assert.ok(codPayments.json.data.some((p) => String(p.orderId) === String(orderA._id) && p.status === "paid"));

    // Failed Stripe webhook transitions pending payment record to 'failed' without paying the order
    const stripeOrderRes = await api("POST", "/api/orders", {
      token: tokens.buyer1,
      body: {
        listingId: prodBRes.json.data._id,
        shippingAddress: "77 Banani, Dhaka",
        paymentMethod: "stripe",
      },
    });
    assert.equal(stripeOrderRes.status, 201);
    const failOrderId = stripeOrderRes.json.data._id;
    const failCheckout = await api("POST", "/api/payments/checkout", {
      token: tokens.buyer1,
      body: { orderId: failOrderId },
    });
    assert.equal(failCheckout.status, 201);

    const failWebhook = await api("POST", "/api/payments/webhook", {
      headers: { "stripe-signature": "valid_sig", "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "evt_fail_1",
        type: "payment_intent.payment_failed",
        data: {
          object: {
            id: "pi_failed_123",
            metadata: {
              orderId: failOrderId,
              buyerId: ids.buyer1Id,
              transactionId: failCheckout.json.data.transactionId,
            },
          },
        },
      }),
    });
    assert.equal(failWebhook.status, 200);

    const failedPayments = await api("GET", "/api/payments/admin/all?status=failed", { token: tokens.admin });
    assert.equal(failedPayments.status, 200);
    assert.ok(failedPayments.json.data.some((p) => p.transactionId === failCheckout.json.data.transactionId));

    // verify-session does NOT mark order paid without webhook confirmation
    const verifyBeforeWebhook = await api("GET", `/api/payments/verify-session/${failCheckout.json.data.sessionId}`, {
      token: tokens.buyer1,
    });
    assert.equal(verifyBeforeWebhook.status, 200);
    assert.equal(verifyBeforeWebhook.json.data.webhookConfirmed, false);
    assert.equal(verifyBeforeWebhook.json.data.order.paymentStatus, "unpaid");

    // Duplicate checkout.session.completed webhook is idempotent (no duplicate payment or double stock deduction)
    const dupWebhook = await api("POST", "/api/payments/webhook", {
      headers: { "stripe-signature": "valid_sig", "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "evt_test_dup_1",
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
    assert.equal(dupWebhook.status, 200);
    const allOrderPayments = await api("GET", "/api/payments/admin/all?method=stripe&status=paid", {
      token: tokens.admin,
    });
    const orderPaymentRows = (allOrderPayments.json.data || []).filter(
      (p) => String(p.orderId) === String(ids.orderId)
    );
    assert.equal(orderPaymentRows.length, 1);

    // Gateway status accurately rejects non-Stripe dummy keys
    const gwRes = await api("GET", "/api/payments/gateway-status");
    assert.equal(gwRes.status, 200);
    assert.equal(gwRes.json.data.stripeConfigured, false);
    assert.equal(gwRes.json.data.webhookConfigured, false);
    assert.equal(gwRes.json.data.codEnabled, true);
  });

  it("seeds default products idempotently and enforces guest/buyer/seller/admin permissions and spoof-proof order routing", async () => {
    // 1. Seed default products once; second run creates 0 duplicates
    const firstSeed = await ensureDefaultProducts(db);
    assert.equal(firstSeed.insertedCount, 5);
    const secondSeed = await ensureDefaultProducts(db);
    assert.equal(secondSeed.insertedCount, 0);

    // 2. Guest can browse approved public listings & details without auth + multi-page pagination
    const guestPage1 = await api("GET", "/api/listings?limit=3&page=1");
    assert.equal(guestPage1.status, 200);
    assert.equal(guestPage1.json.data.length, 3);
    assert.ok(guestPage1.json.meta.totalPages >= 2);
    assert.equal(guestPage1.json.meta.hasNextPage, true);

    const guestPage2 = await api("GET", "/api/listings?limit=3&page=2");
    assert.equal(guestPage2.status, 200);
    assert.ok(guestPage2.json.data.length >= 1);
    assert.equal(guestPage2.json.meta.hasPrevPage, true);

    const guestPublicList = await api("GET", "/api/listings?limit=20");
    assert.equal(guestPublicList.status, 200);
    const seededItem = guestPublicList.json.data.find((l) => l.title === "Smart LED Desk Lamp");
    assert.ok(seededItem);
    assert.equal(seededItem.status, "approved");

    const guestDetails = await api("GET", `/api/listings/${seededItem._id}`);
    assert.equal(guestDetails.status, 200);
    assert.equal(guestDetails.json.data.price, 1500);
    assert.equal(guestDetails.json.data.discountPrice, 1250);

    // 3. Guest cannot place orders or access seller/buyer private routes
    const guestOrder = await api("POST", "/api/orders", {
      body: { listingId: seededItem._id, quantity: 1, shippingAddress: "Dhaka 1207", paymentMethod: "cod" },
    });
    assert.equal(guestOrder.status, 401);
    const guestSellerRoute = await api("GET", "/api/orders/seller-sales");
    assert.equal(guestSellerRoute.status, 401);

    // 4. Buyer & Admin cannot access Seller-only routes
    for (const nonSellerToken of [tokens.buyer2, tokens.admin]) {
      const sellerSalesRes = await api("GET", "/api/orders/seller-sales", { token: nonSellerToken });
      assert.equal(sellerSalesRes.status, 403);
      const createListingRes = await api("POST", "/api/listings", {
        token: nonSellerToken,
        body: { title: "Unauthorized", description: "Should fail because not seller" },
      });
      assert.equal(createListingRes.status, 403);
    }

    // 5. Order ignores spoofed sellerId/amount/paymentStatus from frontend and routes to real listing owner
    const buyerOrder = await api("POST", "/api/orders", {
      token: tokens.buyer2,
      body: {
        listingId: seededItem._id,
        quantity: 2,
        shippingAddress: "Dhanmondi 27, Dhaka",
        paymentMethod: "cod",
        sellerId: ids.adminId,
        amount: 1,
        paymentStatus: "paid",
      },
    });
    assert.equal(buyerOrder.status, 201);
    assert.equal(String(buyerOrder.json.data.sellerId), String(seededItem.sellerId));
    assert.equal(buyerOrder.json.data.unitPrice, 1250);
    assert.equal(buyerOrder.json.data.amount, 2500);
    assert.equal(buyerOrder.json.data.paymentStatus, "unpaid");

    // 6. Correct seller sees the order; another approved seller cannot see it; buyer sees it in my-orders; admin sees all
    const ownerSales = await api("GET", "/api/orders/seller-sales", { token: tokens.buyer1 });
    assert.equal(ownerSales.status, 200);
    assert.ok(ownerSales.json.data.some((o) => String(o._id) === String(buyerOrder.json.data._id)));

    const otherSellerSales = await api("GET", "/api/orders/seller-sales", { token: tokens.pendingSeller });
    assert.equal(otherSellerSales.status, 200);
    assert.ok(!otherSellerSales.json.data.some((o) => String(o._id) === String(buyerOrder.json.data._id)));

    const buyerMyOrders = await api("GET", "/api/orders/my-orders", { token: tokens.buyer2 });
    assert.equal(buyerMyOrders.status, 200);
    assert.ok(buyerMyOrders.json.data.some((o) => String(o._id) === String(buyerOrder.json.data._id)));

    const adminAllOrders = await api("GET", "/api/orders/admin/all", { token: tokens.admin });
    assert.equal(adminAllOrders.status, 200);
    assert.ok(adminAllOrders.json.data.some((o) => String(o._id) === String(buyerOrder.json.data._id)));

    // 7. Pending products do not appear in public marketplace & suspended sellers' products cannot be purchased
    const pendingProd = await api("POST", "/api/listings", {
      token: tokens.pendingSeller,
      body: {
        title: "Unapproved Secret Watch",
        description: "Pending product should never appear in public marketplace.",
        price: 3000,
        quantity: 2,
        categoryId: seededItem.categoryId,
        condition: "new",
        location: "Dhaka",
        images: ["https://i.ibb.co/test/watch.jpg"],
      },
    });
    assert.equal(pendingProd.status, 201);
    const publicCheck = await api("GET", "/api/listings?search=Unapproved%20Secret%20Watch");
    assert.equal(publicCheck.status, 200);
    assert.equal(publicCheck.json.data.length, 0);

    // Ban pendingSeller (who owns prodBRes) -> its approved products cannot be purchased
    const pendingSellerProfile = await api("GET", "/api/users/me", { token: tokens.pendingSeller });
    const banRes = await api("PATCH", `/api/users/${pendingSellerProfile.json.data._id}/ban`, {
      token: tokens.admin,
      body: { isBanned: true },
    });
    assert.equal(banRes.status, 200);
    const suspendedSellerListings = await api("GET", "/api/listings?search=Wireless%20Mouse%20Pro");
    assert.equal(suspendedSellerListings.json.data.length, 0);
  });
});
