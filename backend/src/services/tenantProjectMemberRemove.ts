import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";

/**
 * Project membership revocation is an independent opt-in tenant write path.
 * Never use legacy team services or modify global user or org memberships.
 * Unassign task ownership first, through the tenant-aware task assignment API.
 */
export async function removeTenantProjectMember(
  scope: TenantScope, projectId: string, userId: string,
): Promise<void> {
  const db = requireMongoDb();
  const projectFilter = withTenantFilter(scope, { _id: projectId });

  await withTransaction(async session => {
    const actor = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: scope.actorId, status: "active" },
      { session },
    );
    if (!actor) throw forbidden("An active organization membership is required.");

    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(projectFilter, { session });
    if (!project) throw notFound("Project not found.");
    if (project.status === "archived") throw conflict("Archived projects are read-only.");

    const permission = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
      withTenantFilter(scope, { projectId, userId: scope.actorId }), { session },
    );
    if (!permission || permission.overrides?.["team.manage"] !== "allow") throw forbidden();

    if (project.managerId === userId) {
      throw conflict("Transfer project management before removing the project manager.");
    }

    // A missing or malformed roster is an integrity problem, not permission
    // to delete an unrelated assignment or silently rewrite the roster.
    if (!Array.isArray(project.memberIds) || !project.memberIds.includes(userId)) {
      throw conflict("Project membership requires reviewed roster integrity.");
    }
    const assignmentFilter = withTenantFilter(scope, { projectId, userId });
    const assignments = db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    const assignment = await assignments.findOne(assignmentFilter, { session });
    if (!assignment) {
      // Do not silently treat an unowned/foreign legacy assignment as absent.
      const inconsistent = await assignments.findOne({ projectId, userId }, { session });
      if (inconsistent) throw conflict("Project role assignment requires tenant ownership review.");
      throw notFound("Project member assignment not found.");
    }

    // Task references (including unmigrated or wrongly-owned records) cannot
    // be orphaned. Require an explicit unassignment before membership removal.
    const assigned = await db.collection<AnyDoc>(COLLECTIONS.tasks).findOne(
      { projectId, assigneeId: userId }, { session, projection: { _id: 1 } },
    );
    if (assigned) throw conflict("Unassign the member's project tasks before removing membership.");

    const deleted = await assignments.deleteOne(assignmentFilter, { session });
    if (deleted.deletedCount !== 1) throw conflict("Project membership changed during removal.");
    const update = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      projectFilter,
      { $set: { memberIds: project.memberIds.filter((member: string) => member !== userId), lastActivity: nowIso() } },
      { session },
    );
    if (update.matchedCount !== 1) throw notFound("Project not found.");
  });
}
