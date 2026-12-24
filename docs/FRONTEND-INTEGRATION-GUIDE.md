# Bechedaw.com — Frontend Integration Guide (Next.js + Better Auth)

> **Backend Base URL (Local):** `http://localhost:5000/api`  
> **Single Source of Truth:** [`docs/API-CONTRACT.md`](./API-CONTRACT.md)

---

## 1. Environment Variables

### Frontend (`my-fontend-cliend/.env.local`)
```env
# Better Auth
BETTER_AUTH_SECRET=<same-secret-in-production>
BETTER_AUTH_URL=http://localhost:3000
NEXT_PUBLIC_BETTER_AUTH_URL=http://localhost:3000

# MongoDB (for Better Auth adapter)
mongodb_url=<your-mongodb-uri>

# Express Backend API
NEXT_PUBLIC_API_URL=http://localhost:5000/api
```

### Backend (`my-backend-server/.env`)
```env
PORT=5000
NODE_ENV=development
MONGODB_URI=<your-mongodb-uri>
DB_NAME=bechedaw_db
CLIENT_URL=http://localhost:3000
BETTER_AUTH_URL=http://localhost:3000
JWT_ISSUER=http://localhost:3000
JWT_AUDIENCE=http://localhost:3000
GEMINI_API_KEY=<your-gemini-api-key>
GEMINI_MODEL=gemini-2.5-flash
PAYMENT_GATEWAY=stripe
STRIPE_SECRET_KEY=<your-stripe-secret-key>
STRIPE_WEBHOOK_SECRET=<your-stripe-webhook-secret>
```

> **Production Note:** Update `CLIENT_URL`, `BETTER_AUTH_URL`, `JWT_ISSUER`, `JWT_AUDIENCE`, and `NEXT_PUBLIC_API_URL` to your deployed HTTPS domains (comma-separate multiple origins in `CLIENT_URL`).

---

## 2. Better Auth JWT Setup & Request Helper

The Express backend verifies Better Auth JWTs via JWKS at `${BETTER_AUTH_URL}/api/auth/jwks` (`iss === JWT_ISSUER`, `aud === JWT_AUDIENCE`, `exp` & `sub` required).

### Required Frontend Auth Setup (`app/lib/auth.ts`)
1. Enable the `jwt()` plugin in `betterAuth({ database: mongodbAdapter(db), plugins: [jwt()] })`.
2. Expose `app/api/auth/[...all]/route.ts` using `toNextJsHandler(auth)`.
3. On the client, fetch a JWT via `authClient.token()` (or `GET /api/auth/token`) and attach it as `Authorization: Bearer <jwt>`.

```ts
// lib/apiClient.ts
const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string } = {}
): Promise<{ success: boolean; message: string; data: T; meta?: any }> {
  const { token, headers, ...rest } = options;
  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });

  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || "API request failed");
  }
  return json;
}
```

---

## 3. Integration Examples by Module

### A. Login & Authenticated Profile (`GET /api/users/me`)
```ts
const me = await apiFetch("/users/me", { token });
```
**Response (`200`):**
```json
{
  "success": true,
  "message": "Profile fetched successfully",
  "data": {
    "_id": "676a...",
    "name": "Ayesha Rahman",
    "email": "ayesha@example.com",
    "role": "user",
    "sellerStatus": null,
    "isBanned": false,
    "wishlist": []
  }
}
```

### B. Public Listing Browsing & Advanced Search (`GET /api/listings`)
```ts
const params = new URLSearchParams({
  search: "iPhone",
  category: categoryId,
  minPrice: "10000",
  maxPrice: "35000",
  condition: "used",
  location: "Dhaka",
  sort: "price_asc", // price_asc | price_desc | newest | popular
  page: "1",
  limit: "12",
});
const res = await apiFetch(`/listings?${params.toString()}`);
```
**Response (`200`):**
```json
{
  "success": true,
  "message": "Listings fetched successfully",
  "data": [{ "_id": "...", "title": "iPhone 13 Pro", "price": 28000, "condition": "used", "location": "Dhaka", "status": "approved" }],
  "meta": { "totalItems": 1, "currentPage": 1, "totalPages": 1, "hasNextPage": false, "hasPrevPage": false }
}
```

### C. Seller Listing Creation (`POST /api/listings` — Approved Seller Only)
```ts
const created = await apiFetch("/listings", {
  method: "POST",
  token,
  body: JSON.stringify({
    title: "iPhone 13 Pro 128GB",
    description: "Clean pre-owned phone with box.",
    images: ["https://cdn.example.com/iphone.jpg"],
    price: 28000,
    categoryId,
    condition: "used",
    location: "Dhaka",
  }),
});
```
**Response (`201`):** Listing created with `status: "pending"`.

### D. Admin Listing Approval (`PATCH /api/listings/:id/moderate` — Admin Only)
```ts
const moderated = await apiFetch(`/listings/${listingId}/moderate`, {
  method: "PATCH",
  token: adminToken,
  body: JSON.stringify({ status: "approved" }), // "approved" | "rejected"
});
```

### E. Buyer Order Creation (`POST /api/orders`)
> **Note:** Never send `amount` from frontend; backend reads `listing.price` from MongoDB.
```ts
const order = await apiFetch("/orders", {
  method: "POST",
  token,
  body: JSON.stringify({
    listingId,
    shippingAddress: "House 12, Road 5, Dhanmondi, Dhaka",
  }),
});
```
**Response (`201`):** `{ status: "pending", paymentStatus: "unpaid", amount: 28000, ... }`.

### F. Stripe Checkout & Server-Side Verification
```ts
// 1. Create Checkout Session
const checkout = await apiFetch("/payments/checkout", {
  method: "POST",
  token,
  body: JSON.stringify({ orderId }),
});
window.location.href = checkout.data.checkoutUrl;

// 2. On success redirect page (?session_id=cs_...), verify server-side:
const verified = await apiFetch(`/payments/verify-session/${sessionId}`, { token });
```

### G. Reviews & Wishlist
```ts
// Wishlist
await apiFetch(`/wishlist/${listingId}`, { method: "POST", token });
const wishlist = await apiFetch("/wishlist", { token });
await apiFetch(`/wishlist/${listingId}`, { method: "DELETE", token });

// Review (only after order.status === "delivered", 1 per order)
await apiFetch("/reviews", {
  method: "POST",
  token,
  body: JSON.stringify({ orderId, rating: 5, comment: "Smooth transaction!" }),
});
```

### H. Notifications
```ts
const notifications = await apiFetch("/notifications?unreadOnly=true", { token });
await apiFetch(`/notifications/${notificationId}/read`, { method: "PATCH", token });
await apiFetch("/notifications/read-all", { method: "PATCH", token });
```

### I. Dashboard Analytics
```ts
const userStats = await apiFetch("/analytics/user", { token });
const sellerStats = await apiFetch("/analytics/seller", { token: sellerToken });
const adminStats = await apiFetch("/analytics/admin", { token: adminToken });
```

### J. Gemini AI Shopping Assistant (`POST /api/ai/chat`)
```ts
const aiRes = await apiFetch("/ai/chat", {
  method: "POST",
  body: JSON.stringify({ message: "I need a used iPhone under 30000 BDT in Dhaka" }),
});
```
**Response (`200`):** Returns `{ reply, recommendedListings }` grounded strictly on real approved listings.

---

## 4. Known Limitations & Remaining Integration Blockers

1. **Frontend Better Auth Setup Incomplete:** `my-fontend-cliend/app/lib/auth.ts` currently lacks the `jwt()` plugin, `app/api/auth/[...all]/route.ts` is not yet created, and it points to `mongodb://localhost:27017/database` instead of `process.env.mongodb_url`.
2. **Live External Services Pending Verification:** MongoDB Atlas SRV DNS was unreachable in the sandbox environment, and live Better Auth JWKS, Stripe test-mode Checkout/webhook, and Google Gemini API keys have not yet been tested end-to-end against live endpoints.
