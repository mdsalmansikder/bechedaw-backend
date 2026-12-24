import { Router } from "express";
import { optionalVerifyToken, verifyToken } from "../../middleware/verifyToken.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import * as controller from "./categories.controller.js";

const router = Router();

router.get("/", optionalVerifyToken, controller.list);
router.get("/:id", controller.getById);

router.post("/", verifyToken, checkBannedUser, verifyAdmin, controller.create);
router.patch("/:id", verifyToken, checkBannedUser, verifyAdmin, controller.update);
router.delete("/:id", verifyToken, checkBannedUser, verifyAdmin, controller.remove);

export default router;
