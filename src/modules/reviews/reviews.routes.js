import { Router } from "express";
import { verifyToken } from "../../middleware/verifyToken.js";
import { checkBannedUser } from "../../middleware/checkBannedUser.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import * as controller from "./reviews.controller.js";

const router = Router();

router.get("/listing/:listingId", controller.byListing);
router.get("/seller/:sellerId", controller.bySeller);

router.use(verifyToken, checkBannedUser);

router.post("/", controller.create);
router.get("/me", controller.myReviews);
router.get("/admin/all", verifyAdmin, controller.adminAll);
router.delete("/:id", verifyAdmin, controller.remove);

export default router;
