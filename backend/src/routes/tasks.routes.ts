import { Router } from "express";

import { TASK_PRIORITIES, TASK_STATUSES } from "../domain/enums";
import { projectOf, userOf } from "../http/context";
import { badRequest } from "../http/errors";
import {
  asyncHandler,
  requireAuth,
  requireProjectAccess,
  requireTaskAccess,
} from "../http/middleware";
import {
  body,
  LIMITS,
  nullableIsoDate,
  nullableString,
  optionalEnum,
  optionalIsoDate,
  optionalString,
  optionalStringArray,
  pathParam,
  queryString,
  requiredQueryBoolean,
  requireEnum,
  requireString,
} from "../http/validate";
import * as tasks from "../services/tasks";

/**
 * Tasks.
 *
 * Exported as two routers because tasks are reachable both by project (the
 * board) and by id (the detail drawer). Both apply the same guards.
 *
 * Each mutating route owns exactly one permission. Reassignment in particular
 * is split out of the general edit so that granting someone `task.edit` never
 * silently hands them `task.assign`.
 *
 * Handlers `await` the service because every service function is async since
 * Phase 6 (the datastore is MongoDB). They already run inside `asyncHandler`,
 * so a rejection still reaches the error pipeline.
 */

/** Board reads and writes, mounted under `/api/projects/:projectId/tasks`. */
export const projectTasksRouter = Router({ mergeParams: true });

projectTasksRouter.use(requireAuth);

projectTasksRouter.get(
  "/",
  requireProjectAccess("task.view"),
  asyncHandler(async (req, res) => {
    res.json(
      await tasks.listByProject(projectOf(req).project.id, {
        status: optionalEnum(req.query, "status", TASK_STATUSES),
        priority: optionalEnum(req.query, "priority", TASK_PRIORITIES),
        assigneeId: queryString(req.query.assigneeId),
        query: queryString(req.query.query),
      }),
    );
  }),
);

projectTasksRouter.post(
  "/",
  requireProjectAccess("task.create"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const task = await tasks.create(userOf(req), projectOf(req).project.id, {
      title: requireString(payload, "title", { max: LIMITS.short }),
      description: optionalString(payload, "description", { max: LIMITS.long }),
      priority: optionalEnum(payload, "priority", TASK_PRIORITIES),
      assigneeId: optionalString(payload, "assigneeId"),
      status: optionalEnum(payload, "status", TASK_STATUSES),
      dueDate: optionalIsoDate(payload, "dueDate"),
      labels: optionalStringArray(payload, "labels"),
    });
    res.status(201).json(task);
  }),
);

/** Task reads and writes by id, mounted at `/api/tasks`. */
export const tasksRouter = Router();

tasksRouter.use(requireAuth);

/**
 * `/my-work` buckets for `/my-work`. Resolved for the caller — there is no
 * `:userId`, so one member can never read another's private view.
 */
tasksRouter.get(
  "/my-work",
  asyncHandler(async (req, res) => {
    res.json(await tasks.myWork(userOf(req)));
  }),
);

tasksRouter.get(
  "/:taskId",
  requireTaskAccess("task.view"),
  asyncHandler(async (req, res) => {
    res.json(await tasks.get(pathParam(req.params.taskId, "taskId")));
  }),
);

/** Detail edits: content and metadata, but not ownership. */
tasksRouter.patch(
  "/:taskId",
  requireTaskAccess("task.edit"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const taskId = pathParam(req.params.taskId, "taskId");

    res.json(
      await tasks.update(userOf(req), taskId, {
        title: optionalString(payload, "title", { max: LIMITS.short }),
        // Previously a raw `typeof … === "string"` check, which bypassed
        // validation entirely — so this field had no length bound at all.
        description: optionalString(payload, "description", { max: LIMITS.long }),
        priority: optionalEnum(payload, "priority", TASK_PRIORITIES),
        status: optionalEnum(payload, "status", TASK_STATUSES),
        dueDate: nullableIsoDate(payload, "dueDate"),
        labels: optionalStringArray(payload, "labels"),
      }),
    );
  }),
);

/** Ownership changes are their own capability. Send `null` to unassign. */
tasksRouter.patch(
  "/:taskId/assignee",
  requireTaskAccess("task.assign"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    if (!("assigneeId" in payload)) {
      throw badRequest('"assigneeId" is required (use null to unassign).');
    }
    res.json(
      await tasks.update(userOf(req), pathParam(req.params.taskId, "taskId"), {
        assigneeId: nullableString(payload, "assigneeId"),
      }),
    );
  }),
);

/**
 * Board drag-and-drop. Its own route so moving a card can be authorized by
 * `task.move` without loosening the general edit patch.
 */
tasksRouter.patch(
  "/:taskId/status",
  requireTaskAccess("task.move"),
  asyncHandler(async (req, res) => {
    const status = requireEnum(body(req.body), "status", TASK_STATUSES);
    res.json(
      await tasks.updateStatus(
        userOf(req),
        pathParam(req.params.taskId, "taskId"),
        status,
      ),
    );
  }),
);

tasksRouter.delete(
  "/:taskId",
  requireTaskAccess("task.delete"),
  asyncHandler(async (req, res) => {
    await tasks.remove(userOf(req), pathParam(req.params.taskId, "taskId"));
    res.status(204).end();
  }),
);

tasksRouter.post(
  "/:taskId/comments",
  requireTaskAccess("task.edit"),
  asyncHandler(async (req, res) => {
    const comment = requireString(body(req.body), "body", { max: LIMITS.text });
    res.status(201).json(
      await tasks.addComment(
        userOf(req),
        pathParam(req.params.taskId, "taskId"),
        comment,
      ),
    );
  }),
);

tasksRouter.patch(
  "/:taskId/checklist/:itemId",
  requireTaskAccess("task.edit"),
  asyncHandler(async (req, res) => {
    res.json(
      await tasks.setChecklistItem(
        pathParam(req.params.taskId, "taskId"),
        pathParam(req.params.itemId, "itemId"),
        requiredQueryBoolean(req.query.done, "done"),
      ),
    );
  }),
);
