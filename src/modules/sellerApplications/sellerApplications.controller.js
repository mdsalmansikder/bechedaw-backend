import { sendSuccess } from "../../utils/response.js";
import * as service from "./sellerApplications.service.js";

export async function apply(req, res, next) {
  try {
    const appDoc = await service.submitSellerApplication(req.user, req.body);
    return sendSuccess(res, {
      statusCode: 201,
      message: "Seller application submitted successfully",
      data: appDoc,
    });
  } catch (err) {
    next(err);
  }
}

export async function getMyApplications(req, res, next) {
  try {
    const apps = await service.getMyApplications(req.user._id);
    return sendSuccess(res, {
      message: "Seller applications fetched successfully",
      data: apps,
    });
  } catch (err) {
    next(err);
  }
}

export async function listAll(req, res, next) {
  try {
    const { items, meta } = await service.listAllApplications(req.query);
    return sendSuccess(res, {
      message: "All seller applications fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function review(req, res, next) {
  try {
    const updated = await service.reviewApplication(req.user._id, req.params.id, req.body);
    return sendSuccess(res, {
      message: `Seller application ${updated.status}`,
      data: updated,
    });
  } catch (err) {
    next(err);
  }
}
