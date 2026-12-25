import { Router } from "express";
import { verifyToken } from "../../middleware/verifyToken.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import * as controller from "./payments.controller.js";

const router = Router();

// Webhook is mounted with express.raw() in app.js before express.json()
router.get("/gateway-status", controller.gatewayStatus);
router.post("/checkout", verifyToken, checkBannedUser, controller.checkout);
router.get("/verify-session/:sessionId", verifyToken, checkBannedUser, controller.verifySession);
router.get("/my-history", verifyToken, checkBannedUser, controller.myHistory);
router.get("/admin/all", verifyToken, checkBannedUser, verifyAdmin, controller.adminAll);

export default router;
