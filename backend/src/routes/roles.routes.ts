import { Router } from "express";

import { PERMISSION_ACTIONS, PERMISSION_GRANTS, ROLE_IDS } from "../domain/enums";
import { userOf } from "../http/context";
import {
  asyncHandler,
  requireAuth,
  requireAnyPermission,
  requirePermission,
} from "../http/middleware";
import {
  body,
  pathParam,
  queryString,
  requireEnum,
  requireString,
} from "../http/validate";
import * as roles from "../services/roles";

/**
 * Role templates and project assignments.
 *
 * Static definitions and labels are readable by anyone who can view roles;
 * mutating a template needs `role.manage`, and assigning roles inside a project
 * needs `team.manage` or `role.manage` — the same pair the mock service used,
 * now enforced rather than merely checked in the UI.
 */

export const rolesRouter = Router();

rolesRouter.use(requireAuth);

/* ------------------------------------------------------- role templates -- */

rolesRouter.get(
  "/",
  requireAnyPermission(["team.manage", "role.manage"]),
  asyncHandler(async (_req, res) => {
    res.json(await roles.listRoles());
  }),
);

rolesRouter.get(
  "/groups",
  requireAnyPermission(["team.manage", "role.manage"]),
  asyncHandler((_req, res) => {
    res.json(roles.getPermissionGroups());
  }),
);

rolesRouter.get(
  "/labels",
  requireAnyPermission(["team.manage", "role.manage"]),
  asyncHandler((_req, res) => {
    res.json(roles.getPermissionLabels());
  }),
);

/** The editable grant matrix behind the `/settings/roles` permission table. */
rolesRouter.get(
  "/matrix",
  requireAnyPermission(["team.manage", "role.manage"]),
  asyncHandler(async (_req, res) => {
    res.json(await roles.getRoleMatrix());
  }),
);

rolesRouter.get(
  "/:roleId/resolve",
  requireAnyPermission(["team.manage", "role.manage"]),
  asyncHandler(async (req, res) => {
    const roleId = requireEnum(
      { roleId: pathParam(req.params.roleId, "roleId") },
      "roleId",
      ROLE_IDS,
    );
    const action = requireEnum(
      { action: queryString(req.query.action) ?? "" },
      "action",
      PERMISSION_ACTIONS,
    );
    res.json({
      roleId,
      action,
      effective: await roles.resolveEffective(roleId, action),
    });
  }),
);

rolesRouter.patch(
  "/:roleId/permissions",
  requirePermission("role.manage"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const roleId = requireEnum(
      { roleId: pathParam(req.params.roleId, "roleId") },
      "roleId",
      ROLE_IDS,
    );
    const action = requireEnum(payload, "action", PERMISSION_ACTIONS);
    const grant = requireEnum(payload, "grant", PERMISSION_GRANTS);

    await roles.updateRolePermission(userOf(req), roleId, action, grant);
    res.json({ ok: true, roleId, action, grant });
  }),
);

/* --------------------------------------------------- project assignments -- */

rolesRouter.get(
  "/projects/:projectId",
  requirePermission("team.manage"),
  asyncHandler(async (req, res) => {
    res.json(
      await roles.listProjectAssignments(pathParam(req.params.projectId, "projectId")),
    );
  }),
);

/** Upsert — creates the assignment when the member has none yet. */
rolesRouter.put(
  "/projects/:projectId",
  requireAnyPermission(["team.manage", "role.manage"]),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.json(
      await roles.setProjectRole(userOf(req), {
        projectId: pathParam(req.params.projectId, "projectId"),
        userId: requireString(payload, "userId"),
        roleId: requireEnum(payload, "roleId", ROLE_IDS),
      }),
    );
  }),
);

/** Per-action override. Omitting `grant` (or sending null) restores inherit. */
rolesRouter.put(
  "/projects/:projectId/overrides",
  requirePermission("role.manage"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const rawGrant = payload.grant;

    if (rawGrant !== undefined && rawGrant !== null) {
      requireEnum(payload, "grant", PERMISSION_GRANTS);
    }

    res.json(
      await roles.setProjectOverride(userOf(req), {
        projectId: pathParam(req.params.projectId, "projectId"),
        userId: requireString(payload, "userId"),
        action: requireEnum(payload, "action", PERMISSION_ACTIONS),
        grant: (rawGrant ?? null) as typeof PERMISSION_GRANTS[number] | null,
      }),
    );
  }),
);

/** Explains a single decision for the permission inspector. */
rolesRouter.get(
  "/projects/:projectId/:userId/explain",
  requirePermission("role.manage"),
  asyncHandler(async (req, res) => {
    const action = requireEnum(
      { action: queryString(req.query.action) ?? "" },
      "action",
      PERMISSION_ACTIONS,
    );
    res.json(
      await roles.explainProjectPermission(
        pathParam(req.params.projectId, "projectId"),
        pathParam(req.params.userId, "userId"),
        action,
      ),
    );
  }),
);