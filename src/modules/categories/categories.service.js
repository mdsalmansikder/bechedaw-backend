import { COLLECTIONS, getCollection } from "../../config/db.js";
import { ApiError } from "../../utils/ApiError.js";
import { isValidHttpsImageUrl, toObjectId } from "../../utils/validators.js";

export async function listCategories({ includeInactive = false } = {}) {
  const col = getCollection(COLLECTIONS.CATEGORIES);
  const filter = includeInactive ? {} : { isActive: true };
  return col.find(filter).sort({ name: 1 }).toArray();
}

export async function getCategoryById(id) {
  const col = getCollection(COLLECTIONS.CATEGORIES);
  const category = await col.findOne({ _id: toObjectId(id, "categoryId") });
  if (!category) {
    throw new ApiError(404, "Category not found");
  }
  return category;
}

export async function createCategory(body) {
  const { name, description = "", image = "", isActive = true } = body;
  if (!name || typeof name !== "string" || name.trim().length < 2) {
    throw new ApiError(400, "Category name is required and must be at least 2 characters");
  }
  if (image && !isValidHttpsImageUrl(image)) {
    throw new ApiError(400, "Invalid category image URL (must be HTTPS)");
  }

  const col = getCollection(COLLECTIONS.CATEGORIES);
  const doc = {
    name: name.trim(),
    description: String(description).trim(),
    image: String(image).trim(),
    isActive: Boolean(isActive),
    createdAt: new Date(),
  };

  try {
    const result = await col.insertOne(doc);
    return { ...doc, _id: result.insertedId };
  } catch (err) {
    if (err?.code === 11000) {
      throw new ApiError(409, "A category with this name already exists");
    }
    throw err;
  }
}

export async function updateCategory(id, body) {
  const col = getCollection(COLLECTIONS.CATEGORIES);
  const _id = toObjectId(id, "categoryId");
  const updates = {};

  if (body.name !== undefined) {
    if (typeof body.name !== "string" || body.name.trim().length < 2) {
      throw new ApiError(400, "Category name must be at least 2 characters");
    }
    updates.name = body.name.trim();
  }
  if (body.description !== undefined) {
    updates.description = String(body.description).trim();
  }
  if (body.image !== undefined) {
    if (body.image !== "" && !isValidHttpsImageUrl(body.image)) {
      throw new ApiError(400, "Invalid category image URL (must be HTTPS)");
    }
    updates.image = body.image.trim();
  }
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") {
      throw new ApiError(400, "isActive must be a boolean");
    }
    updates.isActive = body.isActive;
  }

  if (Object.keys(updates).length === 0) {
    throw new ApiError(400, "No valid category fields provided");
  }

  try {
    const updated = await col.findOneAndUpdate(
      { _id },
      { $set: updates },
      { returnDocument: "after" }
    );
    if (!updated) {
      throw new ApiError(404, "Category not found");
    }
    return updated;
  } catch (err) {
    if (err?.code === 11000) {
      throw new ApiError(409, "A category with this name already exists");
    }
    throw err;
  }
}

export async function deleteCategory(id) {
  const _id = toObjectId(id, "categoryId");
  const listingsCol = getCollection(COLLECTIONS.LISTINGS);
  const categoriesCol = getCollection(COLLECTIONS.CATEGORIES);

  const attachedCount = await listingsCol.countDocuments({ categoryId: _id });
  if (attachedCount > 0) {
    throw new ApiError(
      409,
      `Cannot delete category because ${attachedCount} listing(s) still reference it`
    );
  }

  const result = await categoriesCol.deleteOne({ _id });
  if (result.deletedCount === 0) {
    throw new ApiError(404, "Category not found");
  }
  return { deletedId: _id };
}
