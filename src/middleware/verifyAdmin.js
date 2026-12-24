import { ApiError } from "../utils/ApiError.js";

export function verifyAdmin(req, _res, next) {
  if (!req.user) {
    return next(new ApiError(401, "Authentication required"));
  }
  if (req.user.role !== "admin") {
    return next(new ApiError(403, "Forbidden: admin privileges required"));
  }
  return next();
}
