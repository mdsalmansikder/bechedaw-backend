# Bechedaw.com — MongoDB Collections & Indexes

All 8 collections and their indexes are automatically ensured on startup by `ensureIndexes(db)` in `src/config/db.js`.

| # | Collection | Indexes | Purpose |
|---|---|---|---|
| 1 | `users` | `email` (unique), `authUserId` (unique, sparse), `{ role: 1, sellerStatus: 1 }`, `isBanned` | Account profiles, Better Auth mapping, RBAC, ban enforcement, wishlist |
| 2 | `categories` | `name` (unique), `isActive` | Product categories |
| 3 | `listings` | `{ title: "text", description: "text" }`, `{ status: 1, categoryId: 1, price: 1 }`, `{ sellerId: 1, status: 1 }`, `{ isFeatured: 1, status: 1, createdAt: -1 }`, `{ views: -1 }` | Marketplace listings, moderation, search, filtering, sorting |
| 4 | `orders` | `{ buyerId: 1, createdAt: -1 }`, `{ sellerId: 1, createdAt: -1 }`, `{ listingId: 1, status: 1 }`, `{ status: 1, paymentStatus: 1 }` | Buyer & seller order tracking, status & payment state |
| 5 | `payments` | `transactionId` (unique), `{ orderId: 1, status: 1 }`, `stripeSessionId` (sparse) | Stripe payment audit & duplicate prevention |
| 6 | `reviews` | `orderId` (unique), `{ sellerId: 1, createdAt: -1 }`, `{ listingId: 1, createdAt: -1 }` | 1-per-order delivered reviews & seller trust ratings |
| 7 | `notifications` | `{ userId: 1, isRead: 1, createdAt: -1 }` | Seller/buyer/application/order notifications |
| 8 | `sellerApplications` | `{ userId: 1, status: 1 }`, `{ status: 1, createdAt: -1 }` | Auditable seller onboarding & NID verification |
