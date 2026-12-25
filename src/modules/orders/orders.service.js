import crypto from "node:crypto";
import { COLLECTIONS, getCollection } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { buildPaginationMeta } from "../../utils/response.js";
import { escapeRegex } from "../../utils/sanitize.js";
import { parsePagination, toObjectId } from "../../utils/validators.js";
import { PUBLIC_LISTING_STATUSES } from "../listings/listings.service.js";
import { createNotification } from "../notifications/notifications.service.js";

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "processing",
  "ready_for_shipment",
  "shipped",
  "out_for_delivery",
  "delivered",
  "cancelled",
  "refunded",
];

export const PAYMENT_METHODS = ["stripe", "cod"];

const SELLER_TRANSITIONS = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["processing", "ready_for_shipment", "shipped"],
  processing: ["ready_for_shipment", "shipped"],
  ready_for_shipment: ["shipped"],
  shipped: ["out_for_delivery", "delivered"],
  out_for_delivery: ["delivered"],
};

const SHIPMENT_STAGES = new Set(["processing", "ready_for_shipment", "shipped"]);

const STATUS_NOTIFICATIONS = {
  confirmed: { title: "Order Confirmed", message: "The seller has accepted and confirmed your order." },
  processing: { title: "Order Processing", message: "The seller is preparing your order for dispatch." },
  ready_for_shipment: { title: "Ready for Shipment", message: "Your order is packed and ready for shipment." },
  shipped: { title: "Order Shipped", message: "Your order has been shipped by the seller." },
  out_for_delivery: { title: "Out for Delivery", message: "Your order is out for delivery to your address." },
  delivered: { title: "Order Delivered", message: "Your order has been marked as delivered." },
  cancelled: { title: "Order Rejected", message: "The seller was unable to fulfill your order and cancelled it." },
};

function normalizeShippingAddress(shippingAddress) {
  const isValidStringAddress = typeof shippingAddress === "string" && shippingAddress.trim().length >= 5;
  const isValidObjectAddress =
    shippingAddress &&
    typeof shippingAddress === "object" &&
    !Array.isArray(shippingAddress) &&
    Object.values(shippingAddress).some((v) => typeof v === "string" && v.trim().length >= 2);

  if (!isValidStringAddress && !isValidObjectAddress) {
    throw new ApiError(400, "shippingAddress is required and must be a valid address");
  }
  return typeof shippingAddress === "string" ? shippingAddress.trim() : shippingAddress;
}

function normalizePaymentMethod(paymentMethod) {
  const method = typeof paymentMethod === "string" ? paymentMethod.trim().toLowerCase() : "stripe";
  if (!PAYMENT_METHODS.includes(method)) {
    throw new ApiError(400, `paymentMethod must be one of: ${PAYMENT_METHODS.join(", ")}`);
  }
  return method;
}

function getEffectiveListingPrice(listing) {
  const basePrice = Number(listing.price);
  const discount = Number(listing.discountPrice);
  if (Number.isFinite(discount) && discount > 0 && discount < basePrice) {
    return discount;
  }
  return basePrice;
}

async function prepareValidatedOrderDoc(buyerObjId, { listingId, quantity = 1, shippingAddress, customerPhone = "", paymentMethod = "stripe" }) {
  const listingObjId = toObjectId(listingId, "listingId");
  const normalizedAddress = normalizeShippingAddress(shippingAddress);
  const normalizedMethod = normalizePaymentMethod(paymentMethod);
  const qty = quantity === undefined || quantity === null ? 1 : Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
    throw new ApiError(400, "quantity must be an integer between 1 and 100");
  }

  const phoneStr = typeof customerPhone === "string" ? customerPhone.trim().slice(0, 30) : "";
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const ordersCol = getCollection(COLLECTIONS.ORDERS);

  const listing = await listingsCol.findOne({ _id: listingObjId });
  if (!listing) {
    throw new ApiError(404, "Listing not found");
  }
  if (!PUBLIC_LISTING_STATUSES.includes(listing.status)) {
    throw new ApiError(400, `Listing is not available for purchase (status: ${listing.status})`);
  }
  const availableStock = Number.isFinite(Number(listing.quantity)) ? Number(listing.quantity) : 1;
  if (availableStock <= 0) {
    throw new ApiError(400, "Listing is out of stock");
  }
  if (qty > availableStock) {
    throw new ApiError(400, `Only ${availableStock} unit(s) available in stock for "${listing.title}"`);
  }

  const seller = await getCollection(COLLECTIONS.USERS).findOne({ _id: listing.sellerId });
  if (!seller || seller.role !== "seller" || seller.sellerStatus !== "approved" || seller.isBanned) {
    throw new ApiError(400, "Listing seller is currently unavailable");
  }
  if (String(listing.sellerId) === String(buyerObjId)) {
    throw new ApiError(403, "You cannot purchase your own listing");
  }

  const conflictConditions = [
    {
      buyerId: buyerObjId,
      status: { $in: ["pending", "confirmed", "processing", "ready_for_shipment", "shipped", "out_for_delivery"] },
    },
  ];
  if (availableStock <= 1) {
    conflictConditions.push({
      paymentStatus: "paid",
      status: { $in: ["confirmed", "processing", "ready_for_shipment", "shipped", "out_for_delivery", "delivered"] },
    });
  }

  const conflictingOrder = await ordersCol.findOne({
    listingId: listingObjId,
    $or: conflictConditions,
  });

  if (conflictingOrder) {
    throw new ApiError(409, "An active or completed order already exists for this listing");
  }

  const unitPrice = getEffectiveListingPrice(listing);
  const subtotal = unitPrice * qty;
  const deliveryCharge = 0;
  const now = new Date();
  const orderNumber = `ORD-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  return {
    listing,
    orderDoc: {
      orderNumber,
      buyerId: buyerObjId,
      sellerId: listing.sellerId,
      listingId: listing._id,
      productTitle: listing.title,
      unitPrice,
      quantity: qty,
      subtotal,
      deliveryCharge,
      amount: subtotal + deliveryCharge,
      paymentMethod: normalizedMethod,
      customerPhone: phoneStr,
      status: "pending",
      paymentStatus: "unpaid",
      shippingAddress: normalizedAddress,
      createdAt: now,
      updatedAt: now,
    },
  };
}

export async function createOrder(buyerId, body) {
  const buyerObjId = toObjectId(buyerId, "buyerId");
  const { listing, orderDoc } = await prepareValidatedOrderDoc(buyerObjId, body);
  const ordersCol = getCollection(COLLECTIONS.ORDERS);

  const result = await ordersCol.insertOne(orderDoc);

  await createNotification({
    userId: listing.sellerId,
    type: "order_received",
    title: "New Order Received",
    message: `You received a new ${orderDoc.paymentMethod === "cod" ? "Cash on Delivery " : ""}order (${orderDoc.orderNumber}) for "${listing.title}" (Qty: ${orderDoc.quantity}).`,
    metadata: { orderId: result.insertedId, listingId: listing._id },
  });

  return { ...orderDoc, _id: result.insertedId };
}

export async function createCartOrders(buyerId, body) {
  const buyerObjId = toObjectId(buyerId, "buyerId");
  const { items, shippingAddress, customerPhone = "", paymentMethod = "cod" } = body;

  if (!Array.isArray(items) || items.length === 0 || items.length > 20) {
    throw new ApiError(400, "Cart items must be a non-empty array (max 20 items)");
  }

  // Merge duplicate listing entries in cart cleanly
  const merged = new Map();
  for (const rawItem of items) {
    const key = String(toObjectId(rawItem?.listingId, "listingId"));
    const qty = rawItem?.quantity === undefined ? 1 : Number(rawItem.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
      throw new ApiError(400, "Each cart item quantity must be an integer between 1 and 100");
    }
    merged.set(key, (merged.get(key) || 0) + qty);
  }

  const prepared = [];
  for (const [listingId, quantity] of merged.entries()) {
    prepared.push(
      await prepareValidatedOrderDoc(buyerObjId, {
        listingId,
        quantity,
        shippingAddress,
        customerPhone,
        paymentMethod,
      })
    );
  }

  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const createdOrders = [];
  for (const { listing, orderDoc } of prepared) {
    const result = await ordersCol.insertOne(orderDoc);
    const saved = { ...orderDoc, _id: result.insertedId };
    createdOrders.push(saved);

    await createNotification({
      userId: listing.sellerId,
      type: "order_received",
      title: "New Order Received",
      message: `You received a new ${orderDoc.paymentMethod === "cod" ? "Cash on Delivery " : ""}order (${orderDoc.orderNumber}) for "${listing.title}" (Qty: ${orderDoc.quantity}).`,
      metadata: { orderId: result.insertedId, listingId: listing._id },
    });
  }

  const totalAmount = createdOrders.reduce((sum, ord) => sum + Number(ord.amount || 0), 0);
  return {
    orders: createdOrders,
    totalAmount,
  };
}

async function aggregateOrders(match, query) {
  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const { page, limit, skip } = parsePagination(query, 20, 50);

  if (query.status && ORDER_STATUSES.includes(query.status)) {
    match.status = query.status;
  }
  if (query.paymentStatus && ["unpaid", "paid", "failed", "refunded"].includes(query.paymentStatus)) {
    match.paymentStatus = query.paymentStatus;
  }
  if (query.paymentMethod && PAYMENT_METHODS.includes(query.paymentMethod)) {
    match.paymentMethod = query.paymentMethod;
  }

  const pipeline = [
    { $match: match },
    { $sort: { createdAt: -1 } },
    { $skip: skip },
    { $limit: limit },
    {
      $lookup: {
        from: COLLECTIONS.LISTINGS,
        localField: "listingId",
        foreignField: "_id",
        as: "listing",
        pipeline: [{ $project: { title: 1, images: 1, price: 1, condition: 1, status: 1 } }],
      },
    },
    { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: COLLECTIONS.USERS,
        localField: "buyerId",
        foreignField: "_id",
        as: "buyer",
        pipeline: [{ $project: { name: 1, email: 1, profileImage: 1 } }],
      },
    },
    { $unwind: { path: "$buyer", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: COLLECTIONS.USERS,
        localField: "sellerId",
        foreignField: "_id",
        as: "seller",
        pipeline: [{ $project: { name: 1, email: 1, businessName: 1, profileImage: 1 } }],
      },
    },
    { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
  ];

  const [items, totalItems] = await Promise.all([
    ordersCol.aggregate(pipeline).toArray(),
    ordersCol.countDocuments(match),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalItems, page, limit),
  };
}

export async function getBuyerOrders(buyerId, query) {
  return aggregateOrders({ buyerId: toObjectId(buyerId, "buyerId") }, query);
}

export async function getSellerOrders(sellerId, query) {
  return aggregateOrders({ sellerId: toObjectId(sellerId, "sellerId") }, query);
}

export async function getAdminOrders(query) {
  const match = {};
  if (query.from || query.to) {
    match.createdAt = {};
    if (query.from) {
      const fromDate = new Date(query.from);
      if (Number.isNaN(fromDate.getTime())) throw new ApiError(400, "Invalid 'from' date");
      match.createdAt.$gte = fromDate;
    }
    if (query.to) {
      const toDate = new Date(query.to);
      if (Number.isNaN(toDate.getTime())) throw new ApiError(400, "Invalid 'to' date");
      match.createdAt.$lte = toDate;
    }
  }
  if (query.search && typeof query.search === "string" && query.search.trim()) {
    const trimmed = query.search.trim();
    if (/^[a-f\d]{24}$/i.test(trimmed)) {
      const objId = toObjectId(trimmed, "search");
      match.$or = [{ _id: objId }, { buyerId: objId }, { sellerId: objId }];
    } else {
      const regex = new RegExp(escapeRegex(trimmed), "i");
      const matchedUsers = await getCollection(COLLECTIONS.USERS)
        .find({ $or: [{ name: regex }, { email: regex }] }, { projection: { _id: 1 } })
        .limit(50)
        .toArray();
      const userIds = matchedUsers.map((u) => u._id);
      match.$or = [{ buyerId: { $in: userIds } }, { sellerId: { $in: userIds } }];
    }
  }
  return aggregateOrders(match, query);
}

export async function getOrderDetails(orderId, currentUser) {
  const _id = toObjectId(orderId, "orderId");
  const { items } = await aggregateOrders({ _id }, { page: 1, limit: 1 });
  const order = items[0];
  if (!order) {
    throw new ApiError(404, "Order not found");
  }

  const isBuyer = String(order.buyerId) === String(currentUser._id);
  const isSeller = String(order.sellerId) === String(currentUser._id);
  const isAdmin = currentUser.role === "admin";

  if (!isBuyer && !isSeller && !isAdmin) {
    throw new ApiError(403, "Forbidden: you do not have access to this order");
  }

  return order;
}

export async function reserveListingStockOnOrder(listingId, orderQuantity = 1) {
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const listing = await listingsCol.findOne({ _id: listingId });
  if (!listing) return;

  const currentQty = Number.isFinite(Number(listing.quantity)) ? Number(listing.quantity) : 1;
  const orderQty = Math.max(1, Number(orderQuantity) || 1);
  const nextQty = Math.max(0, currentQty - orderQty);
  const updates = {
    quantity: nextQty,
    updatedAt: new Date(),
  };
  if (nextQty === 0) {
    updates.status = "sold";
  }
  await listingsCol.updateOne({ _id: listing._id }, { $set: updates });
}

export async function updateSellerOrderStatus(sellerId, orderId, nextStatus, rejectionReason = "") {
  const _id = toObjectId(orderId, "orderId");
  const sellerObjId = toObjectId(sellerId, "sellerId");
  const ordersCol = getCollection(COLLECTIONS.ORDERS);

  if (!ORDER_STATUSES.includes(nextStatus)) {
    throw new ApiError(400, `Invalid target status '${nextStatus}'`);
  }

  const existing = await ordersCol.findOne({ _id });
  if (!existing) throw new ApiError(404, "Order not found");
  if (String(existing.sellerId) !== String(sellerObjId)) {
    throw new ApiError(403, "Forbidden: only the order seller can update this order");
  }

  const allowedNext = SELLER_TRANSITIONS[existing.status] || [];
  if (!allowedNext.includes(nextStatus)) {
    throw new ApiError(
      400,
      `Cannot move order from '${existing.status}' to '${nextStatus}'`
    );
  }

  if (nextStatus === "cancelled" && existing.paymentStatus === "paid") {
    throw new ApiError(400, "Paid orders cannot be rejected by seller; admin refund is required");
  }

  if (SHIPMENT_STAGES.has(nextStatus) && existing.paymentStatus !== "paid" && existing.paymentMethod !== "cod") {
    throw new ApiError(400, "Only paid or Cash on Delivery orders can move to shipment stages");
  }

  const now = new Date();
  const updateSet = {
    status: nextStatus,
    updatedAt: now,
  };
  if (nextStatus === "cancelled" && rejectionReason) {
    updateSet.rejectionReason = String(rejectionReason).trim().slice(0, 300);
  }

  const updated = await ordersCol.findOneAndUpdate(
    { _id, sellerId: sellerObjId, status: existing.status },
    { $set: updateSet },
    { returnDocument: "after" }
  );

  if (!updated) {
    throw new ApiError(409, "Order status changed concurrently; please refresh and try again");
  }

  if (nextStatus === "confirmed" && existing.paymentMethod === "cod" && !existing.stockReserved) {
    await reserveListingStockOnOrder(existing.listingId, existing.quantity || 1);
    await ordersCol.updateOne({ _id }, { $set: { stockReserved: true } });
    updated.stockReserved = true;
  }

  const notif = STATUS_NOTIFICATIONS[nextStatus];
  if (notif) {
    await createNotification({
      userId: existing.buyerId,
      type: "order_status",
      title: notif.title,
      message: updateSet.rejectionReason
        ? `${notif.message} Reason: ${updateSet.rejectionReason}`
        : notif.message,
      metadata: { orderId: _id, status: nextStatus },
    });
  }

  return updated;
}

export async function confirmOrder(sellerId, orderId) {
  return updateSellerOrderStatus(sellerId, orderId, "confirmed");
}

export async function markOrderShipped(sellerId, orderId) {
  return updateSellerOrderStatus(sellerId, orderId, "shipped");
}

export async function markOrderDelivered(currentUser, orderId) {
  const _id = toObjectId(orderId, "orderId");
  const ordersCol = getCollection(COLLECTIONS.ORDERS);

  const existing = await ordersCol.findOne({ _id });
  if (!existing) throw new ApiError(404, "Order not found");

  const isBuyer = String(existing.buyerId) === String(currentUser._id);
  const isSeller = String(existing.sellerId) === String(currentUser._id);
  if (!isBuyer && !isSeller) {
    throw new ApiError(403, "Forbidden: you cannot update this order");
  }
  if (!["shipped", "out_for_delivery"].includes(existing.status)) {
    throw new ApiError(400, "Only shipped or out-for-delivery orders can be marked as delivered");
  }

  const updated = await ordersCol.findOneAndUpdate(
    { _id, status: { $in: ["shipped", "out_for_delivery"] } },
    { $set: { status: "delivered", updatedAt: new Date() } },
    { returnDocument: "after" }
  );

  await createNotification({
    userId: isBuyer ? existing.sellerId : existing.buyerId,
    type: "order_status",
    title: "Order Delivered",
    message: "Order has been marked as delivered.",
    metadata: { orderId: _id, status: "delivered" },
  });

  return updated;
}

export async function collectCodPayment(actorUser, orderId) {
  const _id = toObjectId(orderId, "orderId");
  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const paymentsCol = getCollection(COLLECTIONS.PAYMENTS);

  const existing = await ordersCol.findOne({ _id });
  if (!existing) throw new ApiError(404, "Order not found");

  const isSeller = String(existing.sellerId) === String(actorUser._id);
  const isAdmin = actorUser.role === "admin";
  if (!isSeller && !isAdmin) {
    throw new ApiError(403, "Forbidden: only the order seller or admin can record COD collection");
  }
  if (existing.paymentMethod !== "cod") {
    throw new ApiError(400, "COD collection can only be recorded for Cash on Delivery orders");
  }
  if (existing.paymentStatus === "paid") {
    throw new ApiError(409, "COD payment has already been recorded for this order");
  }
  if (!["shipped", "out_for_delivery", "delivered"].includes(existing.status)) {
    throw new ApiError(400, "COD payment can only be collected after the order has shipped");
  }

  const now = new Date();
  const updated = await ordersCol.findOneAndUpdate(
    { _id, paymentMethod: "cod", paymentStatus: { $ne: "paid" } },
    {
      $set: {
        paymentStatus: "paid",
        status: "delivered",
        codCollectedAt: now,
        codCollectedBy: toObjectId(actorUser._id, "actorUserId"),
        updatedAt: now,
      },
    },
    { returnDocument: "after" }
  );

  if (!existing.stockReserved) {
    await reserveListingStockOnOrder(existing.listingId, existing.quantity || 1);
    await ordersCol.updateOne({ _id }, { $set: { stockReserved: true } });
  }

  await paymentsCol.insertOne({
    orderId: existing._id,
    transactionId: `COD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
    stripeSessionId: null,
    amount: Number(existing.amount),
    method: "cod",
    status: "paid",
    gatewayResponse: { collectedBy: String(actorUser._id), role: actorUser.role },
    createdAt: now,
  });

  await Promise.all([
    createNotification({
      userId: existing.buyerId,
      type: "payment_success",
      title: "COD Payment Collected",
      message: `Cash on Delivery payment of ${existing.amount} BDT has been recorded and your order is delivered.`,
      metadata: { orderId: existing._id },
    }),
    createNotification({
      userId: existing.sellerId,
      type: "order_paid",
      title: "COD Payment Recorded",
      message: `COD payment of ${existing.amount} BDT was recorded for order ${existing.orderNumber || `#${String(existing._id).slice(-6)}`}.`,
      metadata: { orderId: existing._id },
    }),
  ]);

  return updated;
}

export async function cancelOrder(currentUser, orderId) {
  const _id = toObjectId(orderId, "orderId");
  const ordersCol = getCollection(COLLECTIONS.ORDERS);

  const existing = await ordersCol.findOne({ _id });
  if (!existing) throw new ApiError(404, "Order not found");

  const isBuyer = String(existing.buyerId) === String(currentUser._id);
  const isSeller = String(existing.sellerId) === String(currentUser._id);
  const isAdmin = currentUser.role === "admin";
  if (!isBuyer && !isSeller && !isAdmin) {
    throw new ApiError(403, "Forbidden: you cannot cancel this order");
  }

  if (existing.status !== "pending" || existing.paymentStatus === "paid") {
    throw new ApiError(400, "Only pending, unpaid orders can be cancelled");
  }

  const updated = await ordersCol.findOneAndUpdate(
    { _id, status: "pending", paymentStatus: { $ne: "paid" } },
    { $set: { status: "cancelled", updatedAt: new Date() } },
    { returnDocument: "after" }
  );

  return updated;
}

export async function refundOrder(orderId) {
  const _id = toObjectId(orderId, "orderId");
  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const paymentsCol = getCollection(COLLECTIONS.PAYMENTS);

  const existing = await ordersCol.findOne({ _id });
  if (!existing) throw new ApiError(404, "Order not found");
  if (existing.paymentStatus !== "paid") {
    throw new ApiError(400, "Only paid orders can be refunded");
  }

  const now = new Date();
  const updated = await ordersCol.findOneAndUpdate(
    { _id, paymentStatus: "paid" },
    { $set: { status: "refunded", paymentStatus: "refunded", updatedAt: now } },
    { returnDocument: "after" }
  );

  await paymentsCol.updateMany(
    { orderId: _id, status: "paid" },
    { $set: { status: "refunded" } }
  );

  await createNotification({
    userId: existing.buyerId,
    type: "order_refund",
    title: "Order Refunded",
    message: "Your order has been refunded by an administrator.",
    metadata: { orderId: _id, status: "refunded" },
  });

  return updated;
}
