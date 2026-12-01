import type { RequestHandler } from "express";

import type { TenantScope } from "../domain/tenantScope";
import { unauthenticated } from "./errors";
import { asyncHandler } from "./middleware";
import { resolveSessionTenantScope } from "../services/tenantContext";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Populated only by explicit, opt-in tenant authorization middleware. */
      tenantScope?: TenantScope;
    }
  }
}

/**
 * Opt-in guard for NEW tenant-aware routes only.
 *
 * Must follow requireAuth. This is deliberately not installed globally while
 * legacy API services still operate on unscoped data. When T3/T4 routes are
 * converted, they must call this guard and pass tenantOf(req) to repositories.
 */
export const requireTenantScope: RequestHandler = asyncHandler(async (req, _res, next) => {
  if (!req.auth) {
    next(unauthenticated());
    return;
  }
  req.tenantScope = await resolveSessionTenantScope(req.auth.session, req.auth.user.id);
  next();
});

/** Explicitly reject a route wired without the tenant guard. */
export function tenantOf(req: Express.Request): TenantScope {
  if (!req.tenantScope) {
    throw new Error("tenantOf() requires requireTenantScope on this route.");
  }
  return req.tenantScope;
}
