import { createRemoteJWKSet, jwtVerify } from "jose";
import { env } from "../config/env.js";
import { COLLECTIONS, getCollection } from "../config/db.js";
import { ApiError } from "../utils/ApiError.js";
import { sanitizeUserProfile } from "../utils/sanitize.js";
import { isValidHttpsImageUrl } from "../utils/validators.js";

let remoteJWKS = null;
let customVerifier = null;

function getJWKS() {
  if (!remoteJWKS) {
    const jwksUrl = new URL(`${env.betterAuthUrl}/api/auth/jwks`);
    remoteJWKS = createRemoteJWKSet(jwksUrl);
  }
  return remoteJWKS;
}

/**
 * Allow automated tests to inject a local JWKS/verifier without hitting a live Next.js server.
 */
export function setJwtVerifierForTesting(verifierFn) {
  customVerifier = verifierFn;
}

export async function verifyBetterAuthJwt(token) {
  if (customVerifier) {
    return customVerifier(token);
  }
  const { payload } = await jwtVerify(token, getJWKS(), {
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
    requiredClaims: ["exp", "sub"],
  });
  return payload;
}

async function resolveMarketplaceUser(payload) {
  const authUserId = payload.sub || payload.id;
  const email = typeof payload.email === "string" ? payload.email.toLowerCase().trim() : null;

  if (!authUserId && !email) {
    throw new ApiError(401, "Invalid token claims: missing subject and email");
  }

  const usersCol = getCollection(COLLECTIONS.USERS);
  const query = authUserId && email
    ? { $or: [{ authUserId }, { email }] }
    : authUserId
      ? { authUserId }
      : { email };

  let user = await usersCol.findOne(query);

  if (!user && email) {
    const now = new Date();
    const initialRole = payload.role === "seller" ? "seller" : "user";
    const newUserDoc = {
      ...(authUserId ? { authUserId } : {}),
      name: typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : email.split("@")[0],
      email,
      profileImage: isValidHttpsImageUrl(payload.image) ? payload.image.trim() : "",
      phone: "",
      address: "",
      role: initialRole,
      sellerStatus: initialRole === "seller" ? "pending" : null,
      businessName: "",
      businessDescription: "",
      isBanned: false,
      wishlist: [],
      createdAt: now,
      updatedAt: now,
    };

    try {
      const result = await usersCol.insertOne(newUserDoc);
      user = { ...newUserDoc, _id: result.insertedId };
    } catch (err) {
      if (err?.code === 11000) {
        user = await usersCol.findOne({ email });
      } else {
        throw err;
      }
    }
  } else if (user && authUserId && !user.authUserId) {
    await usersCol.updateOne(
      { _id: user._id },
      { $set: { authUserId, updatedAt: new Date() } }
    );
    user.authUserId = authUserId;
  }

  if (!user) {
    throw new ApiError(401, "Authenticated user profile could not be resolved");
  }

  if (typeof user.role === "string") {
    user.role = user.role.trim().toLowerCase();
  }

  return sanitizeUserProfile(user);
}

function extractBearerToken(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token || null;
}

/**
 * Mandatory JWT verification middleware.
 */
export async function verifyToken(req, _res, next) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new ApiError(401, "Authentication required: missing Bearer token");
    }

    let payload;
    try {
      payload = await verifyBetterAuthJwt(token);
    } catch (err) {
      if (env.nodeEnv === "development") {
        console.warn("[Auth] JWT verification failed:", err?.code || err?.message || "unknown error");
      }
      throw new ApiError(401, "Invalid or expired authentication token");
    }

    const user = await resolveMarketplaceUser(payload);
    req.auth = payload;
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Optional JWT verification for public endpoints that show extra data when authenticated.
 */
export async function optionalVerifyToken(req, _res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    return next();
  }
  try {
    const payload = await verifyBetterAuthJwt(token);
    req.auth = payload;
    req.user = await resolveMarketplaceUser(payload);
  } catch {
    // Ignore invalid optional tokens on public endpoints
  }
  return next();
}
