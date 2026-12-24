import { sendSuccess } from "../../utils/response.js";
import * as notificationsService from "./notifications.service.js";

export async function getMyNotifications(req, res, next) {
  try {
    const { items, meta } = await notificationsService.getUserNotifications(req.user._id, req.query);
    return sendSuccess(res, {
      message: "Notifications fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function markAsRead(req, res, next) {
  try {
    const notification = await notificationsService.markNotificationRead(req.user._id, req.params.id);
    return sendSuccess(res, {
      message: "Notification marked as read",
      data: notification,
    });
  } catch (err) {
    next(err);
  }
}

export async function markAllAsRead(req, res, next) {
  try {
    const result = await notificationsService.markAllNotificationsRead(req.user._id);
    return sendSuccess(res, {
      message: "All notifications marked as read",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}
