/**
 * Strip MongoDB operator keys ($-prefixed or dotted keys) recursively to prevent NoSQL injection.
 */
export function sanitizeInput(value) {
  if (Array.isArray(value)) {
    return value.map(sanitizeInput);
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const clean = {};
    for (const [key, val] of Object.entries(value)) {
      if (key.startsWith("$") || key.includes(".")) {
        continue;
      }
      clean[key] = sanitizeInput(val);
    }
    return clean;
  }
  if (typeof value === "string") {
    return value.trim();
  }
  return value;
}

/**
 * Escape special regex characters for safe MongoDB $regex queries.
 */
export function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strip sensitive user fields before returning to clients.
 */
export function sanitizeUserProfile(user) {
  if (!user) return null;
  const { password, ...safeUser } = user;
  return {
    ...safeUser,
    ...(typeof safeUser.role === "string"
      ? { role: safeUser.role.trim().toLowerCase() }
      : {}),
    isBanned: safeUser.isBanned === true,
  };
}
