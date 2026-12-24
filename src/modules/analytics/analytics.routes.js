import { Router } from "express";
import { verifyToken } from "../../middleware/verifyToken.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import { verifyApprovedSeller } from "../../middleware/verifyApprovedSeller.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import * as controller from "./analytics.controller.js";

const router = Router();

router.use(verifyToken, checkBannedUser);

router.get("/user", controller.userDashboard);
router.get("/seller", verifyApprovedSeller, controller.sellerDashboard);
router.get("/admin", verifyAdmin, controller.adminDashboard);

export default router;
