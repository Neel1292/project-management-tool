import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";

/**
 * T4 opt-in tenant task deletion. Do not delegate to the legacy unscoped
 * deleteTaskCascade, refreshProjectStats or audit/notification services.
 *
 * One transaction checks the live membership, owning task and parent project,
 * and an explicit tenant-owned task.delete permission. It deletes tenant-owned
 * comments and the task, then recomputes tenant-only project counters.
 *
 * Historical task_comments may have no organizationId. Refuse deletion when
 * ANY referenced comment is not tenant-owned, rather than silently orphaning
 * that comment or deleting another tenant's/unmigrated record.
 */
export async function deleteTenantTask(scope: TenantScope, taskId: string): Promise<void> {
  const db = requireMongoDb();
  const taskFilter = withTenantFilter(scope, { _id: taskId });

  await withTransaction(async (session) => {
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
    if (!assignment || assignment.overrides?.["task.delete"] !== "allow") throw forbidden();

    const comments = db.collection<AnyDoc>(COLLECTIONS.taskComments);
    const unsafeComments = await comments.countDocuments(
      { taskId, $or: [
        { organizationId: { $ne: scope.organizationId } },
        { projectId: { $ne: task.projectId } },
      ] },
      { session },
    );
    if (unsafeComments > 0) {
      throw conflict("Task comments require reviewed tenant ownership before deletion.");
    }

    await comments.deleteMany(
      { taskId, projectId: task.projectId, organizationId: scope.organizationId },
      { session },
    );
    const deleted = await db.collection<AnyDoc>(COLLECTIONS.tasks).deleteOne(taskFilter, { session });
    if (deleted.deletedCount !== 1) throw notFound("Task not found.");

    const stats = await db.collection<AnyDoc>(COLLECTIONS.tasks).aggregate<{
      _id: string; count: number;
    }>([
      { $match: withTenantFilter(scope, { projectId: task.projectId }) },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ], { session }).toArray();
    const total = stats.reduce((sum, row) => sum + row.count, 0);
    const done = stats.find(row => row._id === "done")?.count ?? 0;
    const blocked = stats.find(row => row._id === "blocked")?.count ?? 0;

    const result = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(parentFilter, {
      $set: {
        openTasks: total - done,
        blockedTasks: blocked,
        progress: total ? Math.round(done / total * 100) : 0,
        lastActivity: nowIso(),
      },
    }, { session });
    if (result.matchedCount !== 1) throw notFound("Project not found.");
  });
}
