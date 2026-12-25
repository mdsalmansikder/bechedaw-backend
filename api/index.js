import { validateEnv } from "../src/config/env.js";
import { connectDB } from "../src/config/db.js";
import { ensureDefaultProducts } from "../src/config/seedDefaultProducts.js";
import { createApp } from "../src/app.js";

let appInstance = null;
let initPromise = null;

async function ensureInitialized() {
  if (appInstance) return appInstance;
  if (!initPromise) {
    initPromise = (async () => {
      validateEnv();
      const db = await connectDB();
      try {
        await ensureDefaultProducts(db);
      } catch (seedErr) {
        console.warn("[SeedWarning]", seedErr?.message || "Default product seed skipped");
      }
      appInstance = createApp();
      return appInstance;
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export default async function handler(req, res) {
  const app = await ensureInitialized();
  return app(req, res);
}
