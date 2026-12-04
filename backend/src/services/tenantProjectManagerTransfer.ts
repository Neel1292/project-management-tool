import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";

/** Restrict elevation to permissions already granted to a newly created tenant project manager. */
const MANAGER_PERMISSIONS = [
  "project.view", "project.edit", "project.delete",
  "task.view", "task.create", "task.edit", "task.move",
  "task.assign", "task.delete", "team.manage",
] as const;
const VIEW_PERMISSIONS = { "project.view": "allow", "task.view": "allow" } as const;

export interface TenantManagerTransferResult {
  projectId: string;
  previousManagerId: string;
  managerId: string;
}

/**
 * One tenant-owned transaction changes the project manager and TWO role
 * assignments. Never call the legacy team or global-user role services.
 * Only the current manager with explicit team.manage may transfer leadership.
 * The old manager remains a normal project member with read-only grants.
 */
export async function transferTenantProjectManager(
  scope: TenantScope, projectId: string, newManagerId: string,
): Promise<TenantManagerTransferResult> {
  const db = requireMongoDb();
  const projectFilter = withTenantFilter(scope, { _id: projectId });

  return withTransaction(async session => {
    const actor = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: scope.actorId, status: "active" },
      { session },
    );
    if (!actor) throw forbidden("An active organization membership is required.");
    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(projectFilter, { session });
    if (!project) throw notFound("Project not found.");
    if (project.status === "archived") throw conflict("Archived projects are read-only.");
    if (project.managerId !== scope.actorId) throw forbidden("Only the current project manager can transfer management.");
    if (newManagerId === scope.actorId) throw conflict("The user is already the project manager.");
    if (!Array.isArray(project.memberIds) || !project.memberIds.includes(scope.actorId) ||
        !project.memberIds.includes(newManagerId) ||
        new Set(project.memberIds).size !== project.memberIds.length) {
      throw conflict("Project roster requires ownership review before manager transfer.");
    }

    const assignments = db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    const currentFilter = withTenantFilter(scope, { projectId, userId: scope.actorId });
    const current = await assignments.findOne(currentFilter, { session });
    if (!current || current.overrides?.["team.manage"] !== "allow" ||
        current.roleId !== "project_manager") throw forbidden();
    const targetFilter = withTenantFilter(scope, { projectId, userId: newManagerId });
    const next = await assignments.findOne(targetFilter, { session });
    if (!next) {
      const inconsistent = await assignments.findOne({ projectId, userId: newManagerId }, { session });
      if (inconsistent) throw conflict("Target project assignment requires tenant ownership review.");
      throw notFound("New manager must already be assigned to this project.");
    }
    if (next.roleId === "project_manager" || next.overrides?.["team.manage"] === "allow") {
      throw conflict("Target project role needs review before transfer.");
    }

    const targetMembership = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: newManagerId, status: "active" },
      { session },
    );
    if (!targetMembership) throw notFound("New manager must be an active organization member.");
    const identity = await db.collection<AnyDoc>(COLLECTIONS.users).findOne(
      { _id: newManagerId }, { session, projection: { status: 1 } },
    );
    if (!identity || identity.status === "disabled" || identity.status === "suspended") {
      throw notFound("New manager is not available.");
    }

    const promoted = await assignments.updateOne(targetFilter, {
      $set: {
        roleId: "project_manager",
        overrides: Object.fromEntries(MANAGER_PERMISSIONS.map(action => [action, "allow"])),
      },
    }, { session });
    if (promoted.matchedCount !== 1) throw conflict("Target manager assignment changed.");
    const demoted = await assignments.updateOne(currentFilter, {
      $set: { roleId: "developer", overrides: VIEW_PERMISSIONS },
    }, { session });
    if (demoted.matchedCount !== 1) throw conflict("Former manager assignment changed.");
    const changed = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      projectFilter,
      { $set: { managerId: newManagerId, lastActivity: nowIso() } },
      { session },
    );
    if (changed.matchedCount !== 1) throw notFound("Project not found.");
    return { projectId, previousManagerId: scope.actorId, managerId: newManagerId };
  });
}
