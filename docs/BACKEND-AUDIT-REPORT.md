# Bechedaw.com — Backend Audit, Security & Production Readiness Report

**Audit Date:** 2026-12-24  
**Auditor:** Senior Backend Engineer & Security Auditor  
**Scope:** Complete Express.js + MongoDB Native Driver backend (`my-backend-server`) audited against `Assignment-10_CAT_0004-MS.pdf` and `docs/API-CONTRACT.md`.

---

## 1. Assignment Requirement Checklist

| # | Requirement | Status | Notes / Verification |
|---|---|---|---|
| 1 | Admin, User, and Seller roles (RBAC) | **PASS** | Enforced via `verifyToken`, `verifyUser`, `verifySeller`, `verifyApprovedSeller`, `verifyAdmin`, with role stored authoritatively in MongoDB `users`. |
| 2 | Seller registration & existing-user seller application | **PASS** | `resolveMarketplaceUser` supports Better Auth `seller` role (`pending`) and `POST /api/seller-applications` supports existing `user` upgrades with duplicate `pending` prevention. |
| 3 | Admin seller approval, rejection, promotion, suspension | **PASS** | `PATCH /api/seller-applications/:id/review`, `PATCH /api/users/:id/promote`, `PATCH /api/users/:id/ban`. |
| 4 | Approved sellers only can create and manage listings | **PASS** | `verifyApprovedSeller` blocks `user` and `pending`/`rejected` sellers (`403`). |
| 5 | Listing approval, rejection, editing, deletion, ownership | **PARTIAL → FIXED** | Ownership & moderation work; fixed bug where `sold`/`removed` listings could still be edited and admin could not filter listings by `sellerId`. |
| 6 | Public listing queries return only approved listings | **PASS** | `PUBLIC_LISTING_STATUSES = ["approved", "active"]` enforced on `GET /api/listings`, `GET /api/listings/:id`, `POST /api/listings/:id/view`. |
| 7 | Advanced search (title, description, category, price, condition, location) | **PASS** | All filters run in MongoDB `$match` queries with regex escaping and numeric validation. |
| 8 | Sorting by price, newest, and popularity | **PASS** | `price_asc`, `price_desc`, `newest`, `popular` (`views: -1`). |
| 9 | MongoDB backend pagination | **PASS** | `$skip`, `$limit`, `countDocuments`, returning `totalItems`, `currentPage`, `totalPages`, `hasNextPage`, `hasPrevPage`. |
| 10 | Buyer order creation & complete order lifecycle | **PARTIAL → FIXED** | Lifecycle `pending → confirmed → shipped → delivered` / `cancelled` / `refunded` works; fixed weak `shippingAddress` object/non-string validation and admin order search by buyer/seller name/email. |
| 11 | Separate order status and payment status | **PASS** | `orders.status` and `orders.paymentStatus` tracked independently. |
| 12 | Stripe Checkout & server-side payment verification | **NOT VERIFIED (LIVE) / PASS (MOCKED)** | Implemented with `stripe` SDK, raw-body webhook signature check, and session retrieval; live Stripe test-mode keys not yet configured/tested. |
| 13 | Unique transaction IDs & duplicate payment prevention | **PASS** | `TXN-<uuid>` unique index on `payments.transactionId` + atomic `paymentStatus: { $ne: "paid" }` guard. |
| 14 | Buyer, Seller, and Admin payment-history authorization | **PASS** | `GET /api/payments/my-history` filters by caller's `buyerId`/`sellerId`; `GET /api/payments/admin/all` requires `verifyAdmin`. |
| 15 | Reviews only for delivered orders, one review per order | **PASS** | Verified `order.buyerId`, `order.status === "delivered"`, and unique index on `reviews.orderId`. |
| 16 | Wishlist and notifications | **PASS** | `users.wishlist` (`$addToSet`/`$pull`) + `notifications` collection with read/read-all endpoints. |
| 17 | Gemini AI grounded only in actual approved listings | **NOT VERIFIED (LIVE) / PASS (MOCKED)** | Queries only approved listings with safe field projection; added timeout/network error handling. Live `GEMINI_API_KEY` test pending. |
| 18 | User, Seller, and Admin analytics via MongoDB aggregation | **PASS** | Uses `$match`, `$group`, `$project`, `$lookup`, `$sort`, `$dateToString`. |

---

## 2. Security Audit Results

- **Better Auth JWT Verification (`src/middleware/verifyToken.js`):** Uses `jose.createRemoteJWKSet` + `jwtVerify` with `issuer` and `audience`. Hardened to require `exp` and `sub` claims (`requiredClaims: ["exp", "sub"]`).
- **Role Escalation Prevention:** `PATCH /api/users/me` whitelists only `name`, `profileImage`, `phone`, `address` (and `businessName`/`businessDescription` for sellers); `role`, `sellerStatus`, and `isBanned` are ignored and always read from MongoDB.
- **IDOR & Ownership Checks:** Verified on `orders/:id`, `payments/checkout`, `payments/verify-session/:sessionId`, `listings/:id` (edit/delete), `notifications/:id/read`, and `reviews` (`buyerId` check).
- **NoSQL Injection Prevention:** `sanitizeRequest` recursively strips `$`-prefixed and dotted keys from `req.body` and `req.query`; `escapeRegex` escapes regex metacharacters.
- **CORS & Rate Limiting:** Fixed CORS rejection to return `403` (`ApiError`) instead of `500`. Rate limiter active on `/api` (200 req/min) and `/api/ai/chat` (20 req/min).
- **Stripe Webhook & Price Integrity:** Raw body mounted before `express.json()`, signature verified via `stripe.webhooks.constructEvent`, and checkout amount read exclusively from MongoDB `order.amount`. Fixed `successUrl`/`cancelUrl` validation to prevent open redirects to untrusted external domains.
- **Sensitive Data Exposure:** `password` is stripped by `sanitizeUserProfile`; `nidOrDocument` is never returned in public endpoints or passed to Gemini AI.

---

## 3. Database Audit (8 Collections)

**Assignment Discrepancy Note:** `Assignment-10_CAT_0004-MS.pdf` (pp. 4–5) states *"The platform will use 8 MongoDB collections"* and lists `1. users`, `2. categories`, `3. listings`, `4. orders`, `5. payments`, `6. reviews`, skips `7.`, and lists `8. sellerApplications`. Because notifications are explicitly required (PDF p. 16), `notifications` is implemented as the 8th collection without inventing an undocumented collection.

All 8 collections have appropriate unique, compound, and text indexes in `src/config/db.js`.

---

## 4. Issues Found & Fixed

| Severity | Issue | Root Cause & Affected File(s) | Fix Applied |
|---|---|---|---|
| **HIGH** | Admin order search only matched 24-char ObjectIds, ignoring user name/email searches | `getAdminOrders` in `src/modules/orders/orders.service.js` only checked `/^[a-f\d]{24}$/i`. | Added user lookup by `name`/`email` regex to match `buyerId`/`sellerId` as well as Order ID, plus invalid date validation (`400`). |
| **MEDIUM** | Admin could not filter listings by `sellerId` (`GET /api/listings/admin/all?sellerId=...`) | `buildListingFilter` in `src/modules/listings/listings.service.js` ignored `query.sellerId`. | Added `sellerId` filter support when `publicOnly === false` so admins can inspect a seller's listings. |
| **MEDIUM** | Sellers could edit `sold` or `removed` listings | `updateSellerListing` in `src/modules/listings/listings.service.js` did not check `existing.status`. | Blocked editing `sold` or `removed` listings with `400 Bad Request`. |
| **MEDIUM** | Weak `shippingAddress` validation in `POST /api/orders` | `createOrder` in `src/modules/orders/orders.service.js` allowed empty objects or non-string primitives. | Enforced either a string (`>= 5` chars) or a non-empty structured address object. |
| **MEDIUM** | Open-redirect risk in `successUrl`/`cancelUrl` on Stripe checkout | `initiateCheckout` in `src/modules/payments/payments.service.js` accepted any `http*` URL. | Restricted `successUrl`/`cancelUrl` origins to `env.clientUrls` allowlist; also added explicit `Buffer.isBuffer` check on webhook raw body. |
| **MEDIUM** | CORS origin rejection returned `500` instead of `403` | `src/app.js` passed plain `new Error(...)` to CORS callback. | Passed `new ApiError(403, "CORS origin not allowed")`. |
| **LOW** | `verifyToken` did not explicitly require `exp` and `sub` claims | `src/middleware/verifyToken.js` omitted `requiredClaims`. | Added `requiredClaims: ["exp", "sub"]` to `jwtVerify`. |
| **LOW** | Gemini `fetch` lacked timeout/network error handling | `callGeminiApi` in `src/modules/aiAssistant/aiAssistant.service.js` could throw raw `500` on network failure. | Added `AbortSignal.timeout(15000)` and `try/catch` returning clean `502`/`504`. |

---

## 5. Live Integration Tests Still Pending

Because this environment blocks outbound MongoDB Atlas SRV DNS (`ECONNREFUSED`) and does not have live Better Auth, Stripe, or Gemini credentials configured:
1. **MongoDB Atlas:** Start server or run `TEST_MONGODB_URI="<atlas-uri>" npm test` from a network with Atlas access.
2. **Better Auth JWKS:** Start `my-fontend-cliend` with `jwt()` plugin enabled, obtain a real JWT from `/api/auth/token`, and call `GET /api/users/me`.
3. **Stripe Test Mode:** Configure `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (via `stripe listen --forward-to localhost:5000/api/payments/webhook`), create an order, and complete a test checkout.
4. **Gemini API:** Configure `GEMINI_API_KEY` and call `POST /api/ai/chat`.
