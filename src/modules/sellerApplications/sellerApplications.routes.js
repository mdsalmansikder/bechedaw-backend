import { Router } from "express";
import { verifyToken } from "../../middleware/verifyToken.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import * as controller from "./sellerApplications.controller.js";

const router = Router();

router.use(verifyToken, checkBannedUser);

router.post("/", controller.apply);
router.get("/me", controller.getMyApplications);

router.get("/", verifyAdmin, controller.listAll);
router.patch("/:id/review", verifyAdmin, controller.review);

export default router;
