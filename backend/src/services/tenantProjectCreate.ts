import type { Project, ProjectStatus } from "@frontend/lib/types";
import { MongoServerError } from "mongodb";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { insertForTenant } from "../database/repositories/tenantRepo";
import { newId, nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { badRequest, conflict, forbidden } from "../http/errors";

/**
 * Tenant-aware project provisioning requires an ORGANIZATION membership role,
 * not an existing project permission (the project does not exist yet).
 * Global User.orgRole is never used as a fallback. The initial safe slice
 * makes the creator the sole project manager/member; adding other managers or
 * members requires a separate tenant-verified team-management workflow.
 */
export interface TenantProjectCreateInput {
  key: string;
  name: string;
  description?: string;
  status?: ProjectStatus;
  iconColor?: string;
  startDate?: string;
  targetDate?: string;
}
export type TenantProjectCreateSummary = Pick<Project, "id" | "key" | "name" | "status">;

const BOOTSTRAP_PERMISSIONS = [
  "project.view", "project.edit", "project.delete",
  "task.view", "task.create", "task.edit", "task.move",
  "task.assign", "task.delete", "team.manage",
] as const;

export async function createTenantProject(
  scope: TenantScope, input: TenantProjectCreateInput,
): Promise<TenantProjectCreateSummary> {
  const key = input.key.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,15}$/.test(key)) {
    throw badRequest("Project key must start with a letter and contain 2-16 letters or digits.");
  }
  if (input.status === "archived") {
    throw badRequest("A new project cannot start archived.");
  }
  const db = requireMongoDb();

  try {
    return await withTransaction(async session => {
      const org = await db.collection<AnyDoc>(COLLECTIONS.organizations).findOne(
        { _id: scope.organizationId }, { session, projection: { _id: 1 } },
      );
      if (!org) throw forbidden("A valid selected organization is required.");
      const membership = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
        { organizationId: scope.organizationId, userId: scope.actorId, status: "active" },
        { session },
      );
      if (!membership || !["admin", "project_manager"].includes(membership.role)) {
        throw forbidden("Organization project-creation permission is required.");
      }

      // Existing index is globally unique on key. Do not assume tenant-local
      // uniqueness while that legacy index remains: reject conflicts in ANY
      // organization without exposing the existing project's details.
      const occupied = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(
        { key }, { session, projection: { _id: 1 } },
      );
      if (occupied) throw conflict("Project key is unavailable.");

      const id = newId("proj");
      const now = nowIso();
      const today = now.slice(0, 10);
      const project: Project = {
        id, key, name: input.name, description: input.description ?? "",
        status: input.status ?? "planning", progress: 0,
        iconColor: input.iconColor ?? "#4F46E5",
        managerId: scope.actorId, memberIds: [scope.actorId],
        startDate: input.startDate ?? today,
        targetDate: input.targetDate ?? today,
        openTasks: 0, blockedTasks: 0, lastActivity: now,
      };
      await insertForTenant(scope, COLLECTIONS.projects, project as unknown as Record<string, unknown>, session);

      // Explicit overrides are required by T3/T4 authorization. Bootstrap only
      // this creator's assignment; no global role inference or unscoped roster
      // writes. Both records commit or roll back together.
      await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertOne({
        _id: id + ":" + scope.actorId,
        organizationId: scope.organizationId,
        projectId: id,
        userId: scope.actorId,
        roleId: "project_manager",
        overrides: Object.fromEntries(BOOTSTRAP_PERMISSIONS.map(permission => [permission, "allow"])),
      }, { session });

      // Explicit ownership check on the inserted record prevents accepting any
      // future repository regression that discards the selected organization.
      const inserted = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(
        withTenantFilter(scope, { _id: id }), { session, projection: { _id: 1 } },
      );
      if (!inserted) throw forbidden("Tenant project ownership was not recorded.");
      return { id, key, name: project.name, status: project.status };
    });
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) {
      throw conflict("Project key is unavailable.");
    }
    throw error;
  }
}
