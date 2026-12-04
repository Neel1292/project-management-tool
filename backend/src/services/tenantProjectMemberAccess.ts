import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";

/**
 * Explicit, server-controlled role presets. Neither preset can modify team
 * membership, project ownership, delete tasks or grant further permissions.
 * The project manager role is assigned ONLY via the manager-transfer route.
 */
export type TenantMemberAccess = "viewer" | "contributor";
const ROLE_GRANTS: Record<TenantMemberAccess, Record<string, "allow">> = {
  viewer: { "project.view": "allow", "task.view": "allow" },
  contributor: {
    "project.view": "allow", "task.view": "allow",
    "task.create": "allow", "task.edit": "allow", "task.move": "allow",
  },
};
export interface TenantMemberAccessResult {
  projectId: string;
  userId: string;
  access: TenantMemberAccess;
}

/**
 * Require the current project manager and a live tenant membership, then
 * replace only a non-manager project member's allowlisted permission preset.
 * This deliberately cannot grant team.manage, project.edit, task.assign,
 * task.delete, project.delete or any organization-wide permission.
 */
export async function changeTenantProjectMemberAccess(
  scope: TenantScope, projectId: string, userId: string, access: TenantMemberAccess,
): Promise<TenantMemberAccessResult> {
  const db = requireMongoDb();
  const parentFilter = withTenantFilter(scope, { _id: projectId });

  return withTransaction(async session => {
    const actor = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: scope.actorId, status: "active" },
      { session },
    );
    if (!actor) throw forbidden("An active organization membership is required.");

    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(parentFilter, { session });
    if (!project) throw notFound("Project not found.");
    if (project.status === "archived") throw conflict("Archived projects are read-only.");
    if (project.managerId !== scope.actorId) {
      throw forbidden("Only the current project manager may edit member access.");
    }
    if (userId === project.managerId) {
      throw conflict("Manager access changes require a manager transfer.");
    }

    const assignments = db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    const manager = await assignments.findOne(
      withTenantFilter(scope, { projectId, userId: scope.actorId }), { session },
    );
    if (!manager || manager.roleId !== "project_manager" ||
        manager.overrides?.["team.manage"] !== "allow") throw forbidden();

    if (!Array.isArray(project.memberIds) || !project.memberIds.includes(userId) ||
        !project.memberIds.includes(scope.actorId) ||
        new Set(project.memberIds).size !== project.memberIds.length) {
      throw conflict("Project roster requires review before access changes.");
    }
    const targetMember = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId, status: "active" }, { session },
    );
    if (!targetMember) throw notFound("Target must be an active organization member.");
    const user = await db.collection<AnyDoc>(COLLECTIONS.users).findOne(
      { _id: userId }, { session, projection: { status: 1 } },
    );
    if (!user || user.status === "disabled" || user.status === "suspended") {
      throw notFound("Target user is not available.");
    }

    const targetFilter = withTenantFilter(scope, { projectId, userId });
    const assignment = await assignments.findOne(targetFilter, { session });
    if (!assignment) {
      if (await assignments.findOne({ projectId, userId }, { session })) {
        throw conflict("Target assignment requires tenant ownership review.");
      }
      throw notFound("Project member assignment not found.");
    }
    if (assignment.roleId === "project_manager" ||
        assignment.overrides?.["team.manage"] === "allow") {
      throw conflict("Manager-level role cannot be edited through member access.");
    }

    const change = await assignments.updateOne(targetFilter, {
      $set: { roleId: "developer", overrides: ROLE_GRANTS[access] },
    }, { session });
    if (change.matchedCount !== 1) throw conflict("Project member assignment changed.");
    const updated = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      parentFilter, { $set: { lastActivity: nowIso() } }, { session },
    );
    if (updated.matchedCount !== 1) throw notFound("Project not found.");

    return { projectId, userId, access };
  });
}
