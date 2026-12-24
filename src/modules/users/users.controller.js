import { sendSuccess } from "../../utils/response.js";
import * as usersService from "./users.service.js";

export async function getMe(req, res, next) {
  try {
    const user = await usersService.getUserProfile(req.user._id);
    return sendSuccess(res, {
      message: "Profile fetched successfully",
      data: user,
    });
  } catch (err) {
    next(err);
  }
}

export async function updateMe(req, res, next) {
  try {
    const user = await usersService.updateUserProfile(req.user, req.body);
    return sendSuccess(res, {
      message: "Profile updated successfully",
      data: user,
    });
  } catch (err) {
    next(err);
  }
}

export async function listUsers(req, res, next) {
  try {
    const { items, meta } = await usersService.listUsers(req.query);
    return sendSuccess(res, {
      message: "Users fetched successfully",
      data: items,
      meta,
    });
  } catch (err) {
    next(err);
  }
}

export async function getUserById(req, res, next) {
  try {
    const details = await usersService.getAdminUserDetails(req.params.id);
    return sendSuccess(res, {
      message: "User details fetched successfully",
      data: details,
    });
  } catch (err) {
    next(err);
  }
}

export async function banUser(req, res, next) {
  try {
    const user = await usersService.setBanStatus(req.user._id, req.params.id, req.body.isBanned);
    return sendSuccess(res, {
      message: req.body.isBanned ? "User banned successfully" : "User unbanned successfully",
      data: user,
    });
  } catch (err) {
    next(err);
  }
}

export async function promoteUser(req, res, next) {
  try {
    const user = await usersService.promoteUserToSeller(req.params.id);
    return sendSuccess(res, {
      message: "User promoted to approved seller",
      data: user,
    });
  } catch (err) {
    next(err);
  }
}
