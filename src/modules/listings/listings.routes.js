import { Router } from "express";
import { optionalVerifyToken, verifyToken } from "../../middleware/verifyToken.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import { verifyApprovedSeller } from "../../middleware/verifyApprovedSeller.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import * as controller from "./listings.controller.js";

const router = Router();

// Seller & Admin specific static routes (must be declared before /:id)
router.get("/seller/me", verifyToken, checkBannedUser, verifyApprovedSeller, controller.listSellerOwn);
router.get("/admin/all", verifyToken, checkBannedUser, verifyAdmin, controller.listAdminAll);

// Public routes
router.get("/", controller.listPublic);
router.get("/:id", optionalVerifyToken, controller.getById);
router.post("/:id/view", controller.incrementView);

// Approved Seller routes
router.post("/", verifyToken, checkBannedUser, verifyApprovedSeller, controller.create);
router.patch("/:id", verifyToken, checkBannedUser, verifyApprovedSeller, controller.update);
router.delete("/:id", verifyToken, checkBannedUser, verifyApprovedSeller, controller.remove);

// Admin moderation routes
router.patch("/:id/moderate", verifyToken, checkBannedUser, verifyAdmin, controller.moderate);
router.patch("/:id/feature", verifyToken, checkBannedUser, verifyAdmin, controller.feature);
router.patch("/:id/admin", verifyToken, checkBannedUser, verifyAdmin, controller.adminUpdate);
router.delete("/:id/admin", verifyToken, checkBannedUser, verifyAdmin, controller.adminRemove);

export default router;
