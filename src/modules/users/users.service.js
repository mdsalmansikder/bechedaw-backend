import { ObjectId } from "mongodb";
import { COLLECTIONS, getCollection, getDB } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { buildPaginationMeta } from "../../utils/response.js";
import { escapeRegex, sanitizeUserProfile } from "../../utils/sanitize.js";
import { isValidHttpsImageUrl, parsePagination, toObjectId } from "../../utils/validators.js";
import { createNotification } from "../notifications/notifications.service.js";

export async function getUserProfile(userId) {
  const usersCol = getCollection(COLLECTIONS.USERS);
  const user = await usersCol.findOne({ _id: toObjectId(userId, "userId") });
  if (!user) {
    throw new ApiError(404, "User not found");
  }
  return sanitizeUserProfile(user);
}

export async function updateUserProfile(currentUser, body) {
  const usersCol = getCollection(COLLECTIONS.USERS);
  const updates = {};

  if (body.name !== undefined) {
    if (typeof body.name !== "string" || body.name.trim().length < 2) {
      throw new ApiError(400, "Name must be at least 2 characters");
    }
    updates.name = body.name.trim();
  }

  if (body.profileImage !== undefined) {
    if (body.profileImage !== "" && !isValidHttpsImageUrl(body.profileImage)) {
      throw new ApiError(400, "profileImage must be a valid HTTPS image URL (Base64 images are not allowed)");
    }
    updates.profileImage = body.profileImage.trim();
  }

  if (body.phone !== undefined) {
    if (typeof body.phone !== "string" || body.phone.length > 30) {
      throw new ApiError(400, "Invalid phone number");
    }
    updates.phone = body.phone.trim();
  }

  if (body.address !== undefined) {
    if (typeof body.address !== "string" || body.address.length > 300) {
      throw new ApiError(400, "Invalid address");
    }
    updates.address = body.address.trim();
  }

  if (currentUser.role === "seller") {
    if (body.businessName !== undefined) {
      if (typeof body.businessName !== "string" || body.businessName.trim().length < 2) {
        throw new ApiError(400, "Business name must be at least 2 characters");
      }
      updates.businessName = body.businessName.trim();
    }
    if (body.businessDescription !== undefined) {
      if (typeof body.businessDescription !== "string" || body.businessDescription.length > 1000) {
        throw new ApiError(400, "Business description must be under 1000 characters");
      }
      updates.businessDescription = body.businessDescription.trim();
    }
  }

  if (Object.keys(updates).length === 0) {
    throw new ApiError(400, "No valid profile fields provided for update");
  }

  updates.updatedAt = new Date();

  const updated = await usersCol.findOneAndUpdate(
    { _id: toObjectId(currentUser._id, "userId") },
    { $set: updates },
    { returnDocument: "after" }
  );

  if (!updated) {
    throw new ApiError(404, "User not found");
  }
  return sanitizeUserProfile(updated);
}

export async function listUsers(query) {
  const usersCol = getCollection(COLLECTIONS.USERS);
  const { page, limit, skip } = parsePagination(query, 20, 50);
  const filter = {};

  if (query.role && ["user", "seller", "admin"].includes(query.role)) {
    filter.role = query.role;
  }
  if (query.sellerStatus && ["pending", "approved", "rejected"].includes(query.sellerStatus)) {
    filter.sellerStatus = query.sellerStatus;
  }
  if (query.isBanned === "true" || query.isBanned === "false") {
    filter.isBanned = query.isBanned === "true";
  }
  if (query.search && typeof query.search === "string") {
    const regex = new RegExp(escapeRegex(query.search.trim()), "i");
    filter.$or = [{ name: regex }, { email: regex }, { businessName: regex }];
  }

  const [users, totalItems] = await Promise.all([
    usersCol
      .find(filter, { projection: { password: 0 } })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .toArray(),
    usersCol.countDocuments(filter),
  ]);

  return {
    items: users.map(sanitizeUserProfile),
    meta: buildPaginationMeta(totalItems, page, limit),
  };
}

export async function getAdminUserDetails(userId) {
  const usersCol = getCollection(COLLECTIONS.USERS);
  const ordersCol = getCollection(COLLECTIONS.ORDERS);
  const appsCol = getCollection(COLLECTIONS.SELLER_APPLICATIONS);
  const _id = toObjectId(userId, "userId");
  const idVariants = [_id, String(_id)];

  const user = await usersCol.findOne({ _id }, { projection: { password: 0 } });
  if (!user) {
    throw new ApiError(404, "User not found");
  }

  let authUser = null;
  try {
    const authUsersCol = getDB().collection("user");
    const authQueries = [];
    if (user.authUserId) {
      authQueries.push({ _id: user.authUserId });
      if (ObjectId.isValid(user.authUserId)) {
        authQueries.push({ _id: new ObjectId(user.authUserId) });
      }
    }
    if (user.email) {
      authQueries.push({ email: String(user.email).toLowerCase().trim() });
    }
    if (authQueries.length > 0) {
      authUser = await authUsersCol.findOne(
        authQueries.length === 1 ? authQueries[0] : { $or: authQueries },
        { projection: { name: 1, email: 1, image: 1, emailVerified: 1, createdAt: 1, updatedAt: 1 } }
      );
    }
  } catch {
    authUser = null;
  }

  const [latestApp, rawOrders] = await Promise.all([
    appsCol.find({ userId: { $in: idVariants } }).sort({ createdAt: -1 }).limit(1).toArray(),
    ordersCol
      .aggregate([
        {
          $match: {
            $or: [{ buyerId: { $in: idVariants } }, { sellerId: { $in: idVariants } }],
          },
        },
        { $sort: { createdAt: -1 } },
        { $limit: 20 },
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
      ])
      .toArray(),
  ]);

  const sellerApp = latestApp[0] || null;
  const safeUser = sanitizeUserProfile(user);
  const normalizedRole =
    typeof safeUser.role === "string" ? safeUser.role.trim().toLowerCase() : "user";
  const resolvedProfileImage =
    safeUser.profileImage ||
    (isValidHttpsImageUrl(authUser?.image) ? authUser.image.trim() : "");

  const businessName = (safeUser.businessName || sellerApp?.businessName || "").trim();
  const businessDescription = (
    safeUser.businessDescription ||
    sellerApp?.businessDescription ||
    ""
  ).trim();
  const businessAddress = (
    safeUser.businessAddress ||
    sellerApp?.businessAddress ||
    safeUser.address ||
    ""
  ).trim();
  const businessPhone = (
    safeUser.businessPhone ||
    sellerApp?.businessPhone ||
    safeUser.phone ||
    ""
  ).trim();
  const businessCategory = (
    safeUser.businessCategory ||
    sellerApp?.businessCategory ||
    sellerApp?.category ||
    ""
  ).trim();

  const hasBusinessContext = Boolean(
    normalizedRole === "seller" ||
      safeUser.sellerStatus ||
      sellerApp ||
      businessName ||
      businessDescription
  );

  const businessInfo = hasBusinessContext
    ? {
        businessName,
        businessDescription,
        businessAddress,
        businessPhone,
        businessCategory,
        applicationStatus: sellerApp?.status || safeUser.sellerStatus || null,
        rejectionReason: sellerApp?.rejectionReason || "",
        submittedAt: sellerApp?.createdAt || null,
        reviewedAt: sellerApp?.reviewedAt || null,
      }
    : null;

  const userIdStr = String(_id);
  const recentOrders = rawOrders.map((ord) => {
    const isSeller = String(ord.sellerId) === userIdStr;
    const isBuyer = String(ord.buyerId) === userIdStr;
    return {
      ...ord,
      orderNumber: ord.orderNumber || `#${String(ord._id).slice(-6).toUpperCase()}`,
      productTitle: ord.listing?.title || ord.productTitle || "Product unavailable",
      userRoleInOrder:
        isBuyer && isSeller ? "buyer & seller" : isSeller ? "seller" : "buyer",
    };
  });

  return {
    user: {
      ...safeUser,
      name: safeUser.name || authUser?.name || "",
      email: safeUser.email || authUser?.email || "",
      profileImage: resolvedProfileImage,
      role: normalizedRole,
      sellerStatus: safeUser.sellerStatus || null,
      isBanned: safeUser.isBanned === true,
      createdAt: safeUser.createdAt || authUser?.createdAt || null,
    },
    businessInfo,
    recentOrders,
  };
}

export async function setBanStatus(adminId, targetUserId, isBanned) {
  if (typeof isBanned !== "boolean") {
    throw new ApiError(400, "isBanned must be a boolean");
  }
  const _id = toObjectId(targetUserId, "userId");
  if (String(adminId) === String(_id)) {
    throw new ApiError(400, "Admins cannot ban their own account");
  }

  const usersCol = getCollection(COLLECTIONS.USERS);
  const updated = await usersCol.findOneAndUpdate(
    { _id },
    { $set: { isBanned, updatedAt: new Date() } },
    { returnDocument: "after", projection: { password: 0 } }
  );

  if (!updated) {
    throw new ApiError(404, "User not found");
  }

  await createNotification({
    userId: _id,
    type: "account_status",
    title: isBanned ? "Account Suspended" : "Account Reinstated",
    message: isBanned
      ? "Your account has been suspended by an administrator."
      : "Your account suspension has been lifted.",
  });

  return sanitizeUserProfile(updated);
}

export async function promoteUserToSeller(targetUserId) {
  const _id = toObjectId(targetUserId, "userId");
  const usersCol = getCollection(COLLECTIONS.USERS);

  const target = await usersCol.findOne({ _id });
  if (!target) {
    throw new ApiError(404, "User not found");
  }
  if (target.role === "admin") {
    throw new ApiError(400, "Cannot change an admin account role to seller");
  }

  const updated = await usersCol.findOneAndUpdate(
    { _id },
    {
      $set: {
        role: "seller",
        sellerStatus: "approved",
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after", projection: { password: 0 } }
  );

  await createNotification({
    userId: _id,
    type: "seller_promoted",
    title: "Promoted to Approved Seller",
    message: "An administrator has promoted your account to an approved seller. You can now create listings!",
  });

  return sanitizeUserProfile(updated);
}
