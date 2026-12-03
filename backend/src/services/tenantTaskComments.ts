import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { newId, nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";

export interface TenantCommentSummary {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  createdAt: string;
}

export interface TenantCommentPage { limit: number; offset: number; }

/**
 * Fetch only explicitly tenant-owned comments. A caller needs task.view on a
 * tenant-owned task whose parent project belongs to the same organization.
 */
export async function listTenantTaskComments(
  scope: TenantScope, taskId: string, page: TenantCommentPage,
): Promise<TenantCommentSummary[]> {
  const db = requireMongoDb();
  const task = await db.collection<AnyDoc>(COLLECTIONS.tasks).findOne(withTenantFilter(scope, { _id: taskId }));
  if (!task) throw notFound("Task not found.");
  const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(
    withTenantFilter(scope, { _id: task.projectId }),
  );
  if (!project) throw notFound("Project not found.");
  const assignment = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
    withTenantFilter(scope, { projectId: task.projectId, userId: scope.actorId }),
  );
  if (!assignment || assignment.overrides?.["task.view"] !== "allow") throw forbidden();

  const rows = await db.collection<AnyDoc>(COLLECTIONS.taskComments)
    .find(withTenantFilter(scope, { taskId, projectId: task.projectId }), {
      projection: { id: 1, taskId: 1, authorId: 1, body: 1, createdAt: 1 },
    })
    .sort({ i: 1, _id: 1 }).skip(page.offset).limit(page.limit).toArray();
  return rows.map(row => ({
    id: row.id, taskId: row.taskId, authorId: row.authorId,
    body: row.body, createdAt: row.createdAt,
  }));
}

/**
 * Add a comment atomically with its task counter and parent activity update.
 * Historical unowned or foreign comments make writes fail closed, instead of
 * risking duplicate ordering or inconsistency with the PR33 delete guard.
 */
export async function addTenantTaskComment(
  scope: TenantScope, taskId: string, body: string,
): Promise<TenantCommentSummary> {
  const db = requireMongoDb();
  const taskFilter = withTenantFilter(scope, { _id: taskId });
  return withTransaction(async session => {
    const membership = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: scope.actorId, status: "active" }, { session },
    );
    if (!membership) throw forbidden("An active organization membership is required.");

    const task = await db.collection<AnyDoc>(COLLECTIONS.tasks).findOne(taskFilter, { session });
    if (!task) throw notFound("Task not found.");
    const parentFilter = withTenantFilter(scope, { _id: task.projectId });
    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(parentFilter, { session });
    if (!project) throw notFound("Project not found.");
    if (project.status === "archived") throw conflict("Archived projects are read-only.");

    const assignment = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
      withTenantFilter(scope, { projectId: task.projectId, userId: scope.actorId }), { session },
    );
    if (!assignment || assignment.overrides?.["task.edit"] !== "allow") throw forbidden();

    const comments = db.collection<AnyDoc>(COLLECTIONS.taskComments);
    const unsafe = await comments.countDocuments({
      taskId, $or: [
        { organizationId: { $ne: scope.organizationId } },
        { projectId: { $ne: task.projectId } },
      ],
    }, { session });
    if (unsafe) throw conflict("Task comments require reviewed tenant ownership before adding new comments.");

    const commentFilter = withTenantFilter(scope, { taskId, projectId: task.projectId });
    const latest = await comments.find(commentFilter, { session, projection: { i: 1 } })
      .sort({ i: -1, _id: -1 }).limit(1).next();
    const count = await comments.countDocuments(commentFilter, { session });
    const nextIndex = Math.max(
      count, typeof latest?.i === "number" && Number.isSafeInteger(latest.i) ? latest.i + 1 : 0,
    );
    if (!Number.isSafeInteger(nextIndex)) throw conflict("Comment sequence exhausted.");

    const comment: TenantCommentSummary = {
      id: newId("cm"), taskId, authorId: scope.actorId, body, createdAt: nowIso(),
    };
    await comments.insertOne({
      _id: taskId + ":" + comment.id,
      ...comment, organizationId: scope.organizationId, projectId: task.projectId, i: nextIndex,
    }, { session });

    const updated = await db.collection<AnyDoc>(COLLECTIONS.tasks).updateOne(taskFilter, {
      $set: { commentCount: count + 1, updatedAt: comment.createdAt },
    }, { session });
    if (updated.matchedCount !== 1) throw notFound("Task not found.");
    const touched = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      parentFilter, { $set: { lastActivity: comment.createdAt } }, { session },
    );
    if (touched.matchedCount !== 1) throw notFound("Project not found.");
    return comment;
  });
}
