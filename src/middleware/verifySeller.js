import { ApiError } from "../utils/ApiError.js";

export function verifySeller(req, _res, next) {
  if (!req.user) {
    return next(new ApiError(401, "Authentication required"));
  }
  if (req.user.role !== "seller") {
    return next(new ApiError(403, "Forbidden: seller role required"));
  }
  return next();
}
