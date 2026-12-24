import { Router } from "express";
import { verifyToken } from "../../middleware/verifyToken.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import * as controller from "./wishlist.controller.js";

const router = Router();

router.use(verifyToken, checkBannedUser);

router.get("/", controller.list);
router.post("/:listingId", controller.add);
router.delete("/:listingId", controller.remove);

export default router;
