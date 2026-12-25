import { sendSuccess } from "../../utils/response.js";
import * as service from "./payments.service.js";

export async function checkout(req, res, next) {
  try {
    const result = await service.initiateCheckout(req.user._id, req.body);
    return sendSuccess(res, {
      statusCode: 201,
      message: "Checkout session created",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function webhook(req, res, next) {
  try {
    const signature = req.headers["stripe-signature"];
    const result = await service.handleStripeWebhook(req.body, signature);
    return sendSuccess(res, {
      message: "Webhook processed",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function verifySession(req, res, next) {
  try {
    const result = await service.verifyCheckoutSession(req.user._id, req.params.sessionId);
    return sendSuccess(res, {
      message: "Payment verified successfully",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function myHistory(req, res, next) {
  try {
    const { items, meta } = await service.getMyPaymentHistory(req.user._id, req.query);
    return sendSuccess(res, {
      message: "Payment history fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function gatewayStatus(_req, res) {
  return sendSuccess(res, {
    message: "Payment gateway capabilities",
    data: service.getGatewayCapabilities(),
  });
}

export async function adminAll(req, res, next) {
  try {
    const { items, meta } = await service.getAdminPayments(req.query);
    return sendSuccess(res, {
      message: "All payments fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}
