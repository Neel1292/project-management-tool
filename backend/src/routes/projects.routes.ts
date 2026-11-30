import { Router } from "express";

import { PROJECT_STATUSES } from "../domain/enums";
import { projectOf, userOf } from "../http/context";
import {
  asyncHandler,
  requireAuth,
  requirePermission,
  requireProjectAccess,
} from "../http/middleware";
import { applyList, listOptions } from "../http/pagination";
import {
  body,
  LIMITS,
  optionalEnum,
  optionalIsoDate,
  optionalString,
  pathParam,
  requireString,
} from "../http/validate";
import * as projects from "../services/projects";

/**
 * Projects.
 *
 * Visibility is resolved by the service (it honours both org and project
 * roles), while *mutations* are gated by the project guard so a member without
 * `project.edit` on that specific project is rejected even if their org role
 * would otherwise allow it.
 */

export const projectsRouter = Router();

projectsRouter.use(requireAuth);

projectsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const status = optionalEnum(req.query, "status", PROJECT_STATUSES);
    const list = applyList(
      await projects.list(userOf(req), status),
      listOptions(req),
    );
    res.json(list);
  }),
);

projectsRouter.post(
  "/",
  requirePermission("project.create"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const project = await projects.create(userOf(req), {
      name: requireString(payload, "name", { max: LIMITS.short }),
      key: optionalString(payload, "key", { max: LIMITS.short }),
      description: optionalString(payload, "description", { max: LIMITS.long }),
      status: optionalEnum(payload, "status", PROJECT_STATUSES),
      iconColor: optionalString(payload, "iconColor", { max: LIMITS.short }),
      managerId: optionalString(payload, "managerId"),
      startDate: optionalIsoDate(payload, "startDate"),
      targetDate: optionalIsoDate(payload, "targetDate"),
    });
    res.status(201).json(project);
  }),
);

projectsRouter.get(
  "/:projectId",
  requireProjectAccess("project.view"),
  asyncHandler((req, res) => {
    res.json(projectOf(req).project);
  }),
);

projectsRouter.patch(
  "/:projectId",
  requireProjectAccess("project.edit"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.json(
      await projects.update(userOf(req), projectOf(req).project.id, {
        name: optionalString(payload, "name", { max: LIMITS.short }),
        key: optionalString(payload, "key", { max: LIMITS.short }),
        description: optionalString(payload, "description", { max: LIMITS.long }),
        status: optionalEnum(payload, "status", PROJECT_STATUSES),
        iconColor: optionalString(payload, "iconColor", { max: LIMITS.short }),
        managerId: optionalString(payload, "managerId"),
        startDate: optionalIsoDate(payload, "startDate"),
        targetDate: optionalIsoDate(payload, "targetDate"),
      }),
    );
  }),
);

projectsRouter.delete(
  "/:projectId",
  requireProjectAccess("project.delete"),
  asyncHandler(async (req, res) => {
    await projects.remove(userOf(req), projectOf(req).project.id);
    res.status(204).end();
  }),
);

projectsRouter.get(
  "/:projectId/members",
  requireProjectAccess("project.view"),
  asyncHandler(async (req, res) => {
    res.json(await projects.listMembers(projectOf(req).project.id));
  }),
);

projectsRouter.post(
  "/:projectId/members",
  requireProjectAccess("team.manage"),
  asyncHandler(async (req, res) => {
    const userId = requireString(body(req.body), "userId");
    res.status(201).json(
      await projects.addMember(userOf(req), projectOf(req).project.id, userId),
    );
  }),
);

projectsRouter.delete(
  "/:projectId/members/:userId",
  requireProjectAccess("team.manage"),
  asyncHandler(async (req, res) => {
    res.json(
      await projects.removeMember(
        userOf(req),
        projectOf(req).project.id,
        pathParam(req.params.userId, "userId"),
      ),
    );
  }),
);

projectsRouter.get(
  "/:projectId/activity",
  requireProjectAccess("project.view"),
  asyncHandler(async (req, res) => {
    const { limit } = listOptions(req);
    res.json(
      await projects.listActivity(
        projectOf(req).project.id,
        limit === 0 ? 50 : limit,
      ),
    );
  }),
);

/** Setup guide is read-only in Phase 21; authoring arrives with documents. */
projectsRouter.get(
  "/:projectId/setup-guide",
  requireProjectAccess("project.view"),
  asyncHandler(async (req, res) => {
    const guide = await projects.setupGuide(projectOf(req).project.id);
    if (!guide) {
      res.json(null);
      return;
    }
    res.json(guide);
  }),
);