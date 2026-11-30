import { Router } from "express";

import { AUDIT_ACTIONS } from "../domain/enums";
import { asyncHandler, requireAuth, requirePermission } from "../http/middleware";
import { listOptions } from "../http/pagination";
import { optionalEnum, queryString } from "../http/validate";
import * as audit from "../services/audit";

/**
 * Audit log.
 *
 * Read-only by construction — there is no write route here. Entries are produced
 * by services at the moment a sensitive thing happens, so the trail cannot be
 * edited or back-dated through the API.
 */

export const auditRouter = Router();

auditRouter.use(requireAuth, requirePermission("audit.view"));

auditRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { limit } = listOptions(req);
    res.json(
      await audit.list({
        query: queryString(req.query.query),
        userId: queryString(req.query.userId),
        projectId: queryString(req.query.projectId),
        action: optionalEnum(req.query, "action", AUDIT_ACTIONS),
        from: queryString(req.query.from),
        to: queryString(req.query.to),
        // The UI's "show everything" toggle asks for an unbounded list.
        limit: limit === 0 ? undefined : limit,
      }),
    );
  }),
);

auditRouter.get(
  "/actions",
  asyncHandler((_req, res) => {
    res.json(AUDIT_ACTIONS);
  }),
);