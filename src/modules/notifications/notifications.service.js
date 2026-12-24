import { COLLECTIONS, getCollection } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { buildPaginationMeta } from "../../utils/response.js";
import { parsePagination, toObjectId } from "../../utils/validators.js";

export async function createNotification({ userId, type, title, message, metadata = {} }) {
  const col = getCollection(COLLECTIONS.NOTIFICATIONS);
  const doc = {
    userId: toObjectId(userId, "userId"),
    type: String(type || "system"),
    title: String(title),
    message: String(message),
    metadata,
    isRead: false,
    createdAt: new Date(),
  };
  const result = await col.insertOne(doc);
  return { ...doc, _id: result.insertedId };
}

export async function getUserNotifications(userId, query) {
  const col = getCollection(COLLECTIONS.NOTIFICATIONS);
  const { page, limit, skip } = parsePagination(query, 20, 50);
  const filter = { userId: toObjectId(userId, "userId") };
  if (query.unreadOnly === "true") {
    filter.isRead = false;
  }

  const [items, totalItems] = await Promise.all([
    col.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    col.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalItems, page, limit),
  };
}

export async function markNotificationRead(userId, notificationId) {
  const col = getCollection(COLLECTIONS.NOTIFICATIONS);
  const _id = toObjectId(notificationId, "notificationId");
  const ownerId = toObjectId(userId, "userId");

  const updated = await col.findOneAndUpdate(
    { _id, userId: ownerId },
    { $set: { isRead: true } },
    { returnDocument: "after" }
  );

  if (!updated) {
    throw new ApiError(404, "Notification not found");
  }
  return updated;
}

export async function markAllNotificationsRead(userId) {
  const col = getCollection(COLLECTIONS.NOTIFICATIONS);
  const result = await col.updateMany(
    { userId: toObjectId(userId, "userId"), isRead: false },
    { $set: { isRead: true } }
  );
  return { modifiedCount: result.modifiedCount };
}
