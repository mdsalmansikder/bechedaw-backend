import { sendSuccess } from "../../utils/response.js";
import * as service from "./categories.service.js";

export async function list(req, res, next) {
  try {
    const includeInactive = req.query.includeInactive === "true" && req.user?.role === "admin";
    const categories = await service.listCategories({ includeInactive });
    return sendSuccess(res, {
      message: "Categories fetched successfully",
      data: categories,
    });
  } catch (err) {
    next(err);
  }
}

export async function getById(req, res, next) {
  try {
    const category = await service.getCategoryById(req.params.id);
    return sendSuccess(res, {
      message: "Category fetched successfully",
      data: category,
    });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const category = await service.createCategory(req.body);
    return sendSuccess(res, {
      statusCode: 201,
      message: "Category created successfully",
      data: category,
    });
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const category = await service.updateCategory(req.params.id, req.body);
    return sendSuccess(res, {
      message: "Category updated successfully",
      data: category,
    });
  } catch (err) {
    next(err);
  }
}

export async function remove(req, res, next) {
  try {
    const result = await service.deleteCategory(req.params.id);
    return sendSuccess(res, {
      message: "Category deleted successfully",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}
