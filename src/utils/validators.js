import { ObjectId } from "mongodb";
import { ApiError } from "./ApiError.js";

/**
 * Parse and validate a MongoDB ObjectId string.
 */
export function toObjectId(id, fieldName = "id") {
  if (!id || !ObjectId.isValid(String(id))) {
    throw new ApiError(400, `Invalid ${fieldName} format`);
  }
  return new ObjectId(String(id));
}

/**
 * Validate positive pagination parameters.
 */
export function parsePagination(query, defaultLimit = 12, maxLimit = 50) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const rawLimit = Number.parseInt(query.limit, 10) || defaultLimit;
  const limit = Math.min(maxLimit, Math.max(1, rawLimit));
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

/**
 * Validate a strict HTTPS image URL (rejects Base64 data URIs and insecure http:// URLs).
 */
export function isValidHttpsImageUrl(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || /^data:/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Validate an HTTP/HTTPS URL or safe data URL for uploaded private verification documents.
 */
export function isValidUrlOrDataImage(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  if (value.startsWith("https://") || value.startsWith("http://")) {
    try {
      new URL(value);
      return true;
    } catch {
      return false;
    }
  }
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value);
}

export function isValidDocumentRef(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  if (isValidUrlOrDataImage(value)) return true;
  return /^data:application\/pdf;base64,[A-Za-z0-9+/=]+$/i.test(value);
}
