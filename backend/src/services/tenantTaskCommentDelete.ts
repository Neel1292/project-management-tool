import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";

/**
 * Remove only the authenticated author's own, explicitly tenant-owned comment.
 * This intentionally does not provide a moderator override, reuse the legacy
 * unscoped comment services, or emit notifications and audit events.
 */
export async function deleteTenantTaskComment(
  scope: TenantScope, taskId: string, commentId: string,
): Promise<void> {
  const db = requireMongoDb();
  const taskFilter = withTenantFilter(scope, { _id: taskId });
  await withTransaction(async session => {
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
    if (!assignment || assignment.overrides?.["task.edit"] !== "allow") throw forbidden();

    const comments = db.collection<AnyDoc>(COLLECTIONS.taskComments);
    // Fail closed on mixed, legacy or corrupt comment ownership. A count based
    // on only the tenant-visible subset would overwrite a historical total.
    const unsafe = await comments.countDocuments({
      taskId, $or: [
        { organizationId: { $ne: scope.organizationId } },
        { projectId: { $ne: task.projectId } },
      ],
    }, { session });
    if (unsafe) throw conflict("Task comments require reviewed tenant ownership before deletion.");

    const commentFilter = withTenantFilter(scope, {
      taskId, projectId: task.projectId, id: commentId,
    });
    const comment = await comments.findOne(commentFilter, { session });
    if (!comment) throw notFound("Comment not found.");
    if (comment.authorId !== scope.actorId) throw forbidden("Only the author may delete this comment.");

    const removed = await comments.deleteOne(commentFilter, { session });
    if (removed.deletedCount !== 1) throw notFound("Comment not found.");

    const count = await comments.countDocuments(
      withTenantFilter(scope, { taskId, projectId: task.projectId }),
      { session },
    );
    const updatedAt = nowIso();
    const taskWrite = await db.collection<AnyDoc>(COLLECTIONS.tasks).updateOne(
      taskFilter, { $set: { commentCount: count, updatedAt } }, { session },
    );
    if (taskWrite.matchedCount !== 1) throw notFound("Task not found.");
    const parentWrite = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      parentFilter, { $set: { lastActivity: updatedAt } }, { session },
    );
    if (parentWrite.matchedCount !== 1) throw notFound("Project not found.");
  });
}
