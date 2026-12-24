import { sendSuccess } from "../../utils/response.js";
import * as service from "./reviews.service.js";

export async function create(req, res, next) {
  try {
    const review = await service.createReview(req.user._id, req.body);
    return sendSuccess(res, {
      statusCode: 201,
      message: "Review submitted successfully",
      data: review,
    });
  } catch (err) {
    next(err);
  }
}

export async function byListing(req, res, next) {
  try {
    const { items, meta } = await service.getListingReviews(req.params.listingId, req.query);
    return sendSuccess(res, {
      message: "Listing reviews fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function bySeller(req, res, next) {
  try {
    const { items, meta, summary } = await service.getSellerReviews(req.params.sellerId, req.query);
    return sendSuccess(res, {
      message: "Seller reviews fetched successfully",
      data: { reviews: items, summary },
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function myReviews(req, res, next) {
  try {
    const { items, meta } = await service.getMyReviews(req.user._id, req.query);
    return sendSuccess(res, {
      message: "Your reviews fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function adminAll(req, res, next) {
  try {
    const { items, meta } = await service.getAdminReviews(req.query);
    return sendSuccess(res, {
      message: "All reviews fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function remove(req, res, next) {
  try {
    const result = await service.deleteReview(req.params.id);
    return sendSuccess(res, {
      message: "Review deleted successfully",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}
