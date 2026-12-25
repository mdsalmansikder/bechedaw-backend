import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";

const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const MIME_EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

let customImgbbUploader = null;

/**
 * Allow automated tests to inject a mock ImgBB uploader.
 */
export function setImgbbUploaderForTesting(uploaderFn) {
  customImgbbUploader = uploaderFn;
}

function hasValidImageMagicBytes(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return true;
  // GIF: 47 49 46 38
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) return true;
  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return true;
  }
  return false;
}

export function validateImageFile(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw new ApiError(400, "No image file provided");
  }
  const mime = String(file.mimetype || "").toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    throw new ApiError(400, "Invalid image type. Only JPEG, PNG, WEBP, and GIF images are allowed.");
  }
  if (file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES) {
    throw new ApiError(400, "Image file size must be 5 MB or smaller.");
  }
  if (!hasValidImageMagicBytes(file.buffer)) {
    throw new ApiError(400, "Uploaded file content is not a valid JPEG, PNG, WEBP, or GIF image.");
  }
}

export async function uploadImageToImgBB(file) {
  validateImageFile(file);

  if (customImgbbUploader) {
    return customImgbbUploader(file);
  }

  const apiKey = env.imgbbApiKey;
  if (!apiKey || apiKey.includes("your_imgbb")) {
    throw new ApiError(503, "Image upload service is not configured (missing IMGBB_API_KEY).");
  }

  const mime = String(file.mimetype || "image/png").toLowerCase();
  const ext = MIME_EXTENSIONS[mime] || "png";
  const safeFilename =
    typeof file.originalname === "string" && file.originalname.trim()
      ? file.originalname.trim()
      : `upload.${ext}`;

  const formData = new FormData();
  formData.append("key", apiKey);
  formData.append("image", new Blob([file.buffer], { type: mime }), safeFilename);

  let res;
  try {
    res = await fetch("https://api.imgbb.com/1/upload", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
      body: formData,
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      throw new ApiError(504, "ImgBB upload timed out. Please try again.");
    }
    throw new ApiError(502, "Unable to reach ImgBB image hosting service.");
  }

  let payload;
  try {
    payload = await res.json();
  } catch {
    throw new ApiError(502, "Invalid response from ImgBB image hosting service.");
  }

  if (!res.ok || !payload?.success) {
    const remoteCode = payload?.error?.code;
    if (remoteCode === 103) {
      throw new ApiError(
        502,
        "ImgBB rejected the upload (HTTP 400, Error 103: You have been forbidden to use this website). This indicates an external ImgBB account, API key, or network/IP restriction."
      );
    }
    const remoteMsg = payload?.error?.message || `ImgBB rejected upload (${res.status})`;
    throw new ApiError(502, `Image upload failed: ${remoteMsg}`);
  }

  const directUrl = payload?.data?.display_url || payload?.data?.url;
  if (typeof directUrl !== "string" || !directUrl.startsWith("https://")) {
    throw new ApiError(502, "ImgBB did not return a valid HTTPS image URL.");
  }

  return {
    url: directUrl,
    displayUrl: payload.data.display_url || directUrl,
    thumbUrl: payload.data.thumb?.url || directUrl,
    deleteUrl: payload.data.delete_url || null,
    width: Number(payload.data.width) || null,
    height: Number(payload.data.height) || null,
  };
}

export async function uploadMultipleImagesToImgBB(files) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new ApiError(400, "No image files provided");
  }
  if (files.length > 8) {
    throw new ApiError(400, "Maximum 8 images can be uploaded at once.");
  }
  for (const file of files) {
    validateImageFile(file);
  }
  return Promise.all(files.map((file) => uploadImageToImgBB(file)));
}

function isPrivateOrLocalHostname(hostname) {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "0.0.0.0" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }
  if (/^10\./.test(lower) || /^192\.168\./.test(lower) || /^172\.(1[6-9]|2\d|3[01])\./.test(lower)) {
    return true;
  }
  return false;
}

export async function validateRemoteImageUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new ApiError(400, "Image URL is required.");
  }
  const trimmed = rawUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiError(400, "Invalid image URL format.");
  }
  if (parsed.protocol !== "https:") {
    throw new ApiError(400, "Manual image URL must use HTTPS (https://).");
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new ApiError(400, "Private or local network image URLs are not allowed.");
  }

  let res;
  try {
    res = await fetch(trimmed, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 405 || res.status === 403) {
      res = await fetch(trimmed, {
        method: "GET",
        headers: { Range: "bytes=0-1023" },
        redirect: "follow",
        signal: AbortSignal.timeout(8000),
      });
    }
  } catch {
    throw new ApiError(400, "Could not reach the provided image URL.");
  }

  if (!res.ok) {
    throw new ApiError(400, `Image URL returned HTTP ${res.status}.`);
  }

  const contentType = String(res.headers.get("content-type") || "").toLowerCase();
  if (!contentType.startsWith("image/")) {
    throw new ApiError(400, "The provided URL does not point to an actual image.");
  }

  return {
    url: trimmed,
    contentType: contentType.split(";")[0].trim(),
  };
}
