import type { Project, ProjectStatus } from "@frontend/lib/types";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { badRequest, conflict, forbidden, notFound } from "../http/errors";

/**
 * Project editing is intentionally narrower than the legacy project PATCH:
 * no key rotation, manager reassignment, member roster, integration settings
 * or cross-collection writes without independent tenant-aware flows.
 */
export interface TenantProjectEdit {
  name?: string;
  description?: string;
  status?: ProjectStatus;
  iconColor?: string;
  startDate?: string;
  targetDate?: string;
}
export type TenantProjectEditSummary = Pick<Project, "id" | "key" | "name" | "status">;

/**
 * Enforce live membership and an explicit tenant-owned project.edit permission
 * inside a transaction. Ownership is always derived from the selected session
 * organization; no client-provided organizationId can change the write target.
 *
 * Archived projects are immutable except for a status-only restoration; all
 * other fields must be changed after restoration.
 */
export async function editTenantProject(
  scope: TenantScope, projectId: string, patch: TenantProjectEdit,
): Promise<TenantProjectEditSummary> {
  const changes = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  if (Object.keys(changes).length === 0) throw badRequest("At least one project field is required.");

  const db = requireMongoDb();
  const projectFilter = withTenantFilter(scope, { _id: projectId });
  return withTransaction(async session => {
    const member = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: scope.actorId, status: "active" },
      { session },
    );
    if (!member) throw forbidden("An active organization membership is required.");

    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(projectFilter, { session });
    if (!project) throw notFound("Project not found.");
    const assignment = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
      withTenantFilter(scope, { projectId, userId: scope.actorId }), { session },
    );
    if (!assignment || assignment.overrides?.["project.edit"] !== "allow") throw forbidden();

    if (project.status === "archived" &&
      !(Object.keys(changes).length === 1 && changes.status !== "archived" && changes.status !== undefined)) {
      throw conflict("Archived projects can only be restored with a status-only update.");
    }
    const timestamp = nowIso();
    const result = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      projectFilter, { $set: { ...changes, lastActivity: timestamp } }, { session },
    );
    if (result.matchedCount !== 1) throw notFound("Project not found.");

    return {
      id: project.id,
      key: project.key,
      name: typeof changes.name === "string" ? changes.name : project.name,
      status: (changes.status ?? project.status) as ProjectStatus,
    };
  });
}
