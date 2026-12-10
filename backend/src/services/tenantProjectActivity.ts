import type { ActivityItem } from "@frontend/lib/types";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { forbidden, notFound } from "../http/errors";
import type { ListOptions } from "../http/pagination";

/** A narrow allowlist deliberately excludes arbitrary metadata and vault events. */
const VISIBLE_TYPES = [
  "task_completed", "pr_created", "document_uploaded",
  "announcement", "member_added",
] as const;

export type TenantProjectActivitySummary = Pick<
  ActivityItem, "id" | "projectId" | "type" | "title" | "description" | "userId" | "createdAt"
>;

/**
 * Opt-in tenant-safe activity history. The legacy project feed filters only
 * by project ID and may return migrated records without organizationId.
 * No legacy fallback, raw metadata, credentials, or vault-related entries.
 */
export async function listTenantProjectActivity(
  scope: TenantScope,
  projectId: string,
  { limit, offset }: ListOptions,
): Promise<TenantProjectActivitySummary[]> {
  const db = requireMongoDb();
  const membership = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne({
    organizationId: scope.organizationId,
    userId: scope.actorId,
    status: "active",
  });
  if (!membership) throw forbidden("An active organization membership is required.");

  const parent = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(
    withTenantFilter(scope, { _id: projectId }),
    { projection: { _id: 1 } },
  );
  if (!parent) throw notFound("Project not found.");

  const assignment = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
    withTenantFilter(scope, { projectId, userId: scope.actorId }),
    { projection: { overrides: 1 } },
  );
  if (!assignment || assignment.overrides?.["project.view"] !== "allow") throw forbidden();

  const records = await db.collection<AnyDoc>(COLLECTIONS.activity)
    .find(withTenantFilter(scope, { projectId, type: { $in: [...VISIBLE_TYPES] } }), {
      projection: {
        id: 1, projectId: 1, type: 1, title: 1,
        description: 1, userId: 1, createdAt: 1,
      },
    })
    .sort({ createdAt: -1, _id: -1 })
    .skip(offset).limit(limit).toArray();

  return records.map(row => ({
    id: typeof row.id === "string" ? row.id : String(row._id),
    projectId: row.projectId,
    type: row.type,
    title: row.title,
    description: row.description,
    userId: row.userId,
    createdAt: row.createdAt,
  }));
}
