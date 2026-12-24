import dotenv from "dotenv";

dotenv.config();

const parseOrigins = (value) =>
  (value || "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  mongodbUri: process.env.MONGODB_URI || "",
  dbName: process.env.DB_NAME || "bechedaw_db",
  clientUrls: parseOrigins(process.env.CLIENT_URL),
  betterAuthUrl: (process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/+$/, ""),
  jwtIssuer: process.env.JWT_ISSUER || process.env.BETTER_AUTH_URL || "http://localhost:3000",
  jwtAudience: process.env.JWT_AUDIENCE || process.env.BETTER_AUTH_URL || "http://localhost:3000",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
  paymentGateway: process.env.PAYMENT_GATEWAY || "stripe",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
};

export function validateEnv() {
  const required = ["MONGODB_URI"];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0 && env.nodeEnv === "production") {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
}
