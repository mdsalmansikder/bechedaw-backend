import { COLLECTIONS, getCollection } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { buildPaginationMeta } from "../../utils/response.js";
import { escapeRegex } from "../../utils/sanitize.js";
import { isValidDocumentRef, parsePagination, toObjectId } from "../../utils/validators.js";
import { createNotification } from "../notifications/notifications.service.js";

export async function submitSellerApplication(currentUser, body) {
  const normalizedRole =
    typeof currentUser?.role === "string" ? currentUser.role.trim().toLowerCase() : "";
  const normalizedSellerStatus =
    typeof currentUser?.sellerStatus === "string"
      ? currentUser.sellerStatus.trim().toLowerCase()
      : "";

  if (normalizedRole === "admin") {
    throw new ApiError(403, "Admin accounts cannot apply to become a seller");
  }
  if (normalizedRole === "seller" && normalizedSellerStatus === "approved") {
    throw new ApiError(400, "Your account is already an approved seller");
  }
  if (!["user", "seller"].includes(normalizedRole)) {
    throw new ApiError(403, "Your account cannot submit a seller application");
  }

  const { businessName, businessDescription, nidOrDocument } = body;
  if (!businessName || typeof businessName !== "string" || businessName.trim().length < 2) {
    throw new ApiError(400, "businessName is required and must be at least 2 characters");
  }
  if (!businessDescription || typeof businessDescription !== "string" || businessDescription.trim().length < 10) {
    throw new ApiError(400, "businessDescription is required and must be at least 10 characters");
  }
  if (!isValidDocumentRef(nidOrDocument)) {
    throw new ApiError(400, "nidOrDocument must be a valid image/PDF URL or base64 document");
  }

  const appsCol = getCollection(COLLECTIONS.SELLER_APPLICATIONS);
  const userId = toObjectId(currentUser._id, "userId");

  const existingPending = await appsCol.findOne({ userId, status: "pending" });
  if (existingPending) {
    throw new ApiError(409, "You already have a pending seller application");
  }

  const doc = {
    userId,
    businessName: businessName.trim(),
    businessDescription: businessDescription.trim(),
    nidOrDocument: nidOrDocument.trim(),
    status: "pending",
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: "",
    createdAt: new Date(),
  };

  const result = await appsCol.insertOne(doc);
  return { ...doc, _id: result.insertedId };
}

export async function getMyApplications(userId) {
  const appsCol = getCollection(COLLECTIONS.SELLER_APPLICATIONS);
  return appsCol
    .find({ userId: toObjectId(userId, "userId") })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function listAllApplications(query) {
  const appsCol = getCollection(COLLECTIONS.SELLER_APPLICATIONS);
  const usersCol = getCollection(COLLECTIONS.USERS);
  const { page, limit, skip } = parsePagination(query, 20, 50);
  const match = {};

  if (query.status && ["pending", "approved", "rejected"].includes(query.status)) {
    match.status = query.status;
  }

  if (query.search && typeof query.search === "string" && query.search.trim()) {
    const regex = new RegExp(escapeRegex(query.search.trim()), "i");
    const matchingUsers = await usersCol
      .find({ $or: [{ name: regex }, { email: regex }, { businessName: regex }] }, { projection: { _id: 1 } })
      .limit(50)
      .toArray();
    const userIds = matchingUsers.map((u) => u._id);
    match.$or = [
      { businessName: regex },
      { businessDescription: regex },
      ...(userIds.length > 0 ? [{ userId: { $in: userIds } }] : []),
    ];
  }

  const pipeline = [
    { $match: match },
    { $sort: { createdAt: -1 } },
    { $skip: skip },
    { $limit: limit },
    {
      $lookup: {
        from: COLLECTIONS.USERS,
        localField: "userId",
        foreignField: "_id",
        as: "applicant",
        pipeline: [
          {
            $project: {
              name: 1,
              email: 1,
              profileImage: 1,
              phone: 1,
              address: 1,
              role: 1,
              sellerStatus: 1,
              isBanned: 1,
            },
          },
        ],
      },
    },
    { $unwind: { path: "$applicant", preserveNullAndEmptyArrays: true } },
  ];

  const [items, totalItems] = await Promise.all([
    appsCol.aggregate(pipeline).toArray(),
    appsCol.countDocuments(match),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalItems, page, limit),
  };
}

export async function reviewApplication(adminId, applicationId, body) {
  const { status, rejectionReason = "" } = body;
  if (!["approved", "rejected"].includes(status)) {
    throw new ApiError(400, "status must be 'approved' or 'rejected'");
  }

  const appsCol = getCollection(COLLECTIONS.SELLER_APPLICATIONS);
  const usersCol = getCollection(COLLECTIONS.USERS);
  const appObjectId = toObjectId(applicationId, "applicationId");

  const existing = await appsCol.findOne({ _id: appObjectId });
  if (!existing) {
    throw new ApiError(404, "Seller application not found");
  }
  if (existing.status !== "pending") {
    throw new ApiError(409, `Application has already been ${existing.status}`);
  }

  const now = new Date();
  const updatedApp = await appsCol.findOneAndUpdate(
    { _id: appObjectId, status: "pending" },
    {
      $set: {
        status,
        reviewedBy: toObjectId(adminId, "adminId"),
        reviewedAt: now,
        rejectionReason: status === "rejected" ? String(rejectionReason).trim() : "",
      },
    },
    { returnDocument: "after" }
  );

  if (!updatedApp) {
    throw new ApiError(409, "Application could not be updated");
  }

  if (status === "approved") {
    await usersCol.updateOne(
      { _id: existing.userId },
      {
        $set: {
          role: "seller",
          sellerStatus: "approved",
          businessName: existing.businessName,
          businessDescription: existing.businessDescription,
          updatedAt: now,
        },
      }
    );
  } else {
    const applicant = await usersCol.findOne({ _id: existing.userId });
    if (applicant && applicant.role === "seller") {
      await usersCol.updateOne(
        { _id: existing.userId },
        { $set: { sellerStatus: "rejected", updatedAt: now } }
      );
    }
  }

  await createNotification({
    userId: existing.userId,
    type: "seller_application",
    title: status === "approved" ? "Seller Application Approved" : "Seller Application Rejected",
    message:
      status === "approved"
        ? `Congratulations! Your seller application for "${existing.businessName}" has been approved.`
        : `Your seller application was rejected.${rejectionReason ? ` Reason: ${rejectionReason}` : ""}`,
    metadata: { applicationId: updatedApp._id, status },
  });

  return updatedApp;
}
