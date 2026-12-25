import { Router } from "express";
import { verifyToken } from "../../middleware/verifyToken.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import { verifyApprovedSeller } from "../../middleware/verifyApprovedSeller.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import * as controller from "./orders.controller.js";

const router = Router();

router.use(verifyToken, checkBannedUser);

router.post("/", controller.create);
router.post("/cart", controller.createCart);
router.get("/my-orders", controller.myOrders);
router.get("/seller-sales", verifyApprovedSeller, controller.sellerSales);
router.get("/admin/all", verifyAdmin, controller.adminAll);

router.get("/:id", controller.getById);
router.patch("/:id/confirm", verifyApprovedSeller, controller.confirm);
router.patch("/:id/status", verifyApprovedSeller, controller.updateStatus);
router.patch("/:id/ship", verifyApprovedSeller, controller.ship);
router.patch("/:id/deliver", controller.deliver);
router.patch("/:id/collect-cod", controller.collectCod);
router.patch("/:id/cancel", controller.cancel);
router.patch("/:id/refund", verifyAdmin, controller.refund);

export default router;
