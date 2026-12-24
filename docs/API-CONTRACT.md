# Bechedaw.com — Shared API Contract

> **Base URL (Local):** `http://localhost:5000/api`  
> **Health Check:** `GET /api/health`  
> **Authentication Header:** `Authorization: Bearer <better-auth-jwt>`  
> **CORS Allowed Origins:** Configured via `CLIENT_URL` (e.g. `http://localhost:3000`)

---

## 1. Standard Response & Pagination Format

### Success Response
```json
{
  "success": true,
  "message": "Operation successful",
  "data": {}
}
```
When pagination or metadata is present, `meta` is included:
```json
{
  "success": true,
  "message": "Listings fetched successfully",
  "data": [],
  "meta": {
    "totalItems": 42,
    "currentPage": 1,
    "totalPages": 4,
    "hasNextPage": true,
    "hasPrevPage": false
  }
}
```

### Error Response
```json
{
  "success": false,
  "message": "Meaningful error message",
  "errors": []
}
```

### Standard HTTP Status Codes
- `200` OK — Successful read, update, or action
- `201` Created — Resource created
- `400` Bad Request — Validation error, malformed ObjectId, or invalid state transition
- `401` Unauthorized — Missing, invalid, or expired JWT
- `403` Forbidden — Insufficient role, pending seller restriction, banned user, or ownership violation
- `404` Not Found — Resource or route not found
- `409` Conflict — Duplicate record (e.g., duplicate review, pending seller application, or conflicting order)
- `429` Too Many Requests — Rate limit exceeded
- `500` Internal Server Error — Unexpected server failure (safe public message only)

---

## 2. Authentication & Identity Rules

1. Frontend authenticates with Better Auth (`better-auth` + `@better-auth/mongo-adapter` + `jwt()` plugin) and sends the JWT in `Authorization: Bearer <token>`.
2. Backend verifies signature, `exp`, `iss` (`JWT_ISSUER`), and `aud` (`JWT_AUDIENCE`) using `jose` against `${BETTER_AUTH_URL}/api/auth/jwks`.
3. Backend resolves the user's authoritative marketplace document in MongoDB `users` (matching `authUserId` or `email`). If first login from Better Auth, it provisions/links the `users` profile without duplicating emails.
4. `role` (`user | seller | admin`), `sellerStatus` (`pending | approved | rejected`), and `isBanned` (`boolean`) are **always** read from MongoDB `users`, never from request bodies or unverified JWT claims.
5. Banned users (`isBanned: true`) receive `403` on all restricted/mutating endpoints.

---

## 3. Endpoints by Module

### Health Check (`/api/health`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `GET` | `/api/health` | Public | Any | Server & MongoDB health check |

---

### Users (`/api/users`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `GET` | `/api/users/me` | Required | Any | Get current authenticated user profile |
| `PATCH` | `/api/users/me` | Required | Any | Update own `name`, `profileImage`, `phone`, `address` (and `businessName`, `businessDescription` for sellers). Cannot modify `role`, `sellerStatus`, or `isBanned`. |
| `GET` | `/api/users` | Required | `admin` | List & search users (`?search=&role=&sellerStatus=&isBanned=&page=&limit=`) |
| `GET` | `/api/users/:id` | Required | `admin` | Get user details and order summary |
| `PATCH` | `/api/users/:id/ban` | Required | `admin` | Ban or unban user (`{ "isBanned": true \| false }`) |
| `PATCH` | `/api/users/:id/promote` | Required | `admin` | Promote an existing `user` to `seller` (`sellerStatus: "approved"`) |

---

### Seller Applications (`/api/seller-applications`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `POST` | `/api/seller-applications` | Required | `user` | Submit seller application (`businessName`, `businessDescription`, `nidOrDocument`). Blocks duplicate `pending` applications. |
| `GET` | `/api/seller-applications/me` | Required | `user`, `seller` | View own seller application(s) and status |
| `GET` | `/api/seller-applications` | Required | `admin` | List all applications (`?status=pending\|approved\|rejected&page=&limit=`) |
| `PATCH` | `/api/seller-applications/:id/review` | Required | `admin` | Approve or reject (`{ "status": "approved" \| "rejected", "rejectionReason"?: string }`). Saves `reviewedBy`, `reviewedAt`, updates user `role`/`sellerStatus`, and creates a notification. |

> **Security:** `nidOrDocument` is restricted to the applicant and admins; never exposed in public endpoints or sent to Gemini AI.

---

### Categories (`/api/categories`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `GET` | `/api/categories` | Public | Any | Get active categories (`?includeInactive=true` for admin) |
| `GET` | `/api/categories/:id` | Public | Any | Get category by ID |
| `POST` | `/api/categories` | Required | `admin` | Create category (`name`, `description`, `image`, `isActive`) |
| `PATCH` | `/api/categories/:id` | Required | `admin` | Update category |
| `DELETE` | `/api/categories/:id` | Required | `admin` | Delete category (blocked with `409` if listings reference it) |

---

### Listings (`/api/listings`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `GET` | `/api/listings` | Public | Any | Public approved/active listings with MongoDB search, filter, sort, and pagination |
| `GET` | `/api/listings/:id` | Public | Any | Listing details (only `approved`/`active` publicly; owner/admin can view any status) |
| `POST` | `/api/listings/:id/view` | Public | Any | Atomically increment `views` (`$inc: { views: 1 }`) on approved listings |
| `GET` | `/api/listings/seller/me` | Required | `seller` (`approved`) | Seller's own listings across all statuses (`?status=&page=&limit=`) |
| `POST` | `/api/listings` | Required | `seller` (`approved`) | Create listing (`title`, `description`, `images[]`, `price`, `categoryId`, `condition`, `location`). Starts with `status: "pending"`. |
| `PATCH` | `/api/listings/:id` | Required | `seller` (`approved`) | Update own listing (rejects price/destructive edits if confirmed/paid orders exist) |
| `DELETE` | `/api/listings/:id` | Required | `seller` (`approved`) | Soft-remove or delete own listing without breaking historical order references |
| `GET` | `/api/listings/admin/all` | Required | `admin` | All listings across platform with search/filter/sort/pagination (`?sellerId=&status=&...`) |
| `PATCH` | `/api/listings/:id/moderate` | Required | `admin` | Approve/reject (`{ "status": "approved" \| "rejected" }`) + notify seller |
| `PATCH` | `/api/listings/:id/feature` | Required | `admin` | Feature/unfeature (`{ "isFeatured": true \| false }`) |
| `DELETE` | `/api/listings/:id/admin` | Required | `admin` | Remove inappropriate listing |

**Search & Pagination Query Parameters (`GET /api/listings`):**
- `search`: text match on `title` and `description`
- `category`: category ObjectId
- `minPrice`, `maxPrice`: numeric price range
- `condition`: `new | like-new | used | refurbished`
- `location`: case-insensitive location match
- `featured`: `true | false`
- `sort`: `price_asc | price_desc | newest | popular`
- `page` (default `1`), `limit` (default `12`, max `50`)

---

### Orders (`/api/orders`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `POST` | `/api/orders` | Required | `user`, `seller` | Create order (`listingId`, `shippingAddress`). Amount is read from MongoDB listing. Blocks self-purchase and unapproved/sold listings. |
| `GET` | `/api/orders/my-orders` | Required | `user`, `seller` | Buyer's placed orders (`?status=&page=&limit=`) |
| `GET` | `/api/orders/seller-sales` | Required | `seller` (`approved`) | Seller's received orders (`?status=&page=&limit=`) |
| `GET` | `/api/orders/:id` | Required | `user`, `seller`, `admin` | Order details (buyer, seller of that order, or admin only) |
| `PATCH` | `/api/orders/:id/ship` | Required | `seller` (`approved`) | Mark paid/confirmed order as `shipped` + notify buyer |
| `PATCH` | `/api/orders/:id/deliver` | Required | `user`, `seller` | Buyer marks `shipped` order as `delivered` (or seller if applicable) + notify |
| `PATCH` | `/api/orders/:id/cancel` | Required | `user`, `seller`, `admin` | Cancel permitted `pending`/`unpaid` order |
| `GET` | `/api/orders/admin/all` | Required | `admin` | All orders (`?search=<orderId\|userName\|email>&status=&paymentStatus=&from=&to=&page=&limit=`) |
| `PATCH` | `/api/orders/:id/refund` | Required | `admin` | Process refund for paid/eligible order |

---

### Payments (`/api/payments`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `POST` | `/api/payments/checkout` | Required | `user`, `seller` | Initiate Stripe Checkout session for an unpaid, non-cancelled order owned by caller. Amount read from DB. |
| `POST` | `/api/payments/webhook` | Public (Stripe Sig) | Gateway | Stripe webhook verifying `stripe-signature` server-side; creates `payments` record (`transactionId` unique), sets order `paymentStatus: "paid"` & `status: "confirmed"`, notifies seller & buyer. |
| `GET` | `/api/payments/verify-session/:sessionId` | Required | `user`, `seller` | Server-side verification fallback against Stripe API (never trusts redirect alone). |
| `GET` | `/api/payments/my-history` | Required | `user`, `seller` | Caller's payment history |
| `GET` | `/api/payments/admin/all` | Required | `admin` | All transactions (`?status=&page=&limit=`) |

---

### Reviews (`/api/reviews`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `POST` | `/api/reviews` | Required | `user`, `seller` | Create review (`orderId`, `rating` 1–5, `comment`). Only buyer of a `delivered` order; 1 review per order. |
| `GET` | `/api/reviews/listing/:listingId` | Public | Any | Reviews for a listing |
| `GET` | `/api/reviews/seller/:sellerId` | Public | Any | Reviews and average rating for a seller |
| `GET` | `/api/reviews/me` | Required | `user`, `seller` | Reviews written by current user |
| `GET` | `/api/reviews/admin/all` | Required | `admin` | All reviews for moderation |
| `DELETE` | `/api/reviews/:id` | Required | `admin` | Remove abusive/fraudulent review |

---

### Wishlist (`/api/wishlist`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `GET` | `/api/wishlist` | Required | `user`, `seller` | Get current user's saved wishlist listings |
| `POST` | `/api/wishlist/:listingId` | Required | `user`, `seller` | Add approved listing to wishlist (prevents duplicates) |
| `DELETE` | `/api/wishlist/:listingId` | Required | `user`, `seller` | Remove listing from wishlist |

---

### Notifications (`/api/notifications`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `GET` | `/api/notifications` | Required | Any | Get current user's notifications (`?unreadOnly=true&page=&limit=`) |
| `PATCH` | `/api/notifications/:id/read` | Required | Any | Mark single notification as read |
| `PATCH` | `/api/notifications/read-all` | Required | Any | Mark all own notifications as read |

---

### Analytics (`/api/analytics`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `GET` | `/api/analytics/user` | Required | `user`, `seller` | User dashboard stats (total orders, total spent, wishlist count, recent orders & reviews) via MongoDB aggregation |
| `GET` | `/api/analytics/seller` | Required | `seller` (`approved`) | Seller dashboard stats (listing counts by status, orders received, sales revenue, pending shipments, monthly revenue trends) |
| `GET` | `/api/analytics/admin` | Required | `admin` | Admin dashboard stats (total users/sellers, listings/orders/revenue, monthly trends, status distribution, popular categories, seller application counts & trends) |

---

### AI Shopping Assistant (`/api/ai`)
| Method | Endpoint | Auth | Roles | Description |
|---|---|---|---|---|
| `POST` | `/api/ai/chat` | Public / Optional Auth | Any | Bechedaw Assistant (`{ "message": string, "history"?: [] }`). Queries real approved listings in MongoDB, passes only safe public fields to Gemini API, returns assistant reply + matched real listings. |
