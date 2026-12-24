import { Router } from "express";
import { verifyToken } from "../../middleware/verifyToken.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import * as controller from "./users.controller.js";

const router = Router();

router.use(verifyToken);

// Self routes (banned users can read profile, cannot mutate)
router.get("/me", controller.getMe);
router.patch("/me", checkBannedUser, controller.updateMe);

// Admin routes
router.get("/", checkBannedUser, verifyAdmin, controller.listUsers);
router.get("/:id", checkBannedUser, verifyAdmin, controller.getUserById);
router.patch("/:id/ban", checkBannedUser, verifyAdmin, controller.banUser);
router.patch("/:id/promote", checkBannedUser, verifyAdmin, controller.promoteUser);

export default router;
