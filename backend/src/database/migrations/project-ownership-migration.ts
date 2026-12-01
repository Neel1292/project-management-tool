import { createHash } from "node:crypto";
import type { ClientSession } from "mongodb";

import { requireMongoDb } from "../../config/mongo";
import { COLLECTIONS } from "../collections";
import { withTransaction } from "../repositories/repo";
import {
  parseOwnershipManifest,
  reviewOwnershipMapping,
  type OwnershipMappingManifest,
  type OwnershipMappingReview,
} from "./tenant-mapping-review";

/**
 * This stage assigns ONLY verified ownership to projects. It does NOT migrate
 * dependent records, user memberships, encryption AAD, or API authorization.
 * It is never called at API startup and must not be used to enable signup.
 */

export interface ProjectOwnershipMigrationResult {
  mode: "explicit-project-only";
  projectsAssigned: number;
  projectsAlreadyOwned: number;
  projectCount: number;
  complete: true;
}

export interface ProjectOwnershipApproval {
  /** Human-controlled approval from a separately verified backup/restore. */
  backupRestoredAndVerified: true;
  /** Operator-provided fingerprint of the reviewed manifest. */
  expectedManifestSha256: string;
  /** Prevent accidental execution against a different connected database. */
  expectedDatabase: string;
}

export function ownershipManifestSha256(manifest: OwnershipMappingManifest): string {
  const parsed = parseOwnershipManifest(manifest);
  // Canonicalize order: the same reviewed decisions have one stable digest.
  const assignments = [...parsed.projectAssignments]
    .sort((a, b) => a.projectId.localeCompare(b.projectId))
    .map(({ projectId, organizationId }) => ({ projectId, organizationId }));
  return createHash("sha256").update(JSON.stringify({
    schema: parsed.schema,
    projectAssignments: assignments,
  })).digest("hex");
}

export function assertCleanMappingReview(review: OwnershipMappingReview): void {
  if (
    review.totalProjects === 0 ||
    review.mappedProjects !== review.totalProjects ||
    review.missingMappings !== 0 ||
    review.duplicateMappings !== 0 ||
    review.unknownProjects !== 0 ||
    review.unknownOrganizations !== 0 ||
    review.existingOwnerConflicts !== 0 ||
    review.missingProjectReferences !== 0
  ) {
    throw new Error("Project ownership migration refused: mapping review contains unresolved issues.");
  }
}

/**
 * Explicitly authorized, transaction-guarded project-only migration.
 *
 * Check and write within one MongoDB transaction to prevent stale review
 * decisions from overwriting newly assigned project owners. Existing owners
 * can only match the approved mapping; they are never silently changed.
 *
 * WARNING: This does NOT authorize switching tenant-facing APIs on. Every
 * dependent record still requires its own evidence-backed tenant migration.
 */
export async function applyApprovedProjectOwnership(
  manifest: OwnershipMappingManifest,
  approval: ProjectOwnershipApproval,
): Promise<ProjectOwnershipMigrationResult> {
  const parsed = parseOwnershipManifest(manifest);
  const db = requireMongoDb();

  if (
    approval?.backupRestoredAndVerified !== true ||
    approval.expectedDatabase !== db.databaseName ||
    !/^[a-f0-9]{64}$/.test(approval.expectedManifestSha256) ||
    approval.expectedManifestSha256 !== ownershipManifestSha256(parsed)
  ) {
    throw new Error("Project ownership migration refused: explicit backup, database and manifest approval required.");
  }

  // Preflight outside the transaction for diagnostic feedback only. The
  // transaction independently rechecks critical invariants before writing.
  assertCleanMappingReview(await reviewOwnershipMapping(parsed));

  return withTransaction(async (session: ClientSession) => {
    const collection = db.collection<{ _id: string; organizationId?: unknown }>(COLLECTIONS.projects);
    const organizationCollection = db.collection<{ _id: string }>(COLLECTIONS.organizations);

    const existing = await collection.find({}, {
      session, projection: { _id: 1, organizationId: 1 },
    }).toArray();
    const approvedOwners = new Map(parsed.projectAssignments.map((entry) => [
      entry.projectId, entry.organizationId,
    ]));
    if (
      existing.length !== approvedOwners.size ||
      new Set(parsed.projectAssignments.map((item) => item.projectId)).size !== approvedOwners.size
    ) {
      throw new Error("Project ownership migration refused: project set changed since review.");
    }

    let projectsAssigned = 0;
    let projectsAlreadyOwned = 0;

    for (const project of existing) {
      const expectedOwner = approvedOwners.get(project._id);
      if (!expectedOwner) {
        throw new Error("Project ownership migration refused: unmapped project found.");
      }
      const org = await organizationCollection.findOne(
        { _id: expectedOwner }, { session, projection: { _id: 1 } },
      );
      if (!org) {
        throw new Error("Project ownership migration refused: organization missing.");
      }

      if (project.organizationId === expectedOwner) {
        projectsAlreadyOwned += 1;
        continue;
      }
      if (project.organizationId !== undefined) {
        throw new Error("Project ownership migration refused: conflicting existing owner.");
      }
      const result = await collection.updateOne(
        { _id: project._id, organizationId: { $exists: false } },
        { $set: { organizationId: expectedOwner } },
        { session },
      );
      if (result.matchedCount !== 1 || result.modifiedCount !== 1) {
        throw new Error("Project ownership migration refused: concurrent modification.");
      }
      projectsAssigned += 1;
    }

    // Verify all reviewed ownership decisions within the SAME transaction.
    for (const { projectId, organizationId } of parsed.projectAssignments) {
      const count = await collection.countDocuments(
        { _id: projectId, organizationId }, { session },
      );
      if (count !== 1) throw new Error("Project ownership reconciliation failed.");
    }
    return {
      mode: "explicit-project-only",
      projectsAssigned,
      projectsAlreadyOwned,
      projectCount: existing.length,
      complete: true,
    };
  });
}
