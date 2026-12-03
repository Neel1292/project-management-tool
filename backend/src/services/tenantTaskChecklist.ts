import type { TaskChecklistItem } from "@frontend/lib/types";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { badRequest, conflict, forbidden, notFound } from "../http/errors";

/**
 * Checklist data is embedded in the task and has no separate tenant key.
 * The only path to it is through a tenant-owned task AND its tenant-owned parent.
 * Never invoke the unscoped legacy checklist service.
 */
function checklistOf(task: AnyDoc): TaskChecklistItem[] {
  const entries: unknown = task.checklist;
  if (!Array.isArray(entries) || entries.length > 200 || entries.some(item =>
    typeof item !== "object" || item === null ||
    typeof item.id !== "string" || !item.id ||
    typeof item.label !== "string" || typeof item.done !== "boolean"
  )) {
    throw conflict("Task checklist requires reviewed data integrity before access.");
  }
  if (new Set(entries.map(item => item.id)).size !== entries.length) {
    throw conflict("Task checklist contains duplicate item IDs.");
  }
  return entries as TaskChecklistItem[];
}

async function validatedTask(
  scope: TenantScope, taskId: string, action: "task.view" | "task.edit",
  session?: import("mongodb").ClientSession,
): Promise<{ task: AnyDoc; project: AnyDoc }> {
  const db = requireMongoDb();
  const membership = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
    { organizationId: scope.organizationId, userId: scope.actorId, status: "active" },
    { session },
  );
  if (!membership) throw forbidden("An active organization membership is required.");
  const task = await db.collection<AnyDoc>(COLLECTIONS.tasks).findOne(
    withTenantFilter(scope, { _id: taskId }), { session },
  );
  if (!task) throw notFound("Task not found.");
  const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(
    withTenantFilter(scope, { _id: task.projectId }), { session },
  );
  if (!project) throw notFound("Project not found.");
  const assignment = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
    withTenantFilter(scope, { projectId: task.projectId, userId: scope.actorId }),
    { session },
  );
  if (!assignment || assignment.overrides?.[action] !== "allow") throw forbidden();
  if (action === "task.edit" && project.status === "archived") {
    throw conflict("Archived projects are read-only.");
  }
  return { task, project };
}

/** Only return allowlisted checklist fields, after live membership and view access. */
export async function listTenantTaskChecklist(
  scope: TenantScope, taskId: string,
): Promise<TaskChecklistItem[]> {
  const { task } = await validatedTask(scope, taskId, "task.view");
  return checklistOf(task).map(({ id, label, done }) => ({ id, label, done }));
}

/**
 * Toggle an existing item. The parent activity timestamp, task updatedAt and
 * checklist are committed together, with tenant in every write predicate.
 */
export async function toggleTenantTaskChecklistItem(
  scope: TenantScope, taskId: string, itemId: string, done: boolean,
): Promise<TaskChecklistItem[]> {
  const db = requireMongoDb();
  return withTransaction(async session => {
    const { task } = await validatedTask(scope, taskId, "task.edit", session);
    const checklist = checklistOf(task);
    if (!checklist.some(item => item.id === itemId)) {
      throw badRequest("Checklist item not found.");
    }
    const updated = checklist.map(item => ({ ...item, done: item.id === itemId ? done : item.done }));
    const updatedAt = nowIso();
    const taskWrite = await db.collection<AnyDoc>(COLLECTIONS.tasks).updateOne(
      withTenantFilter(scope, { _id: taskId, projectId: task.projectId }),
      { $set: { checklist: updated, updatedAt } }, { session },
    );
    if (taskWrite.matchedCount !== 1) throw notFound("Task not found.");
    const projectWrite = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      withTenantFilter(scope, { _id: task.projectId }),
      { $set: { lastActivity: updatedAt } }, { session },
    );
    if (projectWrite.matchedCount !== 1) throw notFound("Project not found.");
    return updated.map(({ id, label, done }) => ({ id, label, done }));
  });
}
