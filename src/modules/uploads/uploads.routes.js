import { Router } from "express";
import multer from "multer";
import { ApiError } from "../../utils/ApiError.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import { verifyUser } from "../../middleware/verifyUser.js";
import { verifyApprovedSeller } from "../../middleware/verifyApprovedSeller.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import { createRateLimiter } from "../../middleware/rateLimiter.js";
import { MAX_IMAGE_BYTES } from "./uploads.service.js";
import * as controller from "./uploads.controller.js";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_BYTES,
    files: 8,
  },
});

const uploadLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message: "Too many image uploads, please wait a moment and try again.",
});

function handleMulter(middleware) {
  return (req, res, next) => {
    middleware(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return next(new ApiError(400, "Image file size must be 5 MB or smaller."));
        }
        if (err.code === "LIMIT_FILE_COUNT") {
          return next(new ApiError(400, "Maximum 8 images can be uploaded at once."));
        }
        return next(new ApiError(400, err.message || "Invalid multipart upload."));
      }
      return next(err);
    });
  };
}

router.use(verifyToken, verifyUser, checkBannedUser);

router.post(
  "/image",
  uploadLimiter,
  handleMulter(upload.single("image")),
  controller.uploadSingleImage
);

router.post(
  "/images",
  uploadLimiter,
  verifyApprovedSeller,
  handleMulter(upload.array("images", 8)),
  controller.uploadMultipleImages
);

router.post("/validate-url", controller.validateImageUrl);

export default router;
