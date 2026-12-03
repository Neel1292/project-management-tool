import type { Task } from "@frontend/lib/types";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";

/**
 * The first tenant-aware assignment write. Deliberately excludes legacy audit,
 * notifications and organization-global role fallback: those downstream paths
 * are not yet tenant safe.
 */
export type TenantTaskAssignmentSummary =
  Pick<Task, "id" | "key" | "projectId" | "title" | "status"> & { assigneeId: string | null };

/**
 * Assign or unassign one tenant-owned task.
 *
 * A non-null assignee must have an active membership in the selected tenant,
 * an active global user identity, and a tenant-owned assignment to the same
 * project. A member of another organization (or only the global user directory)
 * is never a valid assignee. No client-supplied tenant ID is consulted.
 *
 * Authorization and assignment update occur in one MongoDB transaction. The
 * task and project write predicates both include the selected organization.
 */
export async function assignTenantTask(
  scope: TenantScope, taskId: string, assigneeId: string | null,
): Promise<TenantTaskAssignmentSummary> {
  const db = requireMongoDb();
  const taskFilter = withTenantFilter(scope, { _id: taskId });

  return withTransaction(async session => {
    const actor = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: scope.actorId, status: "active" },
      { session },
    );
    if (!actor) throw forbidden("An active organization membership is required.");

    const task = await db.collection<AnyDoc>(COLLECTIONS.tasks).findOne(taskFilter, { session });
    if (!task) throw notFound("Task not found.");

    const parentFilter = withTenantFilter(scope, { _id: task.projectId });
    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(parentFilter, { session });
    if (!project) throw notFound("Project not found.");
    if (project.status === "archived") throw conflict("Archived projects are read-only.");

    const actorAssignment = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
      withTenantFilter(scope, { projectId: task.projectId, userId: scope.actorId }),
      { session },
    );
    if (!actorAssignment || actorAssignment.overrides?.["task.assign"] !== "allow") throw forbidden();

    if (assigneeId !== null) {
      const targetMembership = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
        { organizationId: scope.organizationId, userId: assigneeId, status: "active" },
        { session },
      );
      if (!targetMembership) throw notFound("Assignee is not an active organization member.");

      const user = await db.collection<AnyDoc>(COLLECTIONS.users).findOne(
        { _id: assigneeId }, { session, projection: { _id: 1, status: 1 } },
      );
      if (!user || user.status === "disabled" || user.status === "suspended") {
        throw notFound("Assignee is not available.");
      }

      const projectAssignment = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
        withTenantFilter(scope, { projectId: task.projectId, userId: assigneeId }),
        { session, projection: { _id: 1 } },
      );
      if (!projectAssignment) throw notFound("Assignee is not assigned to this project.");
    }

    const updatedAt = nowIso();
    const write = await db.collection<AnyDoc>(COLLECTIONS.tasks).updateOne(
      taskFilter,
      {
        $set: { updatedAt, ...(assigneeId === null ? {} : { assigneeId }) },
        ...(assigneeId === null ? { $unset: { assigneeId: "" } } : {}),
      },
      { session },
    );
    if (write.matchedCount !== 1) throw notFound("Task not found.");

    const parentWrite = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      parentFilter, { $set: { lastActivity: updatedAt } }, { session },
    );
    if (parentWrite.matchedCount !== 1) throw notFound("Project not found.");

    return {
      id: task.id,
      key: task.key,
      projectId: task.projectId,
      title: task.title,
      status: task.status,
      assigneeId,
    };
  });
}
