import { MongoServerError } from "mongodb";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";

export interface TenantProjectMemberSummary {
  userId: string;
  projectId: string;
  roleId: "developer";
}

/**
 * The first opt-in project member write. User identity and org membership are
 * separate: a global user record alone never authorizes addition to a tenant.
 * No notifications, legacy global user.projectIds, or global role fallback.
 *
 * The initial role is deliberately least-privileged and fixed, granting only
 * project.view and task.view. Role editing and removal are separate milestones.
 */
export async function addTenantProjectMember(
  scope: TenantScope, projectId: string, userId: string,
): Promise<TenantProjectMemberSummary> {
  const db = requireMongoDb();
  const parentFilter = withTenantFilter(scope, { _id: projectId });
  try {
    return await withTransaction(async session => {
      const actor = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
        { organizationId: scope.organizationId, userId: scope.actorId, status: "active" },
        { session },
      );
      if (!actor) throw forbidden("An active organization membership is required.");
      const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(parentFilter, { session });
      if (!project) throw notFound("Project not found.");
      if (project.status === "archived") throw conflict("Archived projects are read-only.");

      const permission = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
        withTenantFilter(scope, { projectId, userId: scope.actorId }), { session },
      );
      if (!permission || permission.overrides?.["team.manage"] !== "allow") throw forbidden();

      const target = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
        { organizationId: scope.organizationId, userId, status: "active" },
        { session },
      );
      if (!target) throw notFound("User is not an active organization member.");
      const identity = await db.collection<AnyDoc>(COLLECTIONS.users).findOne(
        { _id: userId }, { session, projection: { _id: 1, status: 1 } },
      );
      if (!identity || identity.status === "disabled" || identity.status === "suspended") {
        throw notFound("User is not available.");
      }

      const assignments = db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
      const existing = await assignments.findOne(
        withTenantFilter(scope, { projectId, userId }), { session },
      );
      if (existing) throw conflict("User is already assigned to this project.");
      // The unique global (projectId, userId) index prevents a second, unowned
      // or foreign assignment. Never overwrite or migrate it implicitly.
      const now = nowIso();
      await assignments.insertOne({
        _id: projectId + ":" + userId,
        organizationId: scope.organizationId, projectId, userId,
        roleId: "developer",
        overrides: { "project.view": "allow", "task.view": "allow" },
      }, { session });

      const updated = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
        parentFilter, {
          $addToSet: { memberIds: userId },
          $set: { lastActivity: now },
        }, { session },
      );
      if (updated.matchedCount !== 1) throw notFound("Project not found.");
      return { projectId, userId, roleId: "developer" };
    });
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) {
      throw conflict("User is already assigned to this project.");
    }
    throw error;
  }
}
