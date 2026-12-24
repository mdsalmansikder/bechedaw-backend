import { sendSuccess } from "../../utils/response.js";
import * as service from "./aiAssistant.service.js";

export async function chat(req, res, next) {
  try {
    const result = await service.chatWithAssistant(req.body);
    return sendSuccess(res, {
      message: "Assistant response generated",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}
