import { Router } from "express";
import { verifyToken } from "../../middleware/verifyToken.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import * as controller from "./notifications.controller.js";

const router = Router();

router.use(verifyToken, checkBannedUser);

router.get("/", controller.getMyNotifications);
router.patch("/read-all", controller.markAllAsRead);
router.patch("/:id/read", controller.markAsRead);

export default router;
