import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";

/**
 * Tenant-safe deletion is intentionally conservative: only an archived
 * project with no dependent resources may be deleted. Never use the legacy
 * unscoped project cascade, global user mutation, audit or notification paths.
 *
 * A non-empty or incompletely migrated project must be cleaned up through
 * separately reviewed tenant-aware endpoints or migration tooling.
 */
export async function deleteTenantProject(scope: TenantScope, projectId: string): Promise<void> {
  const db = requireMongoDb();
  const parentFilter = withTenantFilter(scope, { _id: projectId });
  await withTransaction(async session => {
    const membership = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: scope.actorId, status: "active" }, { session },
    );
    if (!membership) throw forbidden("An active organization membership is required.");

    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(parentFilter, { session });
    if (!project) throw notFound("Project not found.");
    if (project.managerId !== scope.actorId) {
      throw forbidden("Only the current project manager can delete a project.");
    }
    const roles = db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    const actorRole = await roles.findOne(
      withTenantFilter(scope, { projectId, userId: scope.actorId }), { session },
    );
    if (!actorRole || actorRole.roleId !== "project_manager" ||
        actorRole.overrides?.["project.delete"] !== "allow") throw forbidden();

    if (project.status !== "archived") {
      throw conflict("Archive the project before deletion.");
    }
    if (!Array.isArray(project.memberIds) ||
        !project.memberIds.includes(scope.actorId) ||
        new Set(project.memberIds).size !== project.memberIds.length) {
      throw conflict("Project roster requires reviewed data integrity.");
    }

    // Every role must be explicitly tenant-owned and present in the roster.
    // Never use a tenant-blind deleteMany to clean up an unknown assignment.
    const projectRoles = await roles.find({ projectId }, { session }).toArray();
    if (projectRoles.length !== project.memberIds.length ||
        projectRoles.some(role =>
          role.organizationId !== scope.organizationId ||
          !project.memberIds.includes(role.userId) ||
          (role.userId !== scope.actorId &&
            (role.roleId === "project_manager" || role.overrides?.["team.manage"] === "allow"))
        )) {
      throw conflict("Project role assignments require tenant ownership review.");
    }

    // Refuse even legacy/unowned or cross-tenant references; filtering only by
    // organizationId here would incorrectly conclude a project was empty.
    const dependentCollections = Object.values(COLLECTIONS).filter(name =>
      name !== COLLECTIONS.projects &&
      name !== COLLECTIONS.projectRoleAssignments &&
      name !== COLLECTIONS.users,
    );
    for (const name of dependentCollections) {
      const dependent = await db.collection<AnyDoc>(name).findOne(
        { projectId }, { session, projection: { _id: 1 } },
      );
      if (dependent) throw conflict("Project has dependent records that must be reviewed before deletion.");
    }
    // Legacy user-project lists are unscoped. Never delete a project while a
    // global roster still references it: that would leave dangling navigation.
    const legacyUser = await db.collection<AnyDoc>(COLLECTIONS.users).findOne(
      { projectIds: projectId }, { session, projection: { _id: 1 } },
    );
    if (legacyUser) throw conflict("Project has legacy user references that require review.");

    const removed = await roles.deleteMany(withTenantFilter(scope, { projectId }), { session });
    if (removed.deletedCount !== projectRoles.length) {
      throw conflict("Project role assignments changed during deletion.");
    }
    const deleted = await db.collection<AnyDoc>(COLLECTIONS.projects).deleteOne(parentFilter, { session });
    if (deleted.deletedCount !== 1) throw notFound("Project not found.");
  });
}
