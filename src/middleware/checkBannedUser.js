import { ApiError } from "../utils/ApiError.js";

export function checkBannedUser(req, _res, next) {
  if (!req.user) {
    return next(new ApiError(401, "Authentication required"));
  }
  if (req.user.isBanned === true) {
    return next(new ApiError(403, "Your account has been suspended. Contact support."));
  }
  return next();
}
