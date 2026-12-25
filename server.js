import { env, validateEnv } from "./src/config/env.js";
import { closeDB, connectDB } from "./src/config/db.js";
import { ensureDefaultProducts } from "./src/config/seedDefaultProducts.js";
import { createApp } from "./src/app.js";

async function startServer() {
  validateEnv();
  const db = await connectDB();
  await ensureDefaultProducts(db);

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`Bechedaw.com backend listening on port ${env.port} (${env.nodeEnv})`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await closeDB();
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
