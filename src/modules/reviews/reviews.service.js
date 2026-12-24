import { COLLECTIONS, getCollection } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { buildPaginationMeta } from "../../utils/response.js";
import { parsePagination, toObjectId } from "../../utils/validators.js";

export async function createReview(reviewerId, body) {
  const { orderId, rating, comment } = body;
  const orderObjId = toObjectId(orderId, "orderId");
  const reviewerObjId = toObjectId(reviewerId, "reviewerId");

  const numericRating = Number(rating);
  if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
    throw new ApiError(400, "rating must be an integer between 1 and 5");
  }
  if (!comment || typeof comment !== "string" || comment.trim().length < 3) {
    throw new ApiError(400, "comment is required and must be at least 3 characters");
  }

  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const reviewsCol = getCollection(COLLECTIONS.REVIEWS);

  const order = await ordersCol.findOne({ _id: orderObjId });
  if (!order) {
    throw new ApiError(404, "Order not found");
  }
  if (String(order.buyerId) !== String(reviewerObjId)) {
    throw new ApiError(403, "Forbidden: only the buyer of this order can leave a review");
  }
  if (order.status !== "delivered") {
    throw new ApiError(400, "Only delivered orders can be reviewed");
  }

  const existing = await reviewsCol.findOne({ orderId: orderObjId });
  if (existing) {
    throw new ApiError(409, "A review has already been submitted for this order");
  }

  const doc = {
    orderId: orderObjId,
    reviewerId: reviewerObjId,
    sellerId: order.sellerId,
    listingId: order.listingId,
    rating: numericRating,
    comment: comment.trim(),
    createdAt: new Date(),
  };

  try {
    const result = await reviewsCol.insertOne(doc);
    return { ...doc, _id: result.insertedId };
  } catch (err) {
    if (err?.code === 11000) {
      throw new ApiError(409, "A review has already been submitted for this order");
    }
    throw err;
  }
}

async function queryReviews(match, query) {
  const reviewsCol = getCollection(COLLECTIONS.REVIEWS);
  const { page, limit, skip } = parsePagination(query, 20, 50);

  const pipeline = [
    { $match: match },
    { $sort: { createdAt: -1 } },
    { $skip: skip },
    { $limit: limit },
    {
      $lookup: {
        from: COLLECTIONS.USERS,
        localField: "reviewerId",
        foreignField: "_id",
        as: "reviewer",
        pipeline: [{ $project: { name: 1, profileImage: 1 } }],
      },
    },
    { $unwind: { path: "$reviewer", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: COLLECTIONS.LISTINGS,
        localField: "listingId",
        foreignField: "_id",
        as: "listing",
        pipeline: [{ $project: { title: 1, images: 1 } }],
      },
    },
    { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
  ];

  const [items, totalItems] = await Promise.all([
    reviewsCol.aggregate(pipeline).toArray(),
    reviewsCol.countDocuments(match),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalItems, page, limit),
  };
}

export async function getListingReviews(listingId, query) {
  return queryReviews({ listingId: toObjectId(listingId, "listingId") }, query);
}

export async function getSellerReviews(sellerId, query) {
  const sellerObjId = toObjectId(sellerId, "sellerId");
  const reviewsCol = getCollection(COLLECTIONS.REVIEWS);

  const [listResult, summaryArr] = await Promise.all([
    queryReviews({ sellerId: sellerObjId }, query),
    reviewsCol
      .aggregate([
        { $match: { sellerId: sellerObjId } },
        {
          $group: {
            _id: "$sellerId",
            averageRating: { $avg: "$rating" },
            totalReviews: { $sum: 1 },
          },
        },
      ])
      .toArray(),
  ]);

  const summary = summaryArr[0]
    ? {
        averageRating: Number(summaryArr[0].averageRating.toFixed(2)),
        totalReviews: summaryArr[0].totalReviews,
      }
    : { averageRating: 0, totalReviews: 0 };

  return { ...listResult, summary };
}

export async function getMyReviews(userId, query) {
  return queryReviews({ reviewerId: toObjectId(userId, "userId") }, query);
}

export async function getAdminReviews(query) {
  return queryReviews({}, query);
}

export async function deleteReview(reviewId) {
  const _id = toObjectId(reviewId, "reviewId");
  const result = await getCollection(COLLECTIONS.REVIEWS).deleteOne({ _id });
  if (result.deletedCount === 0) {
    throw new ApiError(404, "Review not found");
  }
  return { deletedId: _id };
}
