import { COLLECTIONS, getCollection } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { toObjectId } from "../../utils/validators.js";
import { PUBLIC_LISTING_STATUSES } from "../listings/listings.service.js";

export async function getWishlist(userId) {
  const usersCol = getCollection(COLLECTIONS.USERS);
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const _id = toObjectId(userId, "userId");

  const user = await usersCol.findOne({ _id }, { projection: { wishlist: 1 } });
  const ids = Array.isArray(user?.wishlist) ? user.wishlist : [];
  if (ids.length === 0) return [];

  return listingsCol
    .find({ _id: { $in: ids }, status: { $in: PUBLIC_LISTING_STATUSES } })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function addToWishlist(userId, listingId) {
  const _userId = toObjectId(userId, "userId");
  const _listingId = toObjectId(listingId, "listingId");

  const listing = await getCollection(COLLECTIONS.LISTINGS).findOne({
    _id: _listingId,
    status: { $in: PUBLIC_LISTING_STATUSES },
  });
  if (!listing) {
    throw new ApiError(404, "Approved listing not found");
  }

  await getCollection(COLLECTIONS.USERS).updateOne(
    { _id: _userId },
    { $addToSet: { wishlist: _listingId }, $set: { updatedAt: new Date() } }
  );

  return getWishlist(userId);
}

export async function removeFromWishlist(userId, listingId) {
  const _userId = toObjectId(userId, "userId");
  const _listingId = toObjectId(listingId, "listingId");

  await getCollection(COLLECTIONS.USERS).updateOne(
    { _id: _userId },
    { $pull: { wishlist: _listingId }, $set: { updatedAt: new Date() } }
  );

  return getWishlist(userId);
}
