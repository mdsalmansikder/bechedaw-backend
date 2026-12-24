import { COLLECTIONS, getCollection } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { buildPaginationMeta } from "../../utils/response.js";
import { escapeRegex } from "../../utils/sanitize.js";
import { parsePagination, toObjectId } from "../../utils/validators.js";
import { PUBLIC_LISTING_STATUSES } from "../listings/listings.service.js";
import { createNotification } from "../notifications/notifications.service.js";

export async function createOrder(buyerId, body) {
  const { listingId, shippingAddress } = body;
  const listingObjId = toObjectId(listingId, "listingId");
  const buyerObjId = toObjectId(buyerId, "buyerId");

  const isValidStringAddress = typeof shippingAddress === "string" && shippingAddress.trim().length >= 5;
  const isValidObjectAddress =
    shippingAddress &&
    typeof shippingAddress === "object" &&
    !Array.isArray(shippingAddress) &&
    Object.values(shippingAddress).some((v) => typeof v === "string" && v.trim().length >= 2);

  if (!isValidStringAddress && !isValidObjectAddress) {
    throw new ApiError(400, "shippingAddress is required and must be a valid address");
  }

  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const ordersCol = getCollection(COLLECTIONS.ORDERS);

  const listing = await listingsCol.findOne({ _id: listingObjId });
  if (!listing) {
    throw new ApiError(404, "Listing not found");
  }
  if (!PUBLIC_LISTING_STATUSES.includes(listing.status)) {
    throw new ApiError(400, `Listing is not available for purchase (status: ${listing.status})`);
  }
  if (String(listing.sellerId) === String(buyerObjId)) {
    throw new ApiError(403, "You cannot purchase your own listing");
  }

  // Prevent duplicate pending/confirmed orders for this listing by this buyer or already paid orders
  const conflictingOrder = await ordersCol.findOne({
    listingId: listingObjId,
    $or: [
      { buyerId: buyerObjId, status: { $in: ["pending", "confirmed", "shipped"] } },
      { paymentStatus: "paid", status: { $in: ["confirmed", "shipped", "delivered"] } },
    ],
  });

  if (conflictingOrder) {
    throw new ApiError(409, "An active or completed order already exists for this listing");
  }

  const now = new Date();
  const orderDoc = {
    buyerId: buyerObjId,
    sellerId: listing.sellerId,
    listingId: listing._id,
    amount: Number(listing.price), // Authoritative DB price
    status: "pending",
    paymentStatus: "unpaid",
    shippingAddress: typeof shippingAddress === "string" ? shippingAddress.trim() : shippingAddress,
    createdAt: now,
    updatedAt: now,
  };

  const result = await ordersCol.insertOne(orderDoc);

  await createNotification({
    userId: listing.sellerId,
    type: "order_received",
    title: "New Order Received",
    message: `You received a new order for "${listing.title}".`,
    metadata: { orderId: result.insertedId, listingId: listing._id },
  });

  return { ...orderDoc, _id: result.insertedId };
}

async function aggregateOrders(match, query) {
  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const { page, limit, skip } = parsePagination(query, 20, 50);

  if (query.status && ["pending", "confirmed", "shipped", "delivered", "cancelled", "refunded"].includes(query.status)) {
    match.status = query.status;
  }
  if (query.paymentStatus && ["unpaid", "paid", "failed", "refunded"].includes(query.paymentStatus)) {
    match.paymentStatus = query.paymentStatus;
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

export async function markOrderShipped(sellerId, orderId) {
  const _id = toObjectId(orderId, "orderId");
  const sellerObjId = toObjectId(sellerId, "sellerId");
  const ordersCol = getCollection(COLLECTIONS.ORDERS);

  const existing = await ordersCol.findOne({ _id });
  if (!existing) throw new ApiError(404, "Order not found");
  if (String(existing.sellerId) !== String(sellerObjId)) {
    throw new ApiError(403, "Forbidden: only the order seller can mark it shipped");
  }
  if (existing.paymentStatus !== "paid" || existing.status !== "confirmed") {
    throw new ApiError(400, "Only paid and confirmed orders can be marked as shipped");
  }

  const updated = await ordersCol.findOneAndUpdate(
    { _id, sellerId: sellerObjId, status: "confirmed", paymentStatus: "paid" },
    { $set: { status: "shipped", updatedAt: new Date() } },
    { returnDocument: "after" }
  );

  await createNotification({
    userId: existing.buyerId,
    type: "order_status",
    title: "Order Shipped",
    message: "Your order has been shipped by the seller.",
    metadata: { orderId: _id, status: "shipped" },
  });

  return updated;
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
  if (existing.status !== "shipped") {
    throw new ApiError(400, "Only shipped orders can be marked as delivered");
  }

  const updated = await ordersCol.findOneAndUpdate(
    { _id, status: "shipped" },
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
