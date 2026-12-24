import { sendSuccess } from "../../utils/response.js";
import * as service from "./analytics.service.js";

export async function userDashboard(req, res, next) {
  try {
    const data = await service.getUserDashboardAnalytics(req.user._id);
    return sendSuccess(res, {
      message: "User dashboard analytics fetched successfully",
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function sellerDashboard(req, res, next) {
  try {
    const data = await service.getSellerDashboardAnalytics(req.user._id);
    return sendSuccess(res, {
      message: "Seller dashboard analytics fetched successfully",
      data,
    });
  } catch (err) {
    next(err);
  }
}

export async function adminDashboard(req, res, next) {
  try {
    const data = await service.getAdminDashboardAnalytics();
    return sendSuccess(res, {
      message: "Admin dashboard analytics fetched successfully",
      data,
    });
  } catch (err) {
    next(err);
  }
}
