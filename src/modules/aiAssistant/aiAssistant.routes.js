import { Router } from "express";
import { createRateLimiter } from "../../middleware/rateLimiter.js";
import * as controller from "./aiAssistant.controller.js";

const router = Router();
const aiLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  message: "Too many AI requests. Please wait a minute before trying again.",
});

router.post("/chat", aiLimiter, controller.chat);

export default router;
