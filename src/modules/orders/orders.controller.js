import { sendSuccess } from "../../utils/response.js";
import * as service from "./orders.service.js";

export async function create(req, res, next) {
  try {
    const order = await service.createOrder(req.user._id, req.body);
    return sendSuccess(res, {
      statusCode: 201,
      message: "Order created successfully",
      data: order,
    });
  } catch (err) {
    next(err);
  }
}

export async function createCart(req, res, next) {
  try {
    const result = await service.createCartOrders(req.user._id, req.body);
    return sendSuccess(res, {
      statusCode: 201,
      message: "Cart orders created successfully",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function myOrders(req, res, next) {
  try {
    const { items, meta } = await service.getBuyerOrders(req.user._id, req.query);
    return sendSuccess(res, {
      message: "Buyer orders fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function sellerSales(req, res, next) {
  try {
    const { items, meta } = await service.getSellerOrders(req.user._id, req.query);
    return sendSuccess(res, {
      message: "Seller sales fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function adminAll(req, res, next) {
  try {
    const { items, meta } = await service.getAdminOrders(req.query);
    return sendSuccess(res, {
      message: "All platform orders fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function getById(req, res, next) {
  try {
    const order = await service.getOrderDetails(req.params.id, req.user);
    return sendSuccess(res, {
      message: "Order details fetched successfully",
      data: order,
    });
  } catch (err) {
    next(err);
  }
}

export async function confirm(req, res, next) {
  try {
    const order = await service.confirmOrder(req.user._id, req.params.id);
    return sendSuccess(res, {
      message: "Order confirmed by seller",
      data: order,
    });
  } catch (err) {
    next(err);
  }
}

export async function updateStatus(req, res, next) {
  try {
    const order = await service.updateSellerOrderStatus(
      req.user._id,
      req.params.id,
      req.body?.status,
      req.body?.rejectionReason || ""
    );
    return sendSuccess(res, {
      message: `Order status updated to ${order.status}`,
      data: order,
    });
  } catch (err) {
    next(err);
  }
}

export async function collectCod(req, res, next) {
  try {
    const order = await service.collectCodPayment(req.user, req.params.id);
    return sendSuccess(res, {
      message: "Cash on Delivery payment recorded",
      data: order,
    });
  } catch (err) {
    next(err);
  }
}

export async function ship(req, res, next) {
  try {
    const order = await service.markOrderShipped(req.user._id, req.params.id);
    return sendSuccess(res, {
      message: "Order marked as shipped",
      data: order,
    });
  } catch (err) {
    next(err);
  }
}

export async function deliver(req, res, next) {
  try {
    const order = await service.markOrderDelivered(req.user, req.params.id);
    return sendSuccess(res, {
      message: "Order marked as delivered",
      data: order,
    });
  } catch (err) {
    next(err);
  }
}

export async function cancel(req, res, next) {
  try {
    const order = await service.cancelOrder(req.user, req.params.id);
    return sendSuccess(res, {
      message: "Order cancelled successfully",
      data: order,
    });
  } catch (err) {
    next(err);
  }
}

export async function refund(req, res, next) {
  try {
    const order = await service.refundOrder(req.params.id);
    return sendSuccess(res, {
      message: "Order refunded successfully",
      data: order,
    });
  } catch (err) {
    next(err);
  }
}
