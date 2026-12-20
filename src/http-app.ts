import cors from "cors";
import express from "express";
import { getAllowedOrigins } from "./config/cors";
import { requireTrustedBrowserOrigin } from "./middlewares/trusted-origin";
import cookieParser from "cookie-parser";
import { apiErrorHandler } from "./middlewares/api-error";
import { setupRoutes } from "./routes";
import { createAbuseProtection } from "./middlewares/abuse-protection";

export function createApp() {
  const app = express();
  app.set("x-powered-by", false);
  // No implicit trust in client-controlled forwarded headers.
  app.set("trust proxy", false);

  // MIDDLEWARE
  const allowedOrigins = getAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS);
  app.use(
    cors({
      origin: (origin, callback) =>
        callback(null, !origin || allowedOrigins.has(origin)),
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      credentials: true,
      allowedHeaders: ["Content-Type", "X-CSRF-Token"],
    })
  );
  app.use(requireTrustedBrowserOrigin);
  createAbuseProtection().install(app);
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  // ROUTES
  setupRoutes(app);
  app.use(apiErrorHandler);
  return app;
}
