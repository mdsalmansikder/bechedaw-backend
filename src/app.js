import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import { getDB } from "./config/db.js";
import { ApiError } from "./utils/ApiError.js";
import { sanitizeRequest } from "./middleware/validateRequest.js";
import { createRateLimiter } from "./middleware/rateLimiter.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { webhook as stripeWebhookHandler } from "./modules/payments/payments.controller.js";

import usersRoutes from "./modules/users/users.routes.js";
import categoriesRoutes from "./modules/categories/categories.routes.js";
import listingsRoutes from "./modules/listings/listings.routes.js";
import sellerApplicationsRoutes from "./modules/sellerApplications/sellerApplications.routes.js";
import ordersRoutes from "./modules/orders/orders.routes.js";
import paymentsRoutes from "./modules/payments/payments.routes.js";
import reviewsRoutes from "./modules/reviews/reviews.routes.js";
import wishlistRoutes from "./modules/wishlist/wishlist.routes.js";
import notificationsRoutes from "./modules/notifications/notifications.routes.js";
import analyticsRoutes from "./modules/analytics/analytics.routes.js";
import aiRoutes from "./modules/aiAssistant/aiAssistant.routes.js";
import uploadsRoutes from "./modules/uploads/uploads.routes.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || env.clientUrls.includes(origin)) {
          return callback(null, true);
        }
        return callback(new ApiError(403, "CORS origin not allowed"));
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    })
  );

  // Stripe webhook requires raw body for signature verification
  app.post(
    "/api/payments/webhook",
    express.raw({ type: "application/json" }),
    stripeWebhookHandler
  );

  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true, limit: "2mb" }));
  app.use(sanitizeRequest);

  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 200,
  });
  app.use("/api", apiLimiter);

  app.get("/api/health", async (_req, res) => {
    let dbStatus = "disconnected";
    try {
      await getDB().command({ ping: 1 });
      dbStatus = "connected";
    } catch {
      dbStatus = "disconnected";
    }
    return res.status(200).json({
      success: true,
      message: "Bechedaw.com API is healthy",
      data: {
        status: "ok",
        database: dbStatus,
        timestamp: new Date().toISOString(),
      },
    });
  });

  app.use("/api/users", usersRoutes);
  app.use("/api/categories", categoriesRoutes);
  app.use("/api/listings", listingsRoutes);
  app.use("/api/seller-applications", sellerApplicationsRoutes);
  app.use("/api/orders", ordersRoutes);
  app.use("/api/payments", paymentsRoutes);
  app.use("/api/reviews", reviewsRoutes);
  app.use("/api/wishlist", wishlistRoutes);
  app.use("/api/notifications", notificationsRoutes);
  app.use("/api/analytics", analyticsRoutes);
  app.use("/api/ai", aiRoutes);
  app.use("/api/uploads", uploadsRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
