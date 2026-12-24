import { env } from "../config/env.js";

export function notFoundHandler(req, res) {
  return res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    errors: [],
  });
}

export function errorHandler(err, _req, res, _next) {
  const statusCode = err.statusCode || (err.type === "entity.parse.failed" ? 400 : 500);
  const isServerError = statusCode >= 500;

  if (isServerError && env.nodeEnv !== "test") {
    console.error("[ServerError]", err);
  }

  const message =
    isServerError && env.nodeEnv === "production"
      ? "Internal server error"
      : err.message || "An unexpected error occurred";

  return res.status(statusCode).json({
    success: false,
    message,
    errors: Array.isArray(err.errors) ? err.errors : [],
  });
}
