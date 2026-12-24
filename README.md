# Bechedaw.com — Backend Server

Production-ready modular Express.js + MongoDB Native Driver backend for **Bechedaw.com — Community Buy & Sell Marketplace for Pre-Owned Goods**.

## Key Features

- **Better Auth JWT Verification (`jose`)**: Verifies RS256/EdDSA JWTs against `${BETTER_AUTH_URL}/api/auth/jwks` (`iss`, `aud`, `exp`, signature) and resolves authoritative `role`, `sellerStatus`, and `isBanned` from MongoDB `users`.
- **Strict RBAC & Security**: `verifyToken`, `checkBannedUser`, `verifyUser`, `verifySeller`, `verifyApprovedSeller`, `verifyAdmin`, NoSQL `$`-operator sanitization, CORS origin allowlist, sliding-window rate limiting.
- **Marketplace Modules**: Users, Seller Applications (with private NID handling), Categories, Listings (MongoDB search/filter/sort/pagination), Orders, Wishlist, Stripe Payments (Checkout + Webhook signature verification + session verification), Reviews, Notifications, Analytics (MongoDB Aggregation Pipelines), and **Bechedaw AI Assistant** (Google Gemini API grounded strictly on real approved listings).

## Tech Stack & Packages

- `express` (`^5.3.0`)
- `mongodb` (`^8.0.0`)
- `jose` (`^6.3.1`)
- `stripe` (`^23.4.0`)
- `cors` (`^2.8.6`)
- `dotenv` (`^18.0.10`)
- `nodemon` (`^3.1.14`)

## Quick Start

1. Copy `.env.example` to `.env` and fill in your values:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run development server:
   ```bash
   npm run dev
   ```
4. Run automated integration & security tests:
   ```bash
   npm test
   ```

## Frontend Integration Guide (Next.js + Better Auth)

1. Enable Better Auth's `jwt()` plugin in `app/lib/auth.ts` and expose `/api/auth/[...all]/route.ts`.
2. Fetch a JWT from Better Auth (`/api/auth/token` or `authClient.token()`) and attach it to backend requests:
   ```http
   Authorization: Bearer <jwt>
   ```
3. Configure `CLIENT_URL` in `.env` to match your frontend origin(s) (comma-separated for local + production).
4. See [`docs/API-CONTRACT.md`](docs/API-CONTRACT.md) for every endpoint, payload, pagination format, and response schema.
5. Import [`docs/POSTMAN-COLLECTION.json`](docs/POSTMAN-COLLECTION.json) into Postman for manual verification.

## Deployment Checklist

- Set `NODE_ENV=production` and all secrets (`MONGODB_URI`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `GEMINI_API_KEY`, `BETTER_AUTH_URL`, `JWT_ISSUER`, `JWT_AUDIENCE`, `CLIENT_URL`).
- Configure Stripe Webhook endpoint to `POST https://<your-api-domain>/api/payments/webhook`.
- Verify `GET /api/health` returns `{ "success": true, "data": { "database": "connected" } }`.
