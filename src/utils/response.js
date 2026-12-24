/**
 * Send consistent success responses matching docs/API-CONTRACT.md.
 */
export function sendSuccess(res, { statusCode = 200, message = "Operation successful", data = {}, meta } = {}) {
  const payload = {
    success: true,
    message,
    data,
  };
  if (meta !== undefined) {
    payload.meta = meta;
  }
  return res.status(statusCode).json(payload);
}

/**
 * Build standard pagination metadata.
 */
export function buildPaginationMeta(totalItems, page, limit) {
  const totalPages = Math.max(1, Math.ceil(totalItems / limit));
  return {
    totalItems,
    currentPage: page,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}
