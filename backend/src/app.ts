import express, { type Express } from "express";
import helmet from "helmet";

import { config } from "./config";
import { mongoDbName, mongoPing } from "./config/mongo";
import { COLLECTIONS } from "./database/collections";
import { getMeta } from "./database/repositories/appConfig";
import { countWhere } from "./database/repositories/repo";
import { cors } from "./http/cors";
import { errorHandler, notFoundHandler } from "./http/middleware";
import { globalRateLimit } from "./http/rateLimit";
import { apiRouter } from "./routes";

/**
 * Express application assembly.
 *
 * Kept separate from `index.ts` so tests can mount the app without binding a
 * port. Middleware order is deliberate:
 *
 *   headers → cors → json parser → health → /api → 404 → error handler
 *
 * The error handler must be registered last so it can catch throws from every
 * router above it.
 */

/**
 * Content-Security-Policy.
 *
 * Two policies, because one cannot serve both cases:
 *
 * - **Production** is strict. `default-src 'none'` plus an explicit allowlist
 *   means an injected script has nowhere to run and nowhere to send data.
 * - **Development** is relaxed in exactly two ways, both because Next's dev
 *   server needs them: `'unsafe-eval'` and `'unsafe-inline'` for the HMR
 *   runtime, and `ws:` for the hot-reload socket.
 *
 * The API serves JSON, so `frame-ancestors 'none'` and `object-src 'none'` apply
 * everywhere. Note this policy governs the **API's own responses**; headers for
 * the Next.js documents themselves are configured in `next.config`.
 */
function contentSecurityPolicy(): string {
  const connect = ["'self'", "https:"].join(" ");

  if (config.isProduction) {
    return [
      "default-src 'none'",
      `connect-src ${connect}`,
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join("; ");
  }

  return [
    "default-src 'self'",
    `connect-src ${connect} ws: wss:`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "script-src 'self' 'unsafe-eval' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
  ].join("; ");
}

export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          "default-src": ["'none'"],
          "connect-src": ["'self'", "https:"].concat(
            config.isProduction ? [] : ["ws:", "wss:"],
          ),
          "frame-ancestors": ["'none'"],
          "object-src": ["'none'"],
          "base-uri": config.isProduction ? ["'none'"] : ["'self'"],
          "form-action": config.isProduction ? ["'none'"] : ["'self'"],
          ...(config.isProduction
            ? {}
            : {
                "script-src": ["'self'", "'unsafe-eval'", "'unsafe-inline'"],
                "style-src": ["'self'", "'unsafe-inline'"],
                "img-src": ["'self'", "data:", "blob:"],
              }),
        },
      },
      // HSTS is meaningless over plain HTTP and is actively confusing in local
      // development, where a browser would then refuse to talk to localhost.
      hsts: config.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  /**
   * Permissions-Policy.
   *
   * Set directly rather than through helmet because helmet v8 dropped it from
   * its defaults. The API serves JSON and genuinely needs none of these
   * capabilities, so denying them is accurate, not merely cautious.
   */
  const permissionsPolicy = [
    "camera=()",
    "microphone=()",
    "geolocation=()",
    "payment=()",
    "usb=()",
    "interest-cohort=()",
  ].join(", ");

  // Exposed as its own header too, so a client (or a test) can read the exact
  // policy without parsing helmet's defaults.
  app.use((_req, res, next) => {
    res.setHeader("Content-Security-Policy", contentSecurityPolicy());
    res.setHeader("Permissions-Policy", permissionsPolicy);
    next();
  });

  app.use(cors);
  app.use((req, res, next) => {
    if (process.env.WORKSPHERE_DEBUG_ROUTES !== "1") return next();
    res.on("finish", () => {
      console.log(`[route] ${res.statusCode} ${req.method} ${req.originalUrl}`);
    });
    next();
  });
  app.use(express.json({ limit: "1mb" }));

  /**
   * Health / readiness.
   *
   * Counts come from the database (one `countDocuments` per counter) rather
   * than from in-memory arrays — Phase 6 removed the in-memory snapshot, so
   * this is now the same source of truth every API response uses.
   */
  app.get("/api/health", async (_req, res) => {
    const [meta, users, projects, tasks, reachable] = await Promise.all([
      getMeta(),
      countWhere(COLLECTIONS.users),
      countWhere(COLLECTIONS.projects),
      countWhere(COLLECTIONS.tasks),
      mongoPing(),
    ]);
    res.json({
      status: "ok",
      version: 1,
      env: config.nodeEnv,
      seededAt: meta.seededAt,
      counts: {
        users,
        projects,
        tasks,
      },
      backend: {
        // MongoDB is the only datastore as of Phase 6 — `reachable` tells an
        // operator whether the connection behind that claim is live.
        type: "mongodb",
        db: mongoDbName(),
        reachable,
      },
    });
  });

  /**
   * Broad backstop for everything else.
   *
   * Mounted **after** `/health` on purpose: orchestrators poll that endpoint
   * constantly, and a health check must never be able to rate-limit itself out.
   * The tighter per-route limiters live in the routers themselves.
   */
  app.use("/api", globalRateLimit, apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}