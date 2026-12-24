import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { connectDB, redactMongoUri } from "../src/config/db.js";

describe("MongoDB Configuration & Connection Validation", () => {
  it("redacts credentials from MongoDB URIs in error messages", () => {
    const raw = "failed connecting to mongodb+srv://adminUser:superSecret123@cluster0.mongodb.net/db";
    const safe = redactMongoUri(raw);
    assert.equal(safe.includes("superSecret123"), false);
    assert.equal(safe.includes("adminUser"), false);
    assert.ok(safe.includes("mongodb+srv://***:***@cluster0.mongodb.net/db"));
  });

  it("rejects empty or invalid MongoDB URI schemes cleanly", async () => {
    await assert.rejects(() => connectDB("", "bechedaw_db"), /MONGODB_URI is not configured/);
    await assert.rejects(
      () => connectDB("http://localhost:27017", "bechedaw_db"),
      /Invalid MONGODB_URI format/
    );
    await assert.rejects(
      () => connectDB("mongodb+srv://<username>:<password>@<cluster>.mongodb.net", "bechedaw_db"),
      /MONGODB_URI contains placeholder values/
    );
    await assert.rejects(
      () => connectDB("mongodb+srv://user:pass@cluster0.mongodb.net:27017/", "bechedaw_db"),
      /cannot contain a port number/
    );
  });
});
