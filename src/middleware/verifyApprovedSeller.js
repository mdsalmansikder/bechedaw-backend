import { ApiError } from "../utils/ApiError.js";

export function verifyApprovedSeller(req, _res, next) {
  if (!req.user) {
    return next(new ApiError(401, "Authentication required"));
  }
  if (req.user.role !== "seller") {
    return next(new ApiError(403, "Forbidden: seller account required"));
  }
  if (req.user.sellerStatus !== "approved") {
    return next(
      new ApiError(
        403,
        `Seller account is currently '${req.user.sellerStatus || "pending"}'. Admin approval is required.`
      )
    );
  }
  return next();
}
