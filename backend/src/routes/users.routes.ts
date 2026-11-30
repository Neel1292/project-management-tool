import { Router } from "express";

import { ORG_ROLES } from "../domain/enums";
import { userOf } from "../http/context";
import { asyncHandler, requireAuth, requireAnyPermission } from "../http/middleware";
import { pathParam, body, requireEnum } from "../http/validate";
import * as users from "../services/users";

/**
 * Organization directory.
 *
 * Reads are available to any signed-in member; changing a role needs
 * `team.manage` or `role.manage`, declared once here rather than repeated in
 * the service.
 *
 * **Exemplar route for the Phase 6 conversion:** handlers are already wrapped
 * in `asyncHandler`, so the only change is `await`ing the service call (every
 * service function is `async` now that the datastore is MongoDB). Validation,
 * guards and response shapes are untouched.
 */

export const usersRouter = Router();

usersRouter.use(requireAuth);

usersRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json(await users.list());
  }),
);

usersRouter.get(
  "/:userId",
  asyncHandler(async (req, res) => {
    res.json(await users.getById(pathParam(req.params.userId, "userId")));
  }),
);

usersRouter.patch(
  "/:userId/org-role",
  requireAnyPermission(["team.manage", "role.manage"]),
  asyncHandler(async (req, res) => {
    const orgRole = requireEnum(body(req.body), "orgRole", ORG_ROLES);
    res.json(
      await users.updateOrgRole(
        userOf(req),
        pathParam(req.params.userId, "userId"),
        orgRole,
      ),
    );
  }),
);
