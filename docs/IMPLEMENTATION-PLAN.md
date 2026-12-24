# Bechedaw.com — Backend Implementation Plan

> **Primary Source of Truth:** `Assignment-10_CAT_0004-MS.pdf`  
> **Workspace:** `my-backend-server` (Express 5.3.0, ES Modules, MongoDB Native Driver 8.0.0, `jose` 6.3.1)

---

## 1. Phase 1 Workspace Inspection Summary

### Existing Backend (`my-backend-server`)
- **Runtime & Module System:** Node.js `v24.18.0`, npm `11.16.0`, `"type": "module"` (ES Modules).
- **Entry Point:** `index.js` (currently empty, `0` bytes).
- **Installed Packages (`package.json`):**
  - `express` (`^5.3.0`)
  - `mongodb` (`^8.0.0`)
  - `jose` (`^6.3.1`)
  - `cors` (`^2.8.6`)
  - `dotenv` (`^18.0.10`)
  - `stripe` (`^23.4.0`)
  - `nodemon` (`^3.1.14`, devDependency)
- **Missing Packages / Config:**
  - Google Gemini SDK (`@google/genai`) or REST client integration for Bechedaw Assistant.
  - `.env` and `.env.example`.
  - Git repository (`.git` not initialized yet).

### Existing Frontend (`../my-fontend-cliend`)
- **Framework:** Next.js `16.5.3` (App Router), React `19.3.1`, TypeScript `^5`.
- **Auth:** `better-auth` (`^1.7.32`), `@better-auth/mongo-adapter` (`^1.7.31`), `mongodb` (`^7.10.1`).
- **Auth Config (`app/lib/auth.ts`):** Minimal `betterAuth({ database: mongodbAdapter(db) })` without the `jwt()` plugin configured yet; `.env` defines `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL=http://localhost:3000`, and `mongodb_url`.

---

## 2. Discrepancies & Items Requiring Confirmation

1. **Database Collection Count Discrepancy (PDF pp. 4–5):**
   - The PDF states *"The platform will use 8 MongoDB collections"* and lists:
     1. `users`
     2. `categories`
     3. `listings`
     4. `orders`
     5. `payments`
     6. `reviews`
     *(Number 7 is skipped in the PDF)*
     8. `sellerApplications`
   - **Action:** We will not invent a phantom collection #7. The backend also requires notifications (Section 15 of Master Prompt / PDF p. 16), which is cleanly served by a `notifications` collection. Awaiting user confirmation on whether to include `notifications` as the 8th collection.
2. **Payment Gateway Selection:**
   - `stripe` (`^23.4.0`) is already installed in `package.json`, while the PDF allows Stripe or SSLCommerz. Awaiting confirmation to proceed with **Stripe**.
3. **Better Auth JWT & User Mapping Strategy:**
   - Better Auth `1.7.32` with `jwt()` plugin exposes JWKS at `${BETTER_AUTH_URL}/api/auth/jwks` with default `issuer` and `audience` equal to `${BETTER_AUTH_URL}` (`http://localhost:3000`).
   - Backend `verifyToken` will verify JWT signatures via `jose.createRemoteJWKSet` + `jose.jwtVerify(token, JWKS, { issuer, audience })`, then resolve the authoritative marketplace profile in `users` (by `authUserId` or `email`) so `role`, `sellerStatus`, and `isBanned` are always enforced from MongoDB, never from client payloads.
4. **Git Commits:**
   - Assignment requires at least 12 meaningful server-side commits. Awaiting authorization to run `git init` and commit logically after phases.

---

## 3. Target Modular Architecture

```text
my-backend-server/
├── docs/
│   ├── IMPLEMENTATION-PLAN.md
│   └── API-CONTRACT.md
├── src/
│   ├── config/
│   │   ├── env.js
│   │   └── db.js
│   ├── middleware/
│   │   ├── verifyToken.js
│   │   ├── verifyAdmin.js
│   │   ├── verifyUser.js
│   │   ├── verifySeller.js
│   │   ├── verifyApprovedSeller.js
│   │   ├── checkBannedUser.js
│   │   ├── validateRequest.js
│   │   ├── rateLimiter.js
│   │   └── errorHandler.js
│   ├── modules/
│   │   ├── users/
│   │   ├── categories/
│   │   ├── listings/
│   │   ├── sellerApplications/
│   │   ├── orders/
│   │   ├── payments/
│   │   ├── reviews/
│   │   ├── wishlist/
│   │   ├── notifications/
│   │   ├── analytics/
│   │   └── aiAssistant/
│   ├── utils/
│   │   ├── ApiError.js
│   │   ├── response.js
│   │   ├── sanitize.js
│   │   └── validators.js
│   └── app.js
├── server.js
├── .env.example
└── package.json
```

---

## 4. Development Phases

- **Phase 1:** Workspace inspection, `docs/IMPLEMENTATION-PLAN.md`, `docs/API-CONTRACT.md`, and requirement confirmations.
- **Phase 2:** Environment config (`env.js`, `.env.example`), MongoDB connection (`db.js`), and collection indexes.
- **Phase 3:** `jose` JWKS verification (`verifyToken`) and RBAC/ban/rate-limit/error middleware.
- **Phase 4:** `users`, `sellerApplications`, and `categories` modules.
- **Phase 5:** `listings` module with MongoDB-native search, filter, sort, and pagination.
- **Phase 6:** `orders` and `wishlist` modules with atomic stock/listing status checks.
- **Phase 7:** `payments` module (Stripe Checkout + webhook/server-side verification + refunds).
- **Phase 8:** `reviews` and `notifications` modules.
- **Phase 9:** `aiAssistant` module (Google Gemini API grounded on approved MongoDB listings).
- **Phase 10:** `analytics` module (MongoDB aggregation pipelines for User, Seller, and Admin dashboards).
- **Phase 11:** Automated integration/security test suite & Postman collection.
- **Phase 12:** Production deployment checklist, README, and final audit.
