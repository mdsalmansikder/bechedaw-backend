import { sanitizeInput } from "../utils/sanitize.js";
import { ApiError } from "../utils/ApiError.js";

/**
 * Sanitize incoming body and query objects to strip NoSQL operators.
 */
export function sanitizeRequest(req, _res, next) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    req.body = sanitizeInput(req.body);
  }
  if (req.query && typeof req.query === "object") {
    const cleanQuery = sanitizeInput(req.query);
    Object.keys(req.query).forEach((k) => {
      if (!(k in cleanQuery)) {
        delete req.query[k];
      } else {
        req.query[k] = cleanQuery[k];
      }
    });
  }
  next();
}

/**
 * Optional per-route body/query validator middleware.
 */
export function validateRequest(validatorFn) {
  return (req, _res, next) => {
    try {
      const errors = validatorFn(req);
      if (Array.isArray(errors) && errors.length > 0) {
        throw new ApiError(400, "Validation failed", errors);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
