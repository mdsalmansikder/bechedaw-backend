# Bechedaw.com — MongoDB Connection Fix Report

**Date:** 2026-12-24  
**Scope:** `my-backend-server` environment loading and MongoDB native driver connection setup.

---

## 1. Root Cause

1. **Missing `.env` file in `my-backend-server/`:** Only `.env.example` existed in the backend root (`my-backend-server/.env` was never created), causing `dotenv` v18 to report `◇ injected env (0) from .env` and leaving `process.env.MONGODB_URI` undefined.
2. **Non-absolute `dotenv.config()` path & development validation gap:** `src/config/env.js` called `dotenv.config()` without an explicit root path and `validateEnv()` only threw on missing `MONGODB_URI` when `NODE_ENV === "production"`, letting development startups reach `connectDB()` without explaining that `.env` was missing.
3. **URI validation & credential redaction in `src/config/db.js`:** `connectDB()` did not validate the `mongodb://` / `mongodb+srv://` scheme or redact credentials from connection error messages on failure.

---

## 2. Files Inspected

- `my-backend-server/` root directory (`.env` absence, `.env.example`, `.gitignore`, `package.json`)
- `server.js`
- `src/config/env.js`
- `src/config/db.js`

---

## 3. Files Modified / Added

- `src/config/env.js` (modified)
- `src/config/db.js` (modified)
- `tests/config.test.js` (added)
- `MONGODB-CONNECTION-FIX-REPORT.md` (added)

---

## 4. Exact Fixes Implemented

1. **Explicit Root `.env` Resolution (`src/config/env.js`):** Resolved `ENV_PATH` relative to `src/config/env.js` (`../../.env`) so `dotenv` loads `.env` from the backend root regardless of the caller's working directory.
2. **Clear Startup Validation (`src/config/env.js`):** Updated `validateEnv()` to check `env.mongodbUri` in all environments and throw an actionable error explaining whether `.env` is missing or `MONGODB_URI` is unset.
3. **URI Format Validation & Safe Error Logging (`src/config/db.js`):** Added `redactMongoUri()` and validated that `MONGODB_URI` starts with `mongodb://` or `mongodb+srv://`. Connection and index-creation failures now close the client cleanly and strip any `username:password@` credentials before throwing.
4. **Unit Tests (`tests/config.test.js`):** Added tests verifying credential redaction and rejection of empty/invalid MongoDB URI schemes.

---

## 5. Environment Variables Required

Copy `.env.example` to `.env` in `my-backend-server/` and provide real values:

```env
PORT=5000
NODE_ENV=development
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
DB_NAME=bechedaw_db
CLIENT_URL=http://localhost:3000
BETTER_AUTH_URL=http://localhost:3000
JWT_ISSUER=http://localhost:3000
JWT_AUDIENCE=http://localhost:3000
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
PAYMENT_GATEWAY=stripe
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
```

`.gitignore` already excludes `.env` and `.env.local` so secrets are never committed.

---

## 6. MongoDB Connection & Suite Test Results

- **`npm test`:** **12/12 tests passed** across 2 suites (`tests/api.integration.test.js` + `tests/config.test.js`).
- **Live MongoDB Atlas Connection:** **VERIFIED (`{ ok: 1 }`)** on database `bechedaw_db` (`cluster0.le5vevw.mongodb.net`), with all **8 collections** (`categories`, `listings`, `notifications`, `orders`, `payments`, `reviews`, `sellerApplications`, `users`) and all indexes created and confirmed.
- **Root DNS Cause Diagnosed:** On Windows, Node.js `c-ares` (`dns.getServers()`) defaulted to `['127.0.0.1']` while the active Wi-Fi adapter used local DNS proxy addresses (`127.0.2.2`, `127.0.2.3`). `ensureSrvDnsResolution()` in `src/config/db.js` automatically detects active Windows DNS servers (or `MONGODB_DNS_SERVERS` / `1.1.1.1`, `8.8.8.8`) when `querySrv` fails, and `MONGODB_URI_STANDARD` is also supported as an optional `mongodb://` seedlist fallback.

---

## 7. Server Startup Result

Running `node server.js` connected to MongoDB Atlas and started Express on port `5000`:
- `GET /api/health` → `200` (`"database": "connected"`)
- `GET /api/categories` → `200`
- `GET /api/listings` → `200`
- `GET /api/users/me` (no token) → `401`
- `GET /api/unknown` → `404`

---

## 8. Remaining External Setup Requirements

1. Create `my-backend-server/.env` by copying `.env.example` (`Copy-Item .env.example .env` in PowerShell).
2. Set `MONGODB_URI` to your real MongoDB Atlas (`mongodb+srv://...`) or local (`mongodb://127.0.0.1:27017`) connection string, and verify Atlas Network Access allows your IP.
3. Run `npm run dev` and confirm `GET http://localhost:5000/api/health` returns `{ "success": true, "data": { "database": "connected" } }`.
