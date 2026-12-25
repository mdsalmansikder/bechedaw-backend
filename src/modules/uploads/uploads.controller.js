import { sendSuccess } from "../../utils/response.js";
import * as uploadsService from "./uploads.service.js";

export async function uploadSingleImage(req, res, next) {
  try {
    const result = await uploadsService.uploadImageToImgBB(req.file);
    return sendSuccess(res, {
      statusCode: 201,
      message: "Image uploaded to ImgBB successfully",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function uploadMultipleImages(req, res, next) {
  try {
    const results = await uploadsService.uploadMultipleImagesToImgBB(req.files);
    return sendSuccess(res, {
      statusCode: 201,
      message: "Images uploaded to ImgBB successfully",
      data: results,
    });
  } catch (err) {
    next(err);
  }
}

export async function validateImageUrl(req, res, next) {
  try {
    const result = await uploadsService.validateRemoteImageUrl(req.body?.url);
    return sendSuccess(res, {
      message: "Valid image URL",
      data: result,
    });
  } catch (err) {
    next(err);
  }
}
