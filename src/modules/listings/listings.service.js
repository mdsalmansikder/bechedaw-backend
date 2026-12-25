import { COLLECTIONS, getCollection } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { buildPaginationMeta } from "../../utils/response.js";
import { escapeRegex } from "../../utils/sanitize.js";
import { isValidHttpsImageUrl, parsePagination, toObjectId } from "../../utils/validators.js";
import { createNotification } from "../notifications/notifications.service.js";

export const ALLOWED_CONDITIONS = ["new", "like-new", "used", "refurbished"];
export const PUBLIC_LISTING_STATUSES = ["approved", "active"];

function buildListingFilter(query, { publicOnly = true } = {}) {
  const filter = {};

  if (publicOnly) {
    filter.status = { $in: PUBLIC_LISTING_STATUSES };
    filter.quantity = { $ne: 0 };
  } else {
    if (query.status && ["pending", "approved", "rejected", "sold", "active", "removed"].includes(query.status)) {
      filter.status = query.status;
    }
    if (query.sellerId) {
      filter.sellerId = toObjectId(query.sellerId, "sellerId");
    }
  }

  if (query.category) {
    filter.categoryId = toObjectId(query.category, "category");
  }

  if (query.condition) {
    if (!ALLOWED_CONDITIONS.includes(query.condition)) {
      throw new ApiError(400, `Invalid condition. Allowed: ${ALLOWED_CONDITIONS.join(", ")}`);
    }
    filter.condition = query.condition;
  }

  if (query.minPrice !== undefined || query.maxPrice !== undefined) {
    const priceFilter = {};
    if (query.minPrice !== undefined && query.minPrice !== "") {
      const min = Number(query.minPrice);
      if (Number.isNaN(min) || min < 0) {
        throw new ApiError(400, "minPrice must be a non-negative number");
      }
      priceFilter.$gte = min;
    }
    if (query.maxPrice !== undefined && query.maxPrice !== "") {
      const max = Number(query.maxPrice);
      if (Number.isNaN(max) || max < 0) {
        throw new ApiError(400, "maxPrice must be a non-negative number");
      }
      priceFilter.$lte = max;
    }
    if (priceFilter.$gte !== undefined && priceFilter.$lte !== undefined && priceFilter.$gte > priceFilter.$lte) {
      throw new ApiError(400, "minPrice cannot be greater than maxPrice");
    }
    if (Object.keys(priceFilter).length > 0) {
      filter.price = priceFilter;
    }
  }

  if (query.location && typeof query.location === "string" && query.location.trim()) {
    filter.location = new RegExp(escapeRegex(query.location.trim()), "i");
  }

  if (query.featured === "true") {
    filter.isFeatured = true;
  }

  if (query.search && typeof query.search === "string" && query.search.trim()) {
    const regex = new RegExp(escapeRegex(query.search.trim()), "i");
    filter.$or = [{ title: regex }, { description: regex }];
  }

  return filter;
}

function buildListingSort(sortParam) {
  switch (sortParam) {
    case "price_asc":
      return { price: 1, createdAt: -1 };
    case "price_desc":
      return { price: -1, createdAt: -1 };
    case "popular":
      return { views: -1, createdAt: -1 };
    case "newest":
    default:
      return { createdAt: -1 };
  }
}

export async function queryListings(query, { publicOnly = true, sellerId = null } = {}) {
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const usersCol = getCollection(COLLECTIONS.USERS);
  const { page, limit, skip } = parsePagination(query, 12, 50);
  const filter = buildListingFilter(query, { publicOnly });

  if (publicOnly) {
    const activeSellers = await usersCol
      .find(
        { role: "seller", sellerStatus: "approved", isBanned: { $ne: true } },
        { projection: { _id: 1 } }
      )
      .toArray();
    const activeSellerIds = activeSellers.map((s) => s._id);
    filter.sellerId = { $in: activeSellerIds };
  }

  if (sellerId) {
    filter.sellerId = toObjectId(sellerId, "sellerId");
  }

  const sort = buildListingSort(query.sort);

  const pipeline = [
    { $match: filter },
    { $sort: sort },
    { $skip: skip },
    { $limit: limit },
    {
      $lookup: {
        from: COLLECTIONS.CATEGORIES,
        localField: "categoryId",
        foreignField: "_id",
        as: "category",
        pipeline: [{ $project: { name: 1, image: 1 } }],
      },
    },
    { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: COLLECTIONS.USERS,
        localField: "sellerId",
        foreignField: "_id",
        as: "seller",
        pipeline: [
          {
            $project: {
              name: 1,
              profileImage: 1,
              businessName: 1,
              sellerStatus: 1,
              role: 1,
              isBanned: 1,
            },
          },
        ],
      },
    },
    { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
  ];

  const [items, totalItems] = await Promise.all([
    listingsCol.aggregate(pipeline).toArray(),
    listingsCol.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalItems, page, limit),
  };
}

export async function getListingDetails(id, currentUser = null) {
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const _id = toObjectId(id, "listingId");

  const results = await listingsCol
    .aggregate([
      { $match: { _id } },
      {
        $lookup: {
          from: COLLECTIONS.CATEGORIES,
          localField: "categoryId",
          foreignField: "_id",
          as: "category",
          pipeline: [{ $project: { name: 1, image: 1 } }],
        },
      },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.USERS,
          localField: "sellerId",
          foreignField: "_id",
          as: "seller",
          pipeline: [
            {
              $project: {
                name: 1,
                profileImage: 1,
                businessName: 1,
                sellerStatus: 1,
                role: 1,
                isBanned: 1,
              },
            },
          ],
        },
      },
      { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
    ])
    .toArray();

  const listing = results[0];
  if (!listing) {
    throw new ApiError(404, "Listing not found");
  }

  const isPublic = PUBLIC_LISTING_STATUSES.includes(listing.status);
  const isOwner = currentUser && String(listing.sellerId) === String(currentUser._id);
  const isAdmin = currentUser?.role === "admin";
  const hasActiveApprovedSeller =
    listing.seller &&
    listing.seller.role === "seller" &&
    listing.seller.sellerStatus === "approved" &&
    !listing.seller.isBanned;

  if ((!isPublic || !hasActiveApprovedSeller) && !isOwner && !isAdmin) {
    throw new ApiError(404, "Listing not found");
  }

  return listing;
}

export async function incrementViews(id) {
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const _id = toObjectId(id, "listingId");

  const updated = await listingsCol.findOneAndUpdate(
    { _id, status: { $in: PUBLIC_LISTING_STATUSES } },
    { $inc: { views: 1 } },
    { returnDocument: "after", projection: { _id: 1, views: 1 } }
  );

  if (!updated) {
    throw new ApiError(404, "Approved listing not found");
  }
  return updated;
}

function validateListingPayload(body, isUpdate = false) {
  const errors = [];

  if (!isUpdate || body.title !== undefined) {
    if (typeof body.title !== "string" || body.title.trim().length < 3) {
      errors.push("title must be at least 3 characters");
    }
  }
  if (!isUpdate || body.description !== undefined) {
    if (typeof body.description !== "string" || body.description.trim().length < 10) {
      errors.push("description must be at least 10 characters");
    }
  }
  if (!isUpdate || body.price !== undefined) {
    const price = Number(body.price);
    if (Number.isNaN(price) || price <= 0) {
      errors.push("price must be a positive number");
    }
  }
  if (body.discountPrice !== undefined && body.discountPrice !== null && body.discountPrice !== "") {
    const discountPrice = Number(body.discountPrice);
    const basePrice = body.price !== undefined ? Number(body.price) : null;
    if (Number.isNaN(discountPrice) || discountPrice <= 0) {
      errors.push("discountPrice must be a positive number");
    } else if (basePrice !== null && !Number.isNaN(basePrice) && discountPrice >= basePrice) {
      errors.push("discountPrice must be less than price");
    }
  }
  if (body.quantity !== undefined && body.quantity !== null && body.quantity !== "") {
    const qty = Number(body.quantity);
    if (!Number.isInteger(qty) || qty < (isUpdate ? 0 : 1) || qty > 10000) {
      errors.push(`quantity must be an integer between ${isUpdate ? 0 : 1} and 10000`);
    }
  }
  if (body.deliveryInfo !== undefined && typeof body.deliveryInfo === "string" && body.deliveryInfo.trim().length > 300) {
    errors.push("deliveryInfo must be 300 characters or fewer");
  }
  if (body.specifications !== undefined && typeof body.specifications === "string" && body.specifications.trim().length > 1500) {
    errors.push("specifications must be 1500 characters or fewer");
  }
  if (!isUpdate || body.condition !== undefined) {
    if (!ALLOWED_CONDITIONS.includes(body.condition)) {
      errors.push(`condition must be one of: ${ALLOWED_CONDITIONS.join(", ")}`);
    }
  }
  if (!isUpdate || body.location !== undefined) {
    if (typeof body.location !== "string" || body.location.trim().length < 2) {
      errors.push("location is required");
    }
  }
  if (!isUpdate || body.images !== undefined) {
    if (!Array.isArray(body.images) || body.images.length === 0 || body.images.length > 8) {
      errors.push("images must be an array of 1 to 8 valid HTTPS image URLs");
    } else if (!body.images.every(isValidHttpsImageUrl)) {
      errors.push("all images must be valid HTTPS image URLs (Base64 images are not allowed)");
    }
  }

  if (errors.length > 0) {
    throw new ApiError(400, "Listing validation failed", errors);
  }
}

export async function createListing(sellerId, body) {
  validateListingPayload(body, false);
  const categoryId = toObjectId(body.categoryId, "categoryId");

  const categoriesCol = getCollection(COLLECTIONS.CATEGORIES);
  const category = await categoriesCol.findOne({ _id: categoryId, isActive: true });
  if (!category) {
    throw new ApiError(400, "Selected category does not exist or is inactive");
  }

  const now = new Date();
  const parsedDiscount =
    body.discountPrice !== undefined && body.discountPrice !== null && body.discountPrice !== ""
      ? Number(body.discountPrice)
      : null;
  const parsedQuantity =
    body.quantity !== undefined && body.quantity !== null && body.quantity !== ""
      ? Number.parseInt(body.quantity, 10)
      : 1;

  const doc = {
    title: body.title.trim(),
    description: body.description.trim(),
    images: body.images,
    price: Number(body.price),
    ...(parsedDiscount !== null ? { discountPrice: parsedDiscount } : {}),
    quantity: parsedQuantity,
    deliveryInfo: typeof body.deliveryInfo === "string" ? body.deliveryInfo.trim() : "",
    specifications: typeof body.specifications === "string" ? body.specifications.trim() : "",
    categoryId,
    condition: body.condition,
    location: body.location.trim(),
    sellerId: toObjectId(sellerId, "sellerId"),
    status: "pending",
    isFeatured: false,
    views: 0,
    createdAt: now,
    updatedAt: now,
  };

  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const result = await listingsCol.insertOne(doc);
  return { ...doc, _id: result.insertedId };
}

export async function updateSellerListing(sellerId, listingId, body) {
  validateListingPayload(body, true);
  const _id = toObjectId(listingId, "listingId");
  const ownerId = toObjectId(sellerId, "sellerId");

  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const existing = await listingsCol.findOne({ _id });
  if (!existing) {
    throw new ApiError(404, "Listing not found");
  }
  if (String(existing.sellerId) !== String(ownerId)) {
    throw new ApiError(403, "Forbidden: you can only update your own listings");
  }
  if (["sold", "removed"].includes(existing.status)) {
    throw new ApiError(400, `Cannot edit a listing with status '${existing.status}'`);
  }

  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const activeOrdersCount = await ordersCol.countDocuments({
    listingId: _id,
    status: { $in: ["confirmed", "processing", "ready_for_shipment", "shipped", "out_for_delivery"] },
  });

  if (activeOrdersCount > 0 && body.price !== undefined && Number(body.price) !== existing.price) {
    throw new ApiError(409, "Cannot change price while confirmed or shipped orders exist for this listing");
  }

  const updates = {};
  if (body.title !== undefined) updates.title = body.title.trim();
  if (body.description !== undefined) updates.description = body.description.trim();
  if (body.images !== undefined) updates.images = body.images;
  if (body.price !== undefined) updates.price = Number(body.price);
  if (body.discountPrice !== undefined) {
    if (body.discountPrice === null || body.discountPrice === "") {
      updates.discountPrice = null;
    } else {
      const targetPrice = updates.price ?? existing.price;
      const nextDiscount = Number(body.discountPrice);
      if (nextDiscount >= targetPrice) {
        throw new ApiError(400, "discountPrice must be less than price");
      }
      updates.discountPrice = nextDiscount;
    }
  }
  if (body.quantity !== undefined && body.quantity !== null && body.quantity !== "") {
    updates.quantity = Number.parseInt(body.quantity, 10);
  }
  if (body.deliveryInfo !== undefined) {
    updates.deliveryInfo = typeof body.deliveryInfo === "string" ? body.deliveryInfo.trim() : "";
  }
  if (body.specifications !== undefined) {
    updates.specifications = typeof body.specifications === "string" ? body.specifications.trim() : "";
  }
  if (body.condition !== undefined) updates.condition = body.condition;
  if (body.location !== undefined) updates.location = body.location.trim();

  if (body.categoryId !== undefined) {
    const categoryId = toObjectId(body.categoryId, "categoryId");
    const cat = await getCollection(COLLECTIONS.CATEGORIES).findOne({ _id: categoryId, isActive: true });
    if (!cat) {
      throw new ApiError(400, "Selected category does not exist or is inactive");
    }
    updates.categoryId = categoryId;
  }

  if (Object.keys(updates).length === 0) {
    throw new ApiError(400, "No valid listing fields provided for update");
  }

  updates.updatedAt = new Date();

  return listingsCol.findOneAndUpdate(
    { _id, sellerId: ownerId },
    { $set: updates },
    { returnDocument: "after" }
  );
}

export async function deleteSellerListing(sellerId, listingId) {
  const _id = toObjectId(listingId, "listingId");
  const ownerId = toObjectId(sellerId, "sellerId");

  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const existing = await listingsCol.findOne({ _id });
  if (!existing) {
    throw new ApiError(404, "Listing not found");
  }
  if (String(existing.sellerId) !== String(ownerId)) {
    throw new ApiError(403, "Forbidden: you can only delete your own listings");
  }

  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const orderCount = await ordersCol.countDocuments({ listingId: _id });

  if (orderCount > 0) {
    // Preserve listing document for historical order references
    await listingsCol.updateOne(
      { _id },
      { $set: { status: "removed", isFeatured: false, updatedAt: new Date() } }
    );
    return { deletedId: _id, archived: true };
  }

  await listingsCol.deleteOne({ _id });
  return { deletedId: _id, archived: false };
}

export async function moderateListing(listingId, status, rejectionReason = "") {
  if (!["approved", "rejected", "removed"].includes(status)) {
    throw new ApiError(400, "status must be 'approved', 'rejected', or 'removed'");
  }
  const _id = toObjectId(listingId, "listingId");
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);

  const reason = status === "rejected" || status === "removed" ? String(rejectionReason || "").trim() : "";
  const updated = await listingsCol.findOneAndUpdate(
    { _id },
    { $set: { status, rejectionReason: reason, updatedAt: new Date() } },
    { returnDocument: "after" }
  );

  if (!updated) {
    throw new ApiError(404, "Listing not found");
  }

  await createNotification({
    userId: updated.sellerId,
    type: "listing_moderation",
    title:
      status === "approved"
        ? "Listing Approved"
        : status === "removed"
          ? "Listing Suspended"
          : "Listing Rejected",
    message:
      status === "approved"
        ? `Your listing "${updated.title}" has been approved and is now live.`
        : `Your listing "${updated.title}" was ${status} by an administrator.${reason ? ` Reason: ${reason}` : ""}`,
    metadata: { listingId: updated._id, status },
  });

  return updated;
}

export async function adminUpdateListing(listingId, body) {
  const _id = toObjectId(listingId, "listingId");
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const existing = await listingsCol.findOne({ _id });
  if (!existing) {
    throw new ApiError(404, "Listing not found");
  }

  const updates = {};
  if (body.title !== undefined) {
    if (typeof body.title !== "string" || body.title.trim().length < 3) {
      throw new ApiError(400, "title must be at least 3 characters");
    }
    updates.title = body.title.trim();
  }
  if (body.description !== undefined) {
    if (typeof body.description !== "string" || body.description.trim().length < 10) {
      throw new ApiError(400, "description must be at least 10 characters");
    }
    updates.description = body.description.trim();
  }
  if (body.price !== undefined) {
    const numPrice = Number(body.price);
    if (!Number.isFinite(numPrice) || numPrice <= 0) {
      throw new ApiError(400, "price must be a positive number");
    }
    updates.price = numPrice;
  }
  if (body.discountPrice !== undefined) {
    if (body.discountPrice === null || body.discountPrice === "") {
      updates.discountPrice = null;
    } else {
      const nextDiscount = Number(body.discountPrice);
      const targetPrice = updates.price ?? existing.price;
      if (!Number.isFinite(nextDiscount) || nextDiscount <= 0 || nextDiscount >= targetPrice) {
        throw new ApiError(400, "discountPrice must be a positive number less than price");
      }
      updates.discountPrice = nextDiscount;
    }
  }
  if (body.quantity !== undefined && body.quantity !== null && body.quantity !== "") {
    const qty = Number(body.quantity);
    if (!Number.isInteger(qty) || qty < 0 || qty > 10000) {
      throw new ApiError(400, "quantity must be an integer between 0 and 10000");
    }
    updates.quantity = qty;
  }
  if (body.deliveryInfo !== undefined) {
    updates.deliveryInfo = typeof body.deliveryInfo === "string" ? body.deliveryInfo.trim().slice(0, 300) : "";
  }
  if (body.specifications !== undefined) {
    updates.specifications = typeof body.specifications === "string" ? body.specifications.trim().slice(0, 1500) : "";
  }
  if (body.condition !== undefined) {
    if (!ALLOWED_CONDITIONS.includes(body.condition)) {
      throw new ApiError(400, `Invalid condition. Allowed: ${ALLOWED_CONDITIONS.join(", ")}`);
    }
    updates.condition = body.condition;
  }
  if (body.location !== undefined) {
    if (typeof body.location !== "string" || body.location.trim().length < 2) {
      throw new ApiError(400, "location is required");
    }
    updates.location = body.location.trim();
  }
  if (body.categoryId !== undefined) {
    const categoryId = toObjectId(body.categoryId, "categoryId");
    const cat = await getCollection(COLLECTIONS.CATEGORIES).findOne({ _id: categoryId });
    if (!cat) {
      throw new ApiError(400, "Selected category does not exist");
    }
    updates.categoryId = categoryId;
  }

  if (Object.keys(updates).length === 0) {
    throw new ApiError(400, "No valid listing fields provided for update");
  }

  updates.updatedAt = new Date();
  return listingsCol.findOneAndUpdate(
    { _id },
    { $set: updates },
    { returnDocument: "after" }
  );
}

export async function toggleFeatureListing(listingId, isFeatured) {
  if (typeof isFeatured !== "boolean") {
    throw new ApiError(400, "isFeatured must be a boolean");
  }
  const _id = toObjectId(listingId, "listingId");
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);

  const updated = await listingsCol.findOneAndUpdate(
    { _id },
    { $set: { isFeatured, updatedAt: new Date() } },
    { returnDocument: "after" }
  );

  if (!updated) {
    throw new ApiError(404, "Listing not found");
  }
  return updated;
}

export async function adminRemoveListing(listingId) {
  const _id = toObjectId(listingId, "listingId");
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const existing = await listingsCol.findOne({ _id });
  if (!existing) {
    throw new ApiError(404, "Listing not found");
  }

  const orderCount = await getCollection(COLLECTIONS.ORDERS).countDocuments({ listingId: _id });
  if (orderCount > 0) {
    await listingsCol.updateOne(
      { _id },
      { $set: { status: "removed", isFeatured: false, updatedAt: new Date() } }
    );
    return { removedId: _id, archived: true };
  }

  await listingsCol.deleteOne({ _id });
  return { removedId: _id, archived: false };
}
