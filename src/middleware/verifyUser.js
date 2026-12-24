import { ApiError } from "../utils/ApiError.js";

const ALLOWED_ROLES = new Set(["user", "seller", "admin"]);

export function verifyUser(req, _res, next) {
  if (!req.user) {
    return next(new ApiError(401, "Authentication required"));
  }
  if (!ALLOWED_ROLES.has(req.user.role)) {
    return next(new ApiError(403, "Forbidden: valid user role required"));
  }
  return next();
}
