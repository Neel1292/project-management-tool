import type { Task, TaskPriority, TaskStatus } from "@frontend/lib/types";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { nowIso } from "../domain/ids";
import { badRequest, conflict, forbidden, notFound } from "../http/errors";

/**
 * T4 opt-in write side: never call legacy unscoped task services here.
 * Task editing and movement are separate permissions. No assignment, comment,
 * notification, provider-integration or audit writes occur in this slice.
 */
export interface TenantTaskEdit {
  title?: string;
  description?: string;
  priority?: TaskPriority;
  dueDate?: string | null;
  labels?: string[];
}

export type TenantTaskSummary = Pick<Task, "id" | "projectId" | "key" | "title" | "status">;

/**
 * The session membership, task and its owning project, and action-specific
 * project assignment are checked again within the write transaction.
 * The task filter and project filter both include organizationId.
 *
 * Writing the project in the same transaction serializes competing moves
 * against other tenant task writes (creation/moves), and commits counters
 * together with the changed task. No unscoped read or write path is used.
 */
async function mutateTenantTask(
  scope: TenantScope,
  taskId: string,
  action: "task.edit" | "task.move",
  change: TenantTaskEdit | { status: TaskStatus },
): Promise<TenantTaskSummary> {
  const db = requireMongoDb();
  const taskFilter = withTenantFilter(scope, { _id: taskId });

  return withTransaction(async (session) => {
    const membership = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: scope.actorId, status: "active" },
      { session },
    );
    if (!membership) throw forbidden("An active organization membership is required.");

    const task = await db.collection<AnyDoc>(COLLECTIONS.tasks).findOne(taskFilter, { session });
    if (!task) throw notFound("Task not found.");

    const parentFilter = withTenantFilter(scope, { _id: task.projectId });
    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(parentFilter, { session });
    if (!project) throw notFound("Project not found.");
    if (project.status === "archived") throw conflict("Archived projects are read-only.");

    const assignment = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
      withTenantFilter(scope, { projectId: task.projectId, userId: scope.actorId }),
      { session },
    );
    if (!assignment || assignment.overrides?.[action] !== "allow") throw forbidden();

    const changes: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(change)) {
      if (!["title", "description", "priority", "dueDate", "labels", "status"].includes(key)) {
        throw badRequest("Unsupported task update field.");
      }
      if (key === "status" && action !== "task.move") throw forbidden();
      if (key !== "status" && action === "task.move") throw forbidden();
      if (value === null && key !== "dueDate") throw badRequest("Invalid null task field.");
      changes[key] = value;
    }
    if (Object.keys(changes).length === 0) throw badRequest("At least one task field is required.");

    const updatedAt = nowIso();
    const setFields: Record<string, unknown> = { updatedAt };
    const unsetFields: Record<string, ""> = {};
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) unsetFields[key] = "";
      else setFields[key] = value;
    }

    const result = await db.collection<AnyDoc>(COLLECTIONS.tasks).updateOne(
      taskFilter,
      { $set: setFields, ...(Object.keys(unsetFields).length ? { $unset: unsetFields } : {}) },
      { session },
    );
    if (result.matchedCount !== 1) throw notFound("Task not found.");

    const parentChanges: Record<string, unknown> = { lastActivity: updatedAt };
    if (action === "task.move" && changes.status !== task.status) {
      const stats = await db.collection<AnyDoc>(COLLECTIONS.tasks).aggregate<{
        _id: string; count: number;
      }>([
        { $match: withTenantFilter(scope, { projectId: task.projectId }) },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ], { session }).toArray();
      const total = stats.reduce((sum, row) => sum + row.count, 0);
      const done = stats.find(row => row._id === "done")?.count ?? 0;
      const blocked = stats.find(row => row._id === "blocked")?.count ?? 0;
      parentChanges.openTasks = total - done;
      parentChanges.blockedTasks = blocked;
      parentChanges.progress = total ? Math.round(done / total * 100) : 0;
    }

    const updatedParent = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      parentFilter, { $set: parentChanges }, { session },
    );
    if (updatedParent.matchedCount !== 1) throw notFound("Project not found.");

    return {
      id: task.id,
      projectId: task.projectId,
      key: task.key,
      title: typeof changes.title === "string" ? changes.title : task.title,
      status: (changes.status ?? task.status) as TaskStatus,
    };
  });
}

export async function editTenantTask(
  scope: TenantScope, taskId: string, changes: TenantTaskEdit,
): Promise<TenantTaskSummary> {
  return mutateTenantTask(scope, taskId, "task.edit", changes);
}

export async function moveTenantTask(
  scope: TenantScope, taskId: string, status: TaskStatus,
): Promise<TenantTaskSummary> {
  return mutateTenantTask(scope, taskId, "task.move", { status });
}
