import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, SignJWT } from "jose";

import { closeDB, COLLECTIONS, ensureIndexes, setDBForTesting } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { createApp } from "../src/app.js";
import { setJwtVerifierForTesting } from "../src/middleware/verifyToken.js";
import {
  setImgbbUploaderForTesting,
  uploadImageToImgBB,
} from "../src/modules/uploads/uploads.service.js";
import { InMemoryDB } from "./inMemoryDb.js";

// Valid 1x1 transparent PNG bytes
const VALID_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

describe("ImgBB Upload & Image Validation Security Suite", () => {
  let server;
  let baseUrl;
  let buyerToken;
  let sellerToken;

  before(async () => {
    const db = new InMemoryDB();
    setDBForTesting(db);
    await ensureIndexes(db);

    const kp = await generateKeyPair("RS256");
    const jwk = await exportJWK(kp.publicKey);
    jwk.kid = "upload-test-1";
    jwk.alg = "RS256";
    const localJWKS = createLocalJWKSet({ keys: [jwk] });

    setJwtVerifierForTesting(async (token) => {
      const { payload } = await jwtVerify(token, localJWKS, {
        issuer: env.jwtIssuer,
        audience: env.jwtAudience,
        requiredClaims: ["exp", "sub"],
      });
      return payload;
    });

    await db.collection(COLLECTIONS.USERS).insertOne({
      authUserId: "auth-upload-user",
      name: "Upload Tester",
      email: "uploader@bechedaw.test",
      profileImage: "",
      phone: "",
      address: "",
      role: "user",
      sellerStatus: null,
      businessName: "",
      businessDescription: "",
      isBanned: false,
      wishlist: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await db.collection(COLLECTIONS.USERS).insertOne({
      authUserId: "auth-upload-seller",
      name: "Seller Tester",
      email: "sellerupload@bechedaw.test",
      profileImage: "",
      phone: "",
      address: "",
      role: "seller",
      sellerStatus: "approved",
      businessName: "Test Store",
      businessDescription: "Approved test store",
      isBanned: false,
      wishlist: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    buyerToken = await new SignJWT({
      sub: "auth-upload-user",
      email: "uploader@bechedaw.test",
      name: "Upload Tester",
      role: "user",
    })
      .setProtectedHeader({ alg: "RS256", kid: "upload-test-1" })
      .setIssuedAt()
      .setIssuer(env.jwtIssuer)
      .setAudience(env.jwtAudience)
      .setExpirationTime("1h")
      .sign(kp.privateKey);

    sellerToken = await new SignJWT({
      sub: "auth-upload-seller",
      email: "sellerupload@bechedaw.test",
      name: "Seller Tester",
      role: "seller",
    })
      .setProtectedHeader({ alg: "RS256", kid: "upload-test-1" })
      .setIssuedAt()
      .setIssuer(env.jwtIssuer)
      .setAudience(env.jwtAudience)
      .setExpirationTime("1h")
      .sign(kp.privateKey);

    const app = createApp();
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}/api`;
  });

  after(async () => {
    setImgbbUploaderForTesting(null);
    if (server) await new Promise((resolve) => server.close(resolve));
    await closeDB();
  });

  it("rejects unauthenticated image upload requests with 401", async () => {
    const form = new FormData();
    form.append("image", new Blob([VALID_PNG_BUFFER], { type: "image/png" }), "pixel.png");
    const res = await fetch(`${baseUrl}/uploads/image`, { method: "POST", body: form });
    assert.equal(res.status, 401);
  });

  it("rejects non-image file uploads and spoofed MIME types with 400", async () => {
    const form = new FormData();
    form.append("image", new Blob([Buffer.from("not-a-real-image")], { type: "image/png" }), "fake.png");
    const res = await fetch(`${baseUrl}/uploads/image`, {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: form,
    });
    assert.equal(res.status, 400);
  });

  it("returns 503 safely when IMGBB_API_KEY is missing", async () => {
    const prevKey = env.imgbbApiKey;
    env.imgbbApiKey = "";
    setImgbbUploaderForTesting(null);
    try {
      await assert.rejects(
        () =>
          uploadImageToImgBB({
            buffer: VALID_PNG_BUFFER,
            mimetype: "image/png",
            size: VALID_PNG_BUFFER.length,
          }),
        (err) => err.statusCode === 503 && /IMGBB_API_KEY/.test(err.message)
      );
    } finally {
      env.imgbbApiKey = prevKey;
    }
  });

  it("uploads valid image through /api/uploads/image and returns ImgBB HTTPS URL", async () => {
    setImgbbUploaderForTesting(async () => ({
      url: "https://i.ibb.co/test123/pixel.png",
      displayUrl: "https://i.ibb.co/test123/pixel.png",
      thumbUrl: "https://i.ibb.co/test123/pixel.png",
      deleteUrl: null,
      width: 1,
      height: 1,
    }));

    const form = new FormData();
    form.append("image", new Blob([VALID_PNG_BUFFER], { type: "image/png" }), "pixel.png");
    const res = await fetch(`${baseUrl}/uploads/image`, {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: form,
    });
    const json = await res.json();
    assert.equal(res.status, 201);
    assert.equal(json.success, true);
    assert.equal(json.data.url, "https://i.ibb.co/test123/pixel.png");
  });

  it("allows approved sellers to upload multiple product images and blocks normal buyers", async () => {
    setImgbbUploaderForTesting(async () => ({
      url: "https://i.ibb.co/test123/item.png",
      displayUrl: "https://i.ibb.co/test123/item.png",
      thumbUrl: "https://i.ibb.co/test123/item.png",
      deleteUrl: null,
      width: 1,
      height: 1,
    }));

    const buyerForm = new FormData();
    buyerForm.append("images", new Blob([VALID_PNG_BUFFER], { type: "image/png" }), "a.png");
    const buyerRes = await fetch(`${baseUrl}/uploads/images`, {
      method: "POST",
      headers: { Authorization: `Bearer ${buyerToken}` },
      body: buyerForm,
    });
    assert.equal(buyerRes.status, 403);

    const sellerForm = new FormData();
    sellerForm.append("images", new Blob([VALID_PNG_BUFFER], { type: "image/png" }), "a.png");
    sellerForm.append("images", new Blob([VALID_PNG_BUFFER], { type: "image/png" }), "b.png");
    const sellerRes = await fetch(`${baseUrl}/uploads/images`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sellerToken}` },
      body: sellerForm,
    });
    const sellerJson = await sellerRes.json();
    assert.equal(sellerRes.status, 201);
    assert.equal(sellerJson.data.length, 2);
    assert.ok(sellerJson.data[0].url.startsWith("https://i.ibb.co/"));
  });

  it("rejects non-HTTPS and private/local manual image URLs", async () => {
    for (const badUrl of ["http://example.com/a.jpg", "https://localhost/a.jpg", "not-a-url"]) {
      const res = await fetch(`${baseUrl}/uploads/validate-url`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${buyerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: badUrl }),
      });
      assert.equal(res.status, 400);
    }
  });

  it("rejects Base64 data:image URIs on profile updates so no Base64 images enter MongoDB", async () => {
    const res = await fetch(`${baseUrl}/users/me`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${buyerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        profileImage: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      }),
    });
    assert.equal(res.status, 400);
  });
});
