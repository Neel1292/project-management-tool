import { Router } from "express";
import { badRequest } from "../http/errors";

import { authorizeTenantProject, authorizeTenantTask } from "../domain/tenantProjectAuthorization";
import { asyncHandler, requireAuth } from "../http/middleware";
import { requireTenantScope, tenantOf } from "../http/tenantMiddleware";
import { pathParam } from "../http/validate";
import { listOptions } from "../http/pagination";
import { listAuthorizedTenantProjects } from "../services/tenantProjectDirectory";
import { listTenantProjectActivity } from "../services/tenantProjectActivity";
import { listTenantProjectDocuments } from "../services/tenantProjectDocumentDirectory";
import { editTenantProject } from "../services/tenantProjectUpdate";
import { deleteTenantProject } from "../services/tenantProjectDelete";
import { createTenantProject } from "../services/tenantProjectCreate";
import { addTenantProjectMember } from "../services/tenantProjectMemberAdd";
import { listTenantProjectMembers } from "../services/tenantProjectMemberDirectory";
import { removeTenantProjectMember } from "../services/tenantProjectMemberRemove";
import { transferTenantProjectManager } from "../services/tenantProjectManagerTransfer";
import { changeTenantProjectMemberAccess, type TenantMemberAccess } from "../services/tenantProjectMemberAccess";
import { listAuthorizedTenantTasks } from "../services/tenantTaskDirectory";
import { createTenantTask } from "../services/tenantTaskCreate";
import { editTenantTask, moveTenantTask } from "../services/tenantTaskUpdate";
import { deleteTenantTask } from "../services/tenantTaskDelete";
import { assignTenantTask } from "../services/tenantTaskAssignment";
import { addTenantTaskChecklistItem, listTenantTaskChecklist, removeTenantTaskChecklistItem, toggleTenantTaskChecklistItem } from "../services/tenantTaskChecklist";
import { addTenantTaskComment, listTenantTaskComments } from "../services/tenantTaskComments";
import { deleteTenantTaskComment } from "../services/tenantTaskCommentDelete";
import { editTenantTaskComment } from "../services/tenantTaskCommentEdit";
import { PROJECT_STATUSES, TASK_PRIORITIES, TASK_STATUSES } from "../domain/enums";
import { body, LIMITS, nullableString, nullableIsoDate, optionalEnum, optionalIsoDate, optionalString, optionalStringArray, requireEnum, requireString, requiredQueryBoolean } from "../http/validate";

/**
 * Phase T4 opt-in tenant-aware routes. Do not reuse legacy project/task services:
 * their downstream operations are not tenant-scoped yet.
 *
 * A deliberately small response allowlist prevents leaking raw MongoDB project
 * records, including embedded provider connection configuration.
 */
export const tenantReadRouter = Router();
tenantReadRouter.use(requireAuth, requireTenantScope);

tenantReadRouter.get(
  "/projects",
  asyncHandler(async (req, res) => {
    res.json(await listAuthorizedTenantProjects(tenantOf(req), listOptions(req)));
  }),
);

tenantReadRouter.get(
  "/projects/:projectId",
  asyncHandler(async (req, res) => {
    const { project } = await authorizeTenantProject(
      tenantOf(req), pathParam(req.params.projectId, "projectId"), "project.view",
    );
    res.json({
      id: project.id,
      key: project.key,
      name: project.name,
      status: project.status,
    });
  }),
);

tenantReadRouter.get(
  "/tasks",
  asyncHandler(async (req, res) => {
    const projectId = optionalString(req.query, "projectId", { max: 256 });
    res.json(await listAuthorizedTenantTasks(tenantOf(req), listOptions(req), projectId));
  }),
);

tenantReadRouter.post(
  "/projects/:projectId/tasks",
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const projectId = pathParam(req.params.projectId, "projectId");
    const result = await createTenantTask(tenantOf(req), projectId, {
      title: requireString(payload, "title", { max: LIMITS.short }),
      description: optionalString(payload, "description", { max: LIMITS.long }),
      priority: optionalEnum(payload, "priority", TASK_PRIORITIES),
      status: optionalEnum(payload, "status", TASK_STATUSES),
      dueDate: optionalIsoDate(payload, "dueDate"),
      labels: optionalStringArray(payload, "labels"),
    });
    res.status(201).json(result);
  }),
);

tenantReadRouter.get(
  "/tasks/:taskId",
  asyncHandler(async (req, res) => {
    const { task } = await authorizeTenantTask(
      tenantOf(req), pathParam(req.params.taskId, "taskId"), "task.view",
    );
    res.json({
      id: task.id,
      projectId: task.projectId,
      key: task.key,
      title: task.title,
      status: task.status,
    });
  }),
);

/**
 * Content edits and status movements are separate authorization capabilities.
 * The update service rechecks ownership and permissions inside its transaction.
 */
tenantReadRouter.patch(
  "/tasks/:taskId",
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const changes = {
      title: optionalString(payload, "title", { max: LIMITS.short }),
      description: optionalString(payload, "description", { max: LIMITS.long }),
      priority: optionalEnum(payload, "priority", TASK_PRIORITIES),
      dueDate: nullableIsoDate(payload, "dueDate"),
      labels: optionalStringArray(payload, "labels"),
    };
    // A partial edit must not silently succeed without changing a field.
    const specified = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
    res.json(await editTenantTask(tenantOf(req), pathParam(req.params.taskId, "taskId"), specified));
  }),
);

tenantReadRouter.patch(
  "/tasks/:taskId/status",
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.json(await moveTenantTask(
      tenantOf(req),
      pathParam(req.params.taskId, "taskId"),
      requireEnum(payload, "status", TASK_STATUSES),
    ));
  }),
);

/** Delete only tenant-owned tasks after transaction-scoped authorization. */
tenantReadRouter.delete(
  "/tasks/:taskId",
  asyncHandler(async (req, res) => {
    await deleteTenantTask(tenantOf(req), pathParam(req.params.taskId, "taskId"));
    res.status(204).end();
  }),
);

/** Read only tenant-owned comments from an authorized task. */
tenantReadRouter.get(
  "/tasks/:taskId/comments",
  asyncHandler(async (req, res) => {
    res.json(await listTenantTaskComments(
      tenantOf(req), pathParam(req.params.taskId, "taskId"), listOptions(req),
    ));
  }),
);

/** Write a comment without using legacy unscoped comment or notification services. */
tenantReadRouter.post(
  "/tasks/:taskId/comments",
  asyncHandler(async (req, res) => {
    const comment = requireString(body(req.body), "body", { max: LIMITS.text });
    res.status(201).json(await addTenantTaskComment(
      tenantOf(req), pathParam(req.params.taskId, "taskId"), comment,
    ));
  }),
);

/**
 * Assignment has its own capability. Explicit null clears ownership; the
 * service verifies target membership and project assignment transactionally.
 */
tenantReadRouter.patch(
  "/tasks/:taskId/assignee",
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    if (!Object.hasOwn(payload, "assigneeId")) {
      throw badRequest('"assigneeId" is required (null to unassign).');
    }
    const assigneeId = nullableString(payload, "assigneeId", { max: LIMITS.short });
    if (assigneeId === undefined) throw badRequest('"assigneeId" is required.');
    res.json(await assignTenantTask(
      tenantOf(req), pathParam(req.params.taskId, "taskId"), assigneeId,
    ));
  }),
);

/** Tenant-safe checklist read; content is embedded in the scoped task. */
tenantReadRouter.get(
  "/tasks/:taskId/checklist",
  asyncHandler(async (req, res) => {
    res.json(await listTenantTaskChecklist(tenantOf(req), pathParam(req.params.taskId, "taskId")));
  }),
);

/** Only task.edit can toggle checklist items, never a legacy global role. */
tenantReadRouter.patch(
  "/tasks/:taskId/checklist/:itemId",
  asyncHandler(async (req, res) => {
    res.json(await toggleTenantTaskChecklistItem(
      tenantOf(req),
      pathParam(req.params.taskId, "taskId"),
      pathParam(req.params.itemId, "itemId"),
      requiredQueryBoolean(req.query.done, "done"),
    ));
  }),
);

/** Task editing capability is required to append a new checklist item. */
tenantReadRouter.post(
  "/tasks/:taskId/checklist",
  asyncHandler(async (req, res) => {
    const label = requireString(body(req.body), "label", { max: LIMITS.short });
    res.status(201).json(await addTenantTaskChecklistItem(
      tenantOf(req), pathParam(req.params.taskId, "taskId"), label,
    ));
  }),
);

/** Remove an item only after transaction-scoped ownership and edit checks. */
tenantReadRouter.delete(
  "/tasks/:taskId/checklist/:itemId",
  asyncHandler(async (req, res) => {
    res.json(await removeTenantTaskChecklistItem(
      tenantOf(req), pathParam(req.params.taskId, "taskId"),
      pathParam(req.params.itemId, "itemId"),
    ));
  }),
);

/** Opt-in tenant-owned project fields only; no legacy project service fallback. */
tenantReadRouter.patch(
  "/projects/:projectId",
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.json(await editTenantProject(
      tenantOf(req), pathParam(req.params.projectId, "projectId"), {
        name: optionalString(payload, "name", { max: LIMITS.short }),
        description: optionalString(payload, "description", { max: LIMITS.long }),
        status: optionalEnum(payload, "status", PROJECT_STATUSES),
        iconColor: optionalString(payload, "iconColor", { max: LIMITS.short }),
        startDate: optionalIsoDate(payload, "startDate"),
        targetDate: optionalIsoDate(payload, "targetDate"),
      },
    ));
  }),
);

/**
 * Organization-level project provisioning; project grants do not exist yet.
 * Bootstrap membership and project role assignment are committed atomically.
 */
tenantReadRouter.post(
  "/projects",
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.status(201).json(await createTenantProject(tenantOf(req), {
      key: requireString(payload, "key", { max: LIMITS.short }),
      name: requireString(payload, "name", { max: LIMITS.short }),
      description: optionalString(payload, "description", { max: LIMITS.long }),
      status: optionalEnum(payload, "status", PROJECT_STATUSES),
      iconColor: optionalString(payload, "iconColor", { max: LIMITS.short }),
      startDate: optionalIsoDate(payload, "startDate"),
      targetDate: optionalIsoDate(payload, "targetDate"),
    }));
  }),
);

/**
 * Add a tenant-verified member with fixed read-only project permissions.
 * This does not provision organization membership or change global user roles.
 */
tenantReadRouter.post(
  "/projects/:projectId/members",
  asyncHandler(async (req, res) => {
    const userId = requireString(body(req.body), "userId", { max: LIMITS.short });
    res.status(201).json(await addTenantProjectMember(
      tenantOf(req), pathParam(req.params.projectId, "projectId"), userId,
    ));
  }),
);

/** Remove tenant-owned project membership, after checking task assignment and manager safety. */
tenantReadRouter.delete(
  "/projects/:projectId/members/:userId",
  asyncHandler(async (req, res) => {
    await removeTenantProjectMember(
      tenantOf(req), pathParam(req.params.projectId, "projectId"),
      pathParam(req.params.userId, "userId"),
    );
    res.status(204).end();
  }),
);

/** Transfer an existing project to an eligible member without global role changes. */
tenantReadRouter.patch(
  "/projects/:projectId/manager",
  asyncHandler(async (req, res) => {
    const managerId = requireString(body(req.body), "managerId", { max: LIMITS.short });
    res.json(await transferTenantProjectManager(
      tenantOf(req), pathParam(req.params.projectId, "projectId"), managerId,
    ));
  }),
);

/** Fixed least-privilege access presets; manager transfer is a separate route. */
tenantReadRouter.patch(
  "/projects/:projectId/members/:userId/access",
  asyncHandler(async (req, res) => {
    const access = requireEnum(body(req.body), "access", ["viewer", "contributor"] as const);
    res.json(await changeTenantProjectMemberAccess(
      tenantOf(req),
      pathParam(req.params.projectId, "projectId"),
      pathParam(req.params.userId, "userId"),
      access as TenantMemberAccess,
    ));
  }),
);

/** Only empty, archived, tenant-owned projects can be permanently removed. */
tenantReadRouter.delete(
  "/projects/:projectId",
  asyncHandler(async (req, res) => {
    await deleteTenantProject(tenantOf(req), pathParam(req.params.projectId, "projectId"));
    res.status(204).end();
  }),
);

/** Read a project member directory after live, explicit tenant authorization. */
tenantReadRouter.get(
  "/projects/:projectId/members",
  asyncHandler(async (req, res) => {
    res.json(await listTenantProjectMembers(
      tenantOf(req), pathParam(req.params.projectId, "projectId"), listOptions(req),
    ));
  }),
);

/** Tenant-scoped task comment removal; only the author can delete. */
tenantReadRouter.delete(
  "/tasks/:taskId/comments/:commentId",
  asyncHandler(async (req, res) => {
    await deleteTenantTaskComment(
      tenantOf(req),
      pathParam(req.params.taskId, "taskId"),
      pathParam(req.params.commentId, "commentId"),
    );
    res.status(204).end();
  }),
);

/** Update only the author's tenant-owned comment body. */
tenantReadRouter.patch(
  "/tasks/:taskId/comments/:commentId",
  asyncHandler(async (req, res) => {
    const commentBody = requireString(body(req.body), "body", { max: LIMITS.text });
    res.json(await editTenantTaskComment(
      tenantOf(req),
      pathParam(req.params.taskId, "taskId"),
      pathParam(req.params.commentId, "commentId"),
      commentBody,
    ));
  }),
);

/** Bounded, tenant-authorized project activity feed; legacy records excluded. */
tenantReadRouter.get(
  "/projects/:projectId/activity",
  asyncHandler(async (req, res) => {
    res.json(await listTenantProjectActivity(
      tenantOf(req), pathParam(req.params.projectId, "projectId"), listOptions(req),
    ));
  }),
);

/** Tenant-authorized project document metadata, without file contents or URLs. */
tenantReadRouter.get(
  "/projects/:projectId/documents",
  asyncHandler(async (req, res) => {
    res.json(await listTenantProjectDocuments(
      tenantOf(req), pathParam(req.params.projectId, "projectId"), listOptions(req),
    ));
  }),
);
