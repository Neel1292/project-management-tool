import type { Request } from "express";

import type {
  Project,
  ProjectRoleAssignment,
  User,
} from "@frontend/lib/types";
import type { AuthSession } from "../database/types";

/**
 * Request-scoped context.
 *
 * Handlers never reach for the session store directly: `requireAuth` and
 * `requireProjectAccess` populate these fields, and handlers read them through
 * the typed getters below. That keeps "who is acting and on what" explicit at
 * every entry point and makes authorization decisions auditable in one place.
 */

export interface AuthContext {
  user: User;
  session: AuthSession;
}

export interface ProjectContext extends AuthContext {
  project: Project;
  /** Absent when the actor has no explicit project role (e.g. an org admin). */
  assignment?: ProjectRoleAssignment;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
      projectContext?: ProjectContext;
    }
  }
}

/** Actor for the current request. Throws if the route forgot `requireAuth`. */
export function actorOf(req: Request): AuthContext {
  if (!req.auth) {
    throw new Error(
      "actorOf() called on a route without requireAuth — this is a wiring bug.",
    );
  }
  return req.auth;
}

/** Resolved project for the current request. Throws if the route is unscoped. */
export function projectOf(req: Request): ProjectContext {
  if (!req.projectContext) {
    throw new Error(
      "projectOf() called on a route without requireProjectAccess — this is a wiring bug.",
    );
  }
  return req.projectContext;
}

/** Convenience for the very common "acting user" case. */
export function userOf(req: Request): User {
  return actorOf(req).user;
}