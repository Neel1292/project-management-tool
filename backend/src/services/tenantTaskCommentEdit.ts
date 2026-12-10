import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";
import type { TenantCommentSummary } from "./tenantTaskComments";

/**
 * Edit an existing comment only when the session actor is its author.
 * No moderator bypass, legacy unscoped writes, cross-tenant reads, or
 * client-controlled ownership/author/timestamp fields are permitted.
 */
export async function editTenantTaskComment(
  scope: TenantScope, taskId: string, commentId: string, body: string,
): Promise<TenantCommentSummary> {
  const db = requireMongoDb();
  const taskFilter = withTenantFilter(scope, { _id: taskId });
  return withTransaction(async session => {
    const member = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: scope.actorId, status: "active" },
      { session },
    );
    if (!member) throw forbidden("An active organization membership is required.");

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
    const unsafe = await comments.countDocuments({
      taskId, $or: [
        { organizationId: { $ne: scope.organizationId } },
        { projectId: { $ne: task.projectId } },
      ],
    }, { session });
    if (unsafe) throw conflict("Task comments require reviewed tenant ownership before editing.");

    const commentFilter = withTenantFilter(scope, {
      taskId, projectId: task.projectId, id: commentId,
    });
    const comment = await comments.findOne(commentFilter, { session });
    if (!comment) throw notFound("Comment not found.");
    if (comment.authorId !== scope.actorId) throw forbidden("Only the author may edit this comment.");

    const editedAt = nowIso();
    const changed = await comments.updateOne(commentFilter, {
      $set: { body, editedAt },
    }, { session });
    if (changed.matchedCount !== 1) throw notFound("Comment not found.");

    const taskWrite = await db.collection<AnyDoc>(COLLECTIONS.tasks).updateOne(
      taskFilter, { $set: { updatedAt: editedAt } }, { session },
    );
    if (taskWrite.matchedCount !== 1) throw notFound("Task not found.");
    const parentWrite = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      parentFilter, { $set: { lastActivity: editedAt } }, { session },
    );
    if (parentWrite.matchedCount !== 1) throw notFound("Project not found.");

    // Preserve the original author and createdAt. Do not echo raw MongoDB documents.
    return {
      id: comment.id, taskId: comment.taskId, authorId: comment.authorId,
      body, createdAt: comment.createdAt,
    };
  });
}
