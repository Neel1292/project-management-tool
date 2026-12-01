import type { ClientSession } from "mongodb";

import { requireMongoDb } from "../../config/mongo";
import { COLLECTIONS } from "../collections";
import { withTransaction } from "../repositories/repo";
import { parseOwnershipManifest, type OwnershipMappingManifest } from "./tenant-mapping-review";
import {
  ownershipManifestSha256,
  type ProjectOwnershipApproval,
} from "./project-ownership-migration";

/**
 * Documents and activity have different ownership semantics from the strict
 * project children in PR #22. A document may be organization-wide (null
 * projectId); in that case ownership must be independently recorded and is
 * NEVER inferred from its author or from a first/only organization.
 *
 * Library-only migration, with no startup, HTTP or executable entrypoint.
 */
export const PROJECT_METADATA_COLLECTIONS = [
  COLLECTIONS.documents,
  COLLECTIONS.activity,
] as const;
export const MAX_METADATA_ROWS_PER_TRANSACTION = 1000;

export interface MetadataOwnershipMigrationResult {
  mode: "project-metadata-only";
  projectRowsVerified: number;
  projectLinkedAssigned: number;
  projectLinkedAlreadyOwned: number;
  organizationDocumentsVerified: number;
  collectionCounts: Record<string, number>;
}

type MetadataRow = {
  _id: string;
  projectId?: unknown;
  organizationId?: unknown;
};

/**
 * Only project-linked documents/activity receive a new owner.
 * Organization-level documents must already carry a real, known organization
 * ID. An activity record without a project cannot be safely mapped here.
 *
 * Entire set is validated and conditionally changed under one transaction;
 * any conflicting/missing reference aborts the whole migration.
 */
export async function applyApprovedProjectMetadataOwnership(
  input: OwnershipMappingManifest,
  approval: ProjectOwnershipApproval,
): Promise<MetadataOwnershipMigrationResult> {
  const manifest = parseOwnershipManifest(input);
  const db = requireMongoDb();
  if (
    approval?.backupRestoredAndVerified !== true ||
    approval.expectedDatabase !== db.databaseName ||
    !/^[a-f0-9]{64}$/.test(approval.expectedManifestSha256) ||
    approval.expectedManifestSha256 !== ownershipManifestSha256(manifest)
  ) {
    throw new Error("Metadata ownership migration refused: database, backup and manifest approval required.");
  }

  return withTransaction(async (session: ClientSession) => {
    const projectCollection = db.collection<{ _id: string; organizationId?: unknown }>(COLLECTIONS.projects);
    const projectRows = await projectCollection.find({}, {
      session, projection: { _id: 1, organizationId: 1 },
    }).toArray();
    const expectedOwners = new Map(manifest.projectAssignments.map(
      ({ projectId, organizationId }) => [projectId, organizationId],
    ));
    if (
      projectRows.length === 0 ||
      expectedOwners.size !== projectRows.length ||
      manifest.projectAssignments.length !== expectedOwners.size
    ) {
      throw new Error("Metadata ownership migration refused: incomplete project mapping.");
    }
    for (const project of projectRows) {
      if (!expectedOwners.has(project._id) ||
        project.organizationId !== expectedOwners.get(project._id)) {
        throw new Error("Metadata ownership migration refused: unverified parent ownership.");
      }
    }

    const knownOrgs = new Set((await db.collection<{ _id: string }>(COLLECTIONS.organizations)
      .find({}, { session, projection: { _id: 1 } }).toArray()).map((row) => row._id));
    // Do not treat a syntactically correct tenant ID as legitimate if the
    // organization was removed after the project-only migration.
    for (const organizationId of expectedOwners.values()) {
      if (!knownOrgs.has(organizationId)) {
        throw new Error("Metadata ownership migration refused: parent organization missing.");
      }
    }

    let total = 0;
    let projectLinkedAssigned = 0;
    let projectLinkedAlreadyOwned = 0;
    let organizationDocumentsVerified = 0;
    const collectionCounts: Record<string, number> = {};
    for (const name of PROJECT_METADATA_COLLECTIONS) {
      const collection = db.collection<MetadataRow>(name);
      const rows = await collection.find({}, {
        session, projection: { _id: 1, projectId: 1, organizationId: 1 },
      }).toArray();
      total += rows.length;
      if (total > MAX_METADATA_ROWS_PER_TRANSACTION) {
        throw new Error("Metadata ownership migration refused: transaction row limit exceeded.");
      }

      // Validate before writing. A null project ID is meaningful only for an
      // explicitly organization-owned document, never an activity.
      for (const row of rows) {
        if (row.projectId === null && name === COLLECTIONS.documents) {
          if (typeof row.organizationId !== "string" ||
            !knownOrgs.has(row.organizationId)) {
            throw new Error("Metadata ownership migration refused: unowned organization document.");
          }
          continue;
        }
        if (typeof row.projectId !== "string" ||
          !expectedOwners.has(row.projectId)) {
          throw new Error("Metadata ownership migration refused: unresolved project reference.");
        }
        const expected = expectedOwners.get(row.projectId)!;
        if (row.organizationId !== undefined && row.organizationId !== expected) {
          throw new Error("Metadata ownership migration refused: conflicting owner.");
        }
      }

      for (const row of rows) {
        if (row.projectId === null) {
          organizationDocumentsVerified += 1;
          continue;
        }
        const expected = expectedOwners.get(row.projectId as string)!;
        if (row.organizationId === expected) {
          projectLinkedAlreadyOwned += 1;
          continue;
        }
        const updated = await collection.updateOne(
          { _id: row._id, projectId: row.projectId, organizationId: { $exists: false } },
          { $set: { organizationId: expected } }, { session },
        );
        if (updated.modifiedCount !== 1) {
          throw new Error("Metadata ownership migration refused: concurrent modification.");
        }
        projectLinkedAssigned += 1;
      }

      // Verify the exact rows, never just aggregate totals, before commit.
      for (const row of rows) {
        const expected = row.projectId === null
          ? row.organizationId
          : expectedOwners.get(row.projectId as string);
        if (await collection.countDocuments({
          _id: row._id, projectId: row.projectId, organizationId: expected,
        }, { session }) !== 1) {
          throw new Error("Metadata ownership migration refused: reconciliation failure.");
        }
      }
      collectionCounts[name] = rows.length;
    }

    return {
      mode: "project-metadata-only",
      projectRowsVerified: projectRows.length,
      projectLinkedAssigned,
      projectLinkedAlreadyOwned,
      organizationDocumentsVerified,
      collectionCounts,
    };
  });
}
