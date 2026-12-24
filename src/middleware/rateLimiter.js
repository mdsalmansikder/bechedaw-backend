import { ApiError } from "../utils/ApiError.js";

/**
 * Lightweight in-memory sliding-window rate limiter.
 */
export function createRateLimiter({ windowMs = 60_000, max = 100, message = "Too many requests, please try again later." } = {}) {
  const hits = new Map();

  return (req, _res, next) => {
    const key = req.user?._id?.toString() || req.ip || "anonymous";
    const now = Date.now();
    const windowStart = now - windowMs;

    const timestamps = (hits.get(key) || []).filter((ts) => ts > windowStart);
    if (timestamps.length >= max) {
      return next(new ApiError(429, message));
    }

    timestamps.push(now);
    hits.set(key, timestamps);

    // Periodic cleanup when map grows
    if (hits.size > 5000) {
      for (const [entryKey, entryTs] of hits.entries()) {
        if (entryTs.every((ts) => ts <= windowStart)) {
          hits.delete(entryKey);
        }
      }
    }

    return next();
  };
}
