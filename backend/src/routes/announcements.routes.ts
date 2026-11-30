import { Router } from "express";

import { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_PRIORITIES } from "../domain/enums";
import { projectOf, userOf } from "../http/context";
import {
  asyncHandler,
  requireAuth,
  requirePermission,
  requireProjectAccess,
} from "../http/middleware";
import {
  body,
  LIMITS,
  optionalBoolean,
  optionalEnum,
  optionalString,
  pathParam,
  queryBoolean,
  requireEnum,
  requireString,
} from "../http/validate";
import * as announcements from "../services/announcements";

/**
 * Announcements.
 *
 * Project feeds live under `/projects/:projectId/announcements`; organization
 * notices live at the top level. The project *create* route is project-scoped
 * even for organization audience so the caller still proves access to the
 * surface they are posting from.
 */

/** Organization-wide announcements. */
export const announcementsRouter = Router();

announcementsRouter.use(requireAuth);

announcementsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json(
      await announcements.listOrganization(queryBoolean(req.query.includeArchived) ?? false),
    );
  }),
);

announcementsRouter.patch(
  "/:announcementId",
  requirePermission("announcement.edit"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.json(
      await announcements.update(
        userOf(req),
        pathParam(req.params.announcementId, "announcementId"),
        {
          title: optionalString(payload, "title", { max: LIMITS.short }),
          content:
            typeof payload.content === "string" ? payload.content : undefined,
          priority: optionalEnum(payload, "priority", ANNOUNCEMENT_PRIORITIES),
          pinned: optionalBoolean(payload, "pinned"),
          archived: optionalBoolean(payload, "archived"),
        },
      ),
    );
  }),
);

announcementsRouter.delete(
  "/:announcementId",
  requirePermission("announcement.delete"),
  asyncHandler(async (req, res) => {
    await announcements.remove(
      userOf(req),
      pathParam(req.params.announcementId, "announcementId"),
    );
    res.status(204).end();
  }),
);

/** Per-project announcement feed. */
export const projectAnnouncementsRouter = Router({ mergeParams: true });

projectAnnouncementsRouter.use(requireAuth);

projectAnnouncementsRouter.get(
  "/",
  requireProjectAccess("project.view"),
  asyncHandler(async (req, res) => {
    res.json(
      await announcements.listByProject(
        projectOf(req).project.id,
        queryBoolean(req.query.includeArchived) ?? false,
      ),
    );
  }),
);

projectAnnouncementsRouter.post(
  "/",
  // `announcement.create` is an organization capability, and the project guard
  // falls back to the org role when there is no project assignment — so this
  // single check covers both org-wide and project-scoped posting.
  requireProjectAccess("announcement.create"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const audience = requireEnum(payload, "audience", ANNOUNCEMENT_AUDIENCES);

    const announcement = await announcements.create(userOf(req), {
      title: requireString(payload, "title", { max: LIMITS.short }),
      content: requireString(payload, "content", { max: LIMITS.text }),
      audience,
      projectId:
        audience === "project"
          ? (optionalString(payload, "projectId") ?? projectOf(req).project.id)
          : undefined,
      priority: optionalEnum(payload, "priority", ANNOUNCEMENT_PRIORITIES),
    });

    res.status(201).json(announcement);
  }),
);