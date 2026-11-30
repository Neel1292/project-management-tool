import type { RequestHandler } from "express";

import { config } from "../config";

/**
 * Minimal CORS for the browser dev server.
 *
 * Hand-rolled rather than pulled from a dependency so the runtime surface stays
 * at `express`. The allowlist comes from `CORS_ORIGINS`; credentialed requests
 * are not used (auth is a bearer token, not a cookie), so `*` semantics never
 * need to be approximated.
 */
export const cors: RequestHandler = (req, res, next) => {
  const origin = req.get("origin");

  if (origin && config.corsOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    // Tells caches the response varies by origin, not just by request URL.
    res.setHeader("Vary", "Origin");
  }

  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization",
    );
    res.setHeader("Access-Control-Max-Age", "600");
    res.status(204).end();
    return;
  }

  next();
};