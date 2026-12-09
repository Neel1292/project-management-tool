import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";
import type { ListOptions } from "../http/pagination";

export interface TenantProjectMemberSummary {
  userId: string;
  roleId: string;
  access: "manager" | "viewer" | "contributor";
}

/**
 * Explicit tenant-only member directory. Validate live membership, project
 * ownership and the actor's project.view grant before reading any member data.
 * Never return raw user, membership or role-assignment documents.
 *
 * Reject inconsistent tenant ownership rather than silently displaying
 * corrupted/partially migrated member and permission rosters.
 */
export async function listTenantProjectMembers(
  scope: TenantScope, projectId: string, { limit, offset }: ListOptions,
): Promise<TenantProjectMemberSummary[]> {
  const db = requireMongoDb();
  const member = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne({
    organizationId: scope.organizationId, userId: scope.actorId, status: "active",
  });
  if (!member) throw forbidden("An active organization membership is required.");

  const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(
    withTenantFilter(scope, { _id: projectId }),
    { projection: { _id: 1, managerId: 1, memberIds: 1 } },
  );
  if (!project) throw notFound("Project not found.");

  const assignments = db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
  const actorAssignment = await assignments.findOne(
    withTenantFilter(scope, { projectId, userId: scope.actorId }),
  );
  if (!actorAssignment || actorAssignment.overrides?.["project.view"] !== "allow") throw forbidden();

  if (!Array.isArray(project.memberIds) ||
      project.memberIds.some((id: unknown) => typeof id !== "string" || !id) ||
      new Set(project.memberIds).size !== project.memberIds.length ||
      !project.memberIds.includes(project.managerId)) {
    throw conflict("Project roster requires ownership review.");
  }

  const allAssignments = await assignments.find(
    { projectId },
    { projection: { _id: 1, userId: 1, organizationId: 1, roleId: 1, overrides: 1 } },
  ).toArray();
  if (allAssignments.length !== project.memberIds.length ||
      allAssignments.some(record =>
        record.organizationId !== scope.organizationId ||
        !project.memberIds.includes(record.userId) ||
        (record.userId === project.managerId) !== (record.roleId === "project_manager")
      ) ||
      new Set(allAssignments.map(record => record.userId)).size !== allAssignments.length) {
    throw conflict("Project member assignments require ownership review.");
  }

  // An inactive organization member must not remain visible as an active
  // project member, even when the project's historical roster still mentions
  // them. Do not expose identities from the global user directory.
  const active = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).find({
    organizationId: scope.organizationId,
    userId: { $in: project.memberIds },
    status: "active",
  }, { projection: { userId: 1 } }).toArray();
  const activeIds = new Set(active.map(record => record.userId));
  return allAssignments
    .filter(record => activeIds.has(record.userId))
    .map(record => ({
      userId: record.userId as string,
      roleId: record.roleId as string,
      access: record.userId === project.managerId ? "manager" as const :
        record.overrides?.["task.create"] === "allow" ? "contributor" as const : "viewer" as const,
    }))
    .sort((a, b) => a.userId.localeCompare(b.userId))
    .slice(offset, offset + limit);
}
