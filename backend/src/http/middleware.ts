import type { NextFunction, Request, RequestHandler, Response } from "express";

import type { PermissionAction } from "@frontend/lib/types";
import { can } from "../domain/access";
import { assignmentFor, findProject, findTask } from "../domain/scope";
import { ApiError, notFound, forbidden, unauthenticated } from "./errors";
import type { ProjectContext } from "./context";
import { resolveSession } from "../services/auth";
import { getPermissionMatrix } from "../database/repositories/appConfig";

/**
 * Cross-cutting request middleware.
 *
 * Authorization is expressed declaratively here rather than as `if (!allowed)`
 * branches inside every service, so each route declares its requirement in one
 * readable spot and the enforcement story stays auditable in one file.
 *
 * The guards are `async` since Phase 6 — resolving a session or a permission
 * matrix is a database read — and are wrapped in `asyncHandler` so a rejected
 * promise reaches the Express error pipeline instead of becoming an unhandled
 * rejection.
 */

/**
 * Wraps an async handler so rejected promises reach the Express error pipeline.
 * Express 4 does not await handlers; without this every `throw` in a service
 * would surface as an unhandled rejection instead of a 4xx response.
 *
 * It works for middleware too: the wrapped function may call `next()` itself
 * (the normal path) and still have its exceptions routed to `next(error)`.
 */
export function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => unknown,
): RequestHandler {
  return (req, res, next) => {
    try {
      void Promise.resolve(handler(req, res, next)).catch(next);
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Requires a valid bearer token. Tokens are compared against stored SHA-256
 * digests by `resolveSession`, so the raw token is never persisted.
 */
export const requireAuth: RequestHandler = asyncHandler(
  async (req, _res, next) => {
    const header = req.get("authorization") ?? "";
    const [scheme, token] = header.split(" ");

    if (!token || scheme.toLowerCase() !== "bearer") {
      next(unauthenticated());
      return;
    }

    const session = await resolveSession(token.trim());
    if (!session) {
      next(unauthenticated("Your session has expired. Sign in again."));
      return;
    }

    req.auth = session;
    next();
  },
);

/**
 * Organization-level guard. Use for capabilities that are not project-scoped
 * (security policy, audit trail, role templates, global integrations).
 */
export function requirePermission(action: PermissionAction): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    if (!req.auth) {
      next(unauthenticated());
      return;
    }
    const matrix = await getPermissionMatrix();
    const allowed = can(matrix, req.auth.user, action);
    if (!allowed) {
      next(forbidden());
      return;
    }
    next();
  });
}

/** Passes when the actor holds *any* of the listed actions. */
export function requireAnyPermission(
  actions: readonly PermissionAction[],
): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    if (!req.auth) {
      next(unauthenticated());
      return;
    }
    const matrix = await getPermissionMatrix();
    const allowed = actions.some((action) =>
      can(matrix, req.auth!.user, action),
    );
    if (!allowed) {
      next(forbidden());
      return;
    }
    next();
  });
}

/**
 * Shared project evaluation for the two project-shaped guards.
 *
 * A missing project is a 404 so callers cannot probe existence with permission
 * errors; a real denial is 403. Returns the populated context or throws.
 */
async function evaluateProject(
  req: Request,
  projectId: string,
  action: PermissionAction,
): Promise<ProjectContext> {
  const project = await findProject(projectId);

  const [assignment, matrix] = await Promise.all([
    assignmentFor(project.id, req.auth!.user.id),
    getPermissionMatrix(),
  ]);
  if (!can(matrix, req.auth!.user, action, assignment)) {
    throw forbidden();
  }

  return { ...req.auth!, project, assignment };
}

/**
 * Project-scoped guard for routes addressed by `:projectId`
 * (`/api/projects/:projectId/tasks`).
 */
export function requireProjectAccess(action: PermissionAction): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    if (!req.auth) {
      next(unauthenticated());
      return;
    }

    const projectId = req.params.projectId;
    if (typeof projectId !== "string" || projectId.trim() === "") {
      next(notFound("Project not found."));
      return;
    }

    // `evaluateProject` throws notFound/forbidden; `asyncHandler` routes the
    // rejection to the error pipeline, which answers 404/403.
    req.projectContext = await evaluateProject(req, projectId, action);
    next();
  });
}

/**
 * Project-scoped guard for routes addressed by `:taskId`.
 *
 * Resolves the task to its owning project and then applies the exact same
 * evaluation as `requireProjectAccess`, so a task is never more or less
 * protected than the board it lives on.
 */
export function requireTaskAccess(action: PermissionAction): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    if (!req.auth) {
      next(unauthenticated());
      return;
    }

    const taskId = req.params.taskId;
    if (typeof taskId !== "string" || taskId.trim() === "") {
      next(notFound("Task not found."));
      return;
    }

    // `findTask` throws 404 when the task does not exist; `evaluateProject`
    // throws notFound/forbidden. `asyncHandler` routes either to the error
    // pipeline, which answers with the matching status.
    const task = await findTask(taskId);
    req.projectContext = await evaluateProject(req, task.projectId, action);
    next();
  });
}

/**
 * Terminal handler for unmatched routes. Registered after every router so an
 * unknown path returns the same `{ error }` shape as every other failure.
 */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(notFound(`No route matches ${req.method} ${req.path}.`));
};

/**
 * Recognises an error thrown by the body parser (or any library) that already
 * carries a 4xx status and a safe message.
 *
 * Returns `undefined` for genuine faults, which must stay 500.
 */
function clientErrorStatus(
  error: unknown,
): { status: number; message: string } | undefined {
  if (typeof error !== "object" || error === null) return undefined;

  const candidate = error as { status?: unknown; statusCode?: unknown; type?: unknown };
  const status = Number(candidate.status ?? candidate.statusCode);
  if (!Number.isInteger(status) || status < 400 || status > 499) return undefined;

  // Only trust the message for known body-parser failures. Anything else in the
  // 4xx range could carry internal detail we should not echo back.
  const knownParserType =
    typeof candidate.type === "string" && candidate.type.startsWith("entity.");
  const message = knownParserType
    ? "Request body could not be read as JSON."
    : "The request could not be processed.";

  return { status, message };
}

/**
 * Maps thrown errors onto the API's uniform `{ error, code }` envelope.
 *
 * `ApiError`s carry an intentional status; anything else is an unexpected fault
 * and is logged with a reference id so the client never sees internals.
 */
export const errorHandler = (
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof ApiError) {
    res.status(error.status).json({
      error: error.message,
      code: error.code,
      ...(error.details === undefined ? {} : { details: error.details }),
    });
    return;
  }

  /**
   * `express.json()` rejects malformed or oversized bodies before any route
   * runs. It sets `status` itself, so without this branch a client sending
   * invalid JSON would receive a 500 "something went wrong" — telling them to
   * retry a request that can never succeed.
   */
  const clientStatus = clientErrorStatus(error);
  if (clientStatus) {
    res.status(clientStatus.status).json({
      error: clientStatus.message,
      code: "bad_request",
    });
    return;
  }

  const reference = Math.random().toString(36).slice(0, 10);
  console.error(`[api] unhandled error ref=${reference}`, error);
  res.status(500).json({
    error: "Something went wrong. Please try again.",
    code: "internal_error",
    reference,
  });
};
