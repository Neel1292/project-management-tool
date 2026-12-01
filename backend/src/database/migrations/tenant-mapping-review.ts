import { requireMongoDb } from "../../config/mongo";
import { COLLECTIONS } from "../collections";

/**
 * Operator-supplied, explicit legacy-project ownership decisions.
 * This module is ONLY a validation/dry-run tool: it cannot write ownership.
 * Never infer ownership from managerId, userId, role, or the first tenant.
 */
export interface OwnershipMappingManifest {
  schema: "worksphere-tenant-mapping-v1";
  projectAssignments: Array<{ projectId: string; organizationId: string }>;
}

export interface OwnershipMappingReview {
  mode: "read-only";
  manifestSchema: "worksphere-tenant-mapping-v1";
  totalProjects: number;
  mappedProjects: number;
  missingMappings: number;
  duplicateMappings: number;
  unknownProjects: number;
  unknownOrganizations: number;
  existingOwnerConflicts: number;
  missingProjectReferences: number;
  readyForWriteMigration: false;
}

function validId(id: unknown): id is string {
  return typeof id === "string" && id.trim().length > 0 && id === id.trim();
}

/**
 * Validate untrusted JSON shape before any DB access. Reject additional
 * properties so a manifest cannot accidentally become a covert update payload.
 */
export function parseOwnershipManifest(value: unknown): OwnershipMappingManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid tenant ownership mapping manifest.");
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).sort().join(",") !== "projectAssignments,schema" ||
    record.schema !== "worksphere-tenant-mapping-v1" ||
    !Array.isArray(record.projectAssignments) ||
    record.projectAssignments.length > 100000
  ) {
    throw new Error("Invalid tenant ownership mapping manifest.");
  }
  for (const row of record.projectAssignments) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("Invalid tenant project mapping entry.");
    }
    const entry = row as Record<string, unknown>;
    if (
      Object.keys(entry).sort().join(",") !== "organizationId,projectId" ||
      !validId(entry.projectId) ||
      !validId(entry.organizationId)
    ) {
      throw new Error("Invalid tenant project mapping entry.");
    }
  }
  return value as OwnershipMappingManifest;
}

/**
 * Read only _id, organizationId and projectId fields; return counts only.
 * Every existing project must have exactly one explicit mapping; a pre-existing
 * different owner is a blocker rather than an instruction to overwrite it.
 *
 * No mutation capability is imported. A green result still requires backups,
 * an approved rollout and a separately reviewed write migration.
 */
export async function reviewOwnershipMapping(
  manifest: OwnershipMappingManifest,
): Promise<OwnershipMappingReview> {
  const parsed = parseOwnershipManifest(manifest);
  const db = requireMongoDb();
  const projects = await db.collection<{ _id: string; organizationId?: unknown }>(COLLECTIONS.projects)
    .find({}, { projection: { _id: 1, organizationId: 1 } }).toArray();
  const organizations = await db.collection<{ _id: string }>(COLLECTIONS.organizations)
    .find({}, { projection: { _id: 1 } }).toArray();

  const projectOwners = new Map(projects.map((p) => [p._id, p.organizationId]));
  const organizationIds = new Set(organizations.map((org) => org._id));
  const proposed = new Map<string, string>();
  let duplicateMappings = 0;
  let unknownProjects = 0;
  let unknownOrganizations = 0;
  let existingOwnerConflicts = 0;

  for (const row of parsed.projectAssignments) {
    if (proposed.has(row.projectId)) {
      duplicateMappings += 1;
      continue;
    }
    proposed.set(row.projectId, row.organizationId);
    if (!projectOwners.has(row.projectId)) unknownProjects += 1;
    if (!organizationIds.has(row.organizationId)) unknownOrganizations += 1;
    const owner = projectOwners.get(row.projectId);
    if (owner !== undefined && owner !== row.organizationId) {
      existingOwnerConflicts += 1;
    }
  }

  const missingMappings = projects.filter((p) => !proposed.has(p._id)).length;

  // Existing project references also need reconciliation before an ownership
  // migration. This is a count only; no identifiers are printed.
  const refCollections = [
    COLLECTIONS.tasks, COLLECTIONS.documents, COLLECTIONS.vaultItems,
    COLLECTIONS.projectRoleAssignments, COLLECTIONS.activity,
  ];
  let missingProjectReferences = 0;
  for (const collection of refCollections) {
    const rows = await db.collection(collection).aggregate<{ count: number }>([
      { $match: { projectId: { $exists: true } } },
      { $lookup: {
        from: COLLECTIONS.projects,
        localField: "projectId",
        foreignField: "_id",
        as: "linkedProject",
      } },
      { $match: { linkedProject: { $size: 0 } } },
      { $count: "count" },
    ]).toArray();
    missingProjectReferences += rows[0]?.count ?? 0;
  }

  return {
    mode: "read-only",
    manifestSchema: "worksphere-tenant-mapping-v1",
    totalProjects: projects.length,
    mappedProjects: projects.length - missingMappings,
    missingMappings,
    duplicateMappings,
    unknownProjects,
    unknownOrganizations,
    existingOwnerConflicts,
    missingProjectReferences,
    readyForWriteMigration: false,
  };
}
