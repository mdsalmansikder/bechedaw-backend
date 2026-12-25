import crypto from "node:crypto";
import Stripe from "stripe";
import { env } from "../../config/env.js";
import { COLLECTIONS, getCollection } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { buildPaginationMeta } from "../../utils/response.js";
import { parsePagination, toObjectId } from "../../utils/validators.js";
import { createNotification } from "../notifications/notifications.service.js";
import { reserveListingStockOnOrder } from "../orders/orders.service.js";

function isValidStripeSecretKey(key) {
  return (
    typeof key === "string" &&
    /^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}/.test(key) &&
    !key.includes("your_stripe")
  );
}

function isValidStripeWebhookSecret(secret) {
  return (
    typeof secret === "string" &&
    /^whsec_[A-Za-z0-9]{10,}/.test(secret) &&
    !secret.includes("your_stripe")
  );
}

export function getGatewayCapabilities() {
  const stripeConfigured = isValidStripeSecretKey(env.stripeSecretKey);
  const webhookConfigured = isValidStripeWebhookSecret(env.stripeWebhookSecret);
  const stripeMode = stripeConfigured
    ? env.stripeSecretKey.includes("_test_")
      ? "test"
      : "live"
    : null;
  return {
    stripeConfigured,
    webhookConfigured,
    stripeMode,
    codEnabled: true,
  };
}

let stripeInstance = null;

function getStripe() {
  if (!stripeInstance) {
    if (!isValidStripeSecretKey(env.stripeSecretKey)) {
      throw new ApiError(503, "Stripe secret key is not configured on the server");
    }
    stripeInstance = new Stripe(env.stripeSecretKey);
  }
  return stripeInstance;
}

export function setStripeClientForTesting(mockStripe) {
  stripeInstance = mockStripe;
}

export async function initiateCheckout(buyerId, body) {
  const { orderId, successUrl, cancelUrl } = body;
  const orderObjId = toObjectId(orderId, "orderId");
  const buyerObjId = toObjectId(buyerId, "buyerId");

  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const paymentsCol = getCollection(COLLECTIONS.PAYMENTS);

  const order = await ordersCol.findOne({ _id: orderObjId });
  if (!order) {
    throw new ApiError(404, "Order not found");
  }
  if (String(order.buyerId) !== String(buyerObjId)) {
    throw new ApiError(403, "Forbidden: you can only pay for your own orders");
  }
  if (["cancelled", "refunded"].includes(order.status)) {
    throw new ApiError(400, `Cannot initiate payment for a ${order.status} order`);
  }
  if (order.paymentStatus === "paid") {
    throw new ApiError(409, "This order has already been paid");
  }

  const listing = await listingsCol.findOne({ _id: order.listingId });
  const listingTitle = listing?.title || "Bechedaw.com Order";
  const authoritativeAmount = Number(order.amount);
  if (Number.isNaN(authoritativeAmount) || authoritativeAmount <= 0) {
    throw new ApiError(400, "Invalid order amount");
  }

  const transactionId = `TXN-${crypto.randomUUID()}`;
  const defaultOrigin = env.clientUrls[0] || "http://localhost:3000";
  const isAllowedRedirectUrl = (candidate) => {
    if (typeof candidate !== "string") return false;
    try {
      const parsed = new URL(candidate);
      return env.clientUrls.includes(parsed.origin);
    } catch {
      return false;
    }
  };
  const resolvedSuccessUrl = isAllowedRedirectUrl(successUrl)
    ? successUrl
    : `${defaultOrigin}/dashboard/user/orders/${order._id}?payment=success&session_id={CHECKOUT_SESSION_ID}`;
  const resolvedCancelUrl = isAllowedRedirectUrl(cancelUrl)
    ? cancelUrl
    : `${defaultOrigin}/dashboard/user/orders/${order._id}?payment=cancelled`;

  const stripe = getStripe();
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    line_items: [
      {
        price_data: {
          currency: "bdt",
          product_data: {
            name: listingTitle,
          },
          unit_amount: Math.round(authoritativeAmount * 100),
        },
        quantity: 1,
      },
    ],
    metadata: {
      orderId: String(order._id),
      buyerId: String(buyerObjId),
      sellerId: String(order.sellerId),
      transactionId,
    },
    payment_intent_data: {
      metadata: {
        orderId: String(order._id),
        buyerId: String(buyerObjId),
        sellerId: String(order.sellerId),
        transactionId,
      },
    },
    success_url: resolvedSuccessUrl,
    cancel_url: resolvedCancelUrl,
  });

  await paymentsCol.insertOne({
    orderId: order._id,
    buyerId: order.buyerId,
    sellerId: order.sellerId,
    transactionId,
    stripeSessionId: session.id,
    amount: authoritativeAmount,
    currency: "bdt",
    method: "stripe",
    status: "pending",
    gatewayResponse: null,
    createdAt: new Date(),
  });

  return {
    sessionId: session.id,
    checkoutUrl: session.url,
    transactionId,
  };
}

export async function finalizePaidOrder({ orderId, stripeSessionId, transactionId, gatewayResponse }) {
  const orderObjId = toObjectId(orderId, "orderId");
  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const paymentsCol = getCollection(COLLECTIONS.PAYMENTS);

  const existingBefore = await ordersCol.findOne({ _id: orderObjId });
  if (!existingBefore) {
    throw new ApiError(404, "Order not found");
  }
  if (existingBefore.paymentStatus === "paid") {
    return { order: existingBefore, alreadyProcessed: true };
  }
  if (["cancelled", "refunded"].includes(existingBefore.status)) {
    throw new ApiError(409, "Order cannot be marked as paid in its current state");
  }

  const now = new Date();
  const updatedOrder = await ordersCol.findOneAndUpdate(
    {
      _id: orderObjId,
      paymentStatus: { $ne: "paid" },
      status: { $nin: ["cancelled", "refunded"] },
    },
    {
      $set: {
        paymentStatus: "paid",
        status: "confirmed",
        stockReserved: true,
        updatedAt: now,
      },
    },
    { returnDocument: "after" }
  );

  if (!updatedOrder) {
    const existing = await ordersCol.findOne({ _id: orderObjId });
    if (existing?.paymentStatus === "paid") {
      return { order: existing, alreadyProcessed: true };
    }
    throw new ApiError(409, "Order cannot be marked as paid in its current state");
  }

  const paymentUpdate = await paymentsCol.findOneAndUpdate(
    { orderId: orderObjId, stripeSessionId },
    {
      $set: {
        status: "paid",
        currency: "bdt",
        buyerId: updatedOrder.buyerId,
        sellerId: updatedOrder.sellerId,
        gatewayResponse: gatewayResponse || {},
      },
    },
    { returnDocument: "after" }
  );

  if (!paymentUpdate) {
    await paymentsCol.insertOne({
      orderId: orderObjId,
      buyerId: updatedOrder.buyerId,
      sellerId: updatedOrder.sellerId,
      transactionId: transactionId || `TXN-${crypto.randomUUID()}`,
      stripeSessionId,
      amount: updatedOrder.amount,
      currency: "bdt",
      method: "stripe",
      status: "paid",
      gatewayResponse: gatewayResponse || {},
      createdAt: now,
    });
  }

  if (!existingBefore.stockReserved) {
    await reserveListingStockOnOrder(updatedOrder.listingId, updatedOrder.quantity || 1);
  }

  await Promise.all([
    createNotification({
      userId: updatedOrder.buyerId,
      type: "payment_success",
      title: "Payment Successful",
      message: `Your payment of ${updatedOrder.amount} BDT was verified and your order is confirmed.`,
      metadata: { orderId: updatedOrder._id },
    }),
    createNotification({
      userId: updatedOrder.sellerId,
      type: "order_paid",
      title: "Order Paid & Confirmed",
      message: "A buyer completed payment for your listing. Please prepare shipment.",
      metadata: { orderId: updatedOrder._id },
    }),
  ]);

  return { order: updatedOrder, alreadyProcessed: false };
}

export async function handleStripeWebhook(rawBody, signature) {
  if (!Buffer.isBuffer(rawBody)) {
    throw new ApiError(400, "Webhook payload must be a raw JSON buffer");
  }
  if (!signature) {
    throw new ApiError(400, "Missing stripe-signature header");
  }
  if (!env.stripeWebhookSecret) {
    throw new ApiError(500, "STRIPE_WEBHOOK_SECRET is not configured");
  }

  const stripe = getStripe();
  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, env.stripeWebhookSecret);
  } catch (err) {
    throw new ApiError(400, `Webhook signature verification failed: ${err.message}`);
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    if (session.payment_status === "paid" && session.metadata?.orderId) {
      await finalizePaidOrder({
        orderId: session.metadata.orderId,
        stripeSessionId: session.id,
        transactionId: session.metadata.transactionId,
        gatewayResponse: { eventId: event.id, paymentIntent: session.payment_intent },
      });
    }
  } else if (event.type === "checkout.session.expired" || event.type === "payment_intent.payment_failed") {
    const obj = event.data.object;
    const matchClauses = [];
    if (obj.id) matchClauses.push({ stripeSessionId: obj.id });
    if (obj.metadata?.transactionId) matchClauses.push({ transactionId: obj.metadata.transactionId });
    if (obj.metadata?.orderId) {
      try {
        matchClauses.push({ orderId: toObjectId(obj.metadata.orderId, "orderId") });
      } catch {
        // Ignore invalid orderId metadata
      }
    }
    if (matchClauses.length > 0) {
      await getCollection(COLLECTIONS.PAYMENTS).updateMany(
        { $or: matchClauses, status: "pending" },
        {
          $set: {
            status: "failed",
            gatewayResponse: { eventId: event.id, eventType: event.type },
          },
        }
      );
    }
    if (obj.metadata?.buyerId) {
      try {
        await createNotification({
          userId: toObjectId(obj.metadata.buyerId, "buyerId"),
          type: "payment_failed",
          title: event.type === "checkout.session.expired" ? "Checkout Expired" : "Payment Failed",
          message: "Your Stripe payment was not completed. You can retry payment from Order Details.",
          metadata: obj.metadata?.orderId ? { orderId: obj.metadata.orderId } : {},
        });
      } catch {
        // Ignore invalid buyerId metadata
      }
    }
  }

  return { received: true, eventType: event.type };
}

export async function verifyCheckoutSession(buyerId, sessionId) {
  if (!sessionId || typeof sessionId !== "string") {
    throw new ApiError(400, "sessionId is required");
  }
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId);

  if (!session || !session.metadata?.orderId) {
    throw new ApiError(404, "Payment session not found");
  }
  if (String(session.metadata.buyerId) !== String(buyerId)) {
    throw new ApiError(403, "Forbidden: session does not belong to current user");
  }

  const order = await getCollection(COLLECTIONS.ORDERS).findOne({
    _id: toObjectId(session.metadata.orderId, "orderId"),
  });
  if (!order) {
    throw new ApiError(404, "Order not found");
  }

  return {
    order,
    stripePaymentStatus: session.payment_status,
    webhookConfirmed: order.paymentStatus === "paid",
  };
}

export async function getMyPaymentHistory(userId, query) {
  const { page, limit, skip } = parsePagination(query, 20, 50);
  const userObjId = toObjectId(userId, "userId");
  const paymentsCol = getCollection(COLLECTIONS.PAYMENTS);

  const pipeline = [
    {
      $lookup: {
        from: COLLECTIONS.ORDERS,
        localField: "orderId",
        foreignField: "_id",
        as: "order",
      },
    },
    { $unwind: "$order" },
    {
      $match: {
        $or: [{ "order.buyerId": userObjId }, { "order.sellerId": userObjId }],
      },
    },
    { $sort: { createdAt: -1 } },
    {
      $facet: {
        items: [{ $skip: skip }, { $limit: limit }],
        total: [{ $count: "count" }],
      },
    },
  ];

  const [res] = await paymentsCol.aggregate(pipeline).toArray();
  const items = res?.items || [];
  const totalItems = res?.total?.[0]?.count || 0;

  return {
    items,
    meta: buildPaginationMeta(totalItems, page, limit),
  };
}

export async function getAdminPayments(query) {
  const { page, limit, skip } = parsePagination(query, 20, 50);
  const paymentsCol = getCollection(COLLECTIONS.PAYMENTS);
  const match = {};
  if (query.status && ["pending", "paid", "failed", "refunded"].includes(query.status)) {
    match.status = query.status;
  }
  if (query.method && ["stripe", "cod"].includes(query.method)) {
    match.method = query.method;
  }

  const pipeline = [
    { $match: match },
    { $sort: { createdAt: -1 } },
    { $skip: skip },
    { $limit: limit },
    {
      $lookup: {
        from: COLLECTIONS.ORDERS,
        localField: "orderId",
        foreignField: "_id",
        as: "order",
      },
    },
    { $unwind: { path: "$order", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: COLLECTIONS.USERS,
        localField: "order.buyerId",
        foreignField: "_id",
        as: "buyer",
        pipeline: [{ $project: { name: 1, email: 1 } }],
      },
    },
    { $unwind: { path: "$buyer", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: COLLECTIONS.USERS,
        localField: "order.sellerId",
        foreignField: "_id",
        as: "seller",
        pipeline: [{ $project: { name: 1, email: 1, businessName: 1 } }],
      },
    },
    { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
  ];

  const [items, totalItems] = await Promise.all([
    paymentsCol.aggregate(pipeline).toArray(),
    paymentsCol.countDocuments(match),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalItems, page, limit),
  };
}
