import { sendSuccess } from "../../utils/response.js";
import * as service from "./listings.service.js";

export async function listPublic(req, res, next) {
  try {
    const { items, meta } = await service.queryListings(req.query, { publicOnly: true });
    return sendSuccess(res, {
      message: "Listings fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function getById(req, res, next) {
  try {
    const listing = await service.getListingDetails(req.params.id, req.user);
    return sendSuccess(res, {
      message: "Listing details fetched successfully",
      data: listing,
    });
  } catch (err) {
    next(err);
  }
}

export async function incrementView(req, res, next) {
  try {
    const result = await service.incrementViews(req.params.id);
    return sendSuccess(res, {
      message: "Listing view recorded",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function listSellerOwn(req, res, next) {
  try {
    const { items, meta } = await service.queryListings(req.query, {
      publicOnly: false,
      sellerId: req.user._id,
    });
    return sendSuccess(res, {
      message: "Seller listings fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const listing = await service.createListing(req.user._id, req.body);
    return sendSuccess(res, {
      statusCode: 201,
      message: "Listing created and submitted for approval",
      data: listing,
    });
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const listing = await service.updateSellerListing(req.user._id, req.params.id, req.body);
    return sendSuccess(res, {
      message: "Listing updated successfully",
      data: listing,
    });
  } catch (err) {
    next(err);
  }
}

export async function remove(req, res, next) {
  try {
    const result = await service.deleteSellerListing(req.user._id, req.params.id);
    return sendSuccess(res, {
      message: "Listing deleted successfully",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function listAdminAll(req, res, next) {
  try {
    const { items, meta } = await service.queryListings(req.query, { publicOnly: false });
    return sendSuccess(res, {
      message: "All platform listings fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function moderate(req, res, next) {
  try {
    const listing = await service.moderateListing(
      req.params.id,
      req.body.status,
      req.body.rejectionReason
    );
    return sendSuccess(res, {
      message: `Listing ${listing.status} successfully`,
      data: listing,
    });
  } catch (err) {
    next(err);
  }
}

export async function adminUpdate(req, res, next) {
  try {
    const listing = await service.adminUpdateListing(req.params.id, req.body);
    return sendSuccess(res, {
      message: "Listing updated by administrator",
      data: listing,
    });
  } catch (err) {
    next(err);
  }
}

export async function feature(req, res, next) {
  try {
    const listing = await service.toggleFeatureListing(req.params.id, req.body.isFeatured);
    return sendSuccess(res, {
      message: listing.isFeatured ? "Listing featured" : "Listing unfeatured",
      data: listing,
    });
  } catch (err) {
    next(err);
  }
}

export async function adminRemove(req, res, next) {
  try {
    const result = await service.adminRemoveListing(req.params.id);
    return sendSuccess(res, {
      message: "Listing removed by administrator",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}
