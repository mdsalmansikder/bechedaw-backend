import { sendSuccess } from "../../utils/response.js";
import * as service from "./wishlist.service.js";

export async function list(req, res, next) {
  try {
    const items = await service.getWishlist(req.user._id);
    return sendSuccess(res, {
      message: "Wishlist fetched successfully",
      data: items,
    });
  } catch (err) {
    next(err);
  }
}

export async function add(req, res, next) {
  try {
    const items = await service.addToWishlist(req.user._id, req.params.listingId);
    return sendSuccess(res, {
      message: "Listing added to wishlist",
      data: items,
    });
  } catch (err) {
    next(err);
  }
}

export async function remove(req, res, next) {
  try {
    const items = await service.removeFromWishlist(req.user._id, req.params.listingId);
    return sendSuccess(res, {
      message: "Listing removed from wishlist",
      data: items,
    });
  } catch (err) {
    next(err);
  }
}
