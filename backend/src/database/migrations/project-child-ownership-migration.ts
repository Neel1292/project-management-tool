import type { ClientSession } from "mongodb";

import { requireMongoDb } from "../../config/mongo";
import { COLLECTIONS } from "../collections";
import { withTransaction } from "../repositories/repo";
import {
  parseOwnershipManifest,
  type OwnershipMappingManifest,
} from "./tenant-mapping-review";
import {
  ownershipManifestSha256,
  type ProjectOwnershipApproval,
} from "./project-ownership-migration";

/**
 * Only collections whose rows must have a concrete projectId. Do not add
 * documents, activity, announcements or vault payloads without separately
 * proving their ownership models and encryption implications.
 */
export const PROJECT_CHILD_COLLECTIONS = [
  COLLECTIONS.tasks,
  COLLECTIONS.taskComments,
  COLLECTIONS.vaultItems,
  COLLECTIONS.projectRoleAssignments,
] as const;

export const MAX_CHILD_ROWS_PER_TRANSACTION = 1000;

export interface ProjectChildOwnershipResult {
  mode: "explicit-project-children";
  projectsVerified: number;
  rowsAssigned: number;
  rowsAlreadyOwned: number;
  collectionCounts: Record<string, number>;
}

/**
 * The operator assertion does not itself prove that the database backup
 * exists. This component is deliberately not connected to an executable CLI,
 * application startup, HTTP or background jobs.
 *
 * The whole project + dependent row set is rechecked inside one transaction.
 * Missing/foreign parent references and conflicting owners abort all writes.
 * Bounded transactions avoid silently spanning an arbitrarily large dataset.
 */
export async function applyApprovedProjectChildOwnership(
  input: OwnershipMappingManifest,
  approval: ProjectOwnershipApproval,
): Promise<ProjectChildOwnershipResult> {
  const manifest = parseOwnershipManifest(input);
  const db = requireMongoDb();
  if (
    approval?.backupRestoredAndVerified !== true ||
    approval.expectedDatabase !== db.databaseName ||
    !/^[a-f0-9]{64}$/.test(approval.expectedManifestSha256) ||
    approval.expectedManifestSha256 !== ownershipManifestSha256(manifest)
  ) {
    throw new Error("Child ownership migration refused: database, backup and mapping approval required.");
  }

  return withTransaction(async (session: ClientSession) => {
    const projects = db.collection<{ _id: string; organizationId?: unknown }>(COLLECTIONS.projects);
    const projectRows = await projects.find({}, {
      session, projection: { _id: 1, organizationId: 1 },
    }).toArray();
    const mapping = new Map(manifest.projectAssignments.map(({ projectId, organizationId }) =>
      [projectId, organizationId]));
    if (
      projectRows.length === 0 ||
      mapping.size !== manifest.projectAssignments.length ||
      mapping.size !== projectRows.length
    ) {
      throw new Error("Child ownership migration refused: project mapping is incomplete or duplicated.");
    }

    for (const project of projectRows) {
      const expected = mapping.get(project._id);
      if (!expected || project.organizationId !== expected) {
        throw new Error("Child ownership migration refused: parent ownership is not verified.");
      }
    }

    const collectionCounts: Record<string, number> = {};
    let rowsAssigned = 0;
    let rowsAlreadyOwned = 0;
    let totalRows = 0;
    for (const name of PROJECT_CHILD_COLLECTIONS) {
      const collection = db.collection<{
        _id: string;
        projectId?: unknown;
        organizationId?: unknown;
      }>(name);
      const rows = await collection.find({}, {
        session, projection: { _id: 1, projectId: 1, organizationId: 1 },
      }).toArray();
      totalRows += rows.length;
      if (totalRows > MAX_CHILD_ROWS_PER_TRANSACTION) {
        throw new Error("Child ownership migration refused: transaction row limit exceeded.");
      }
      // Validate ALL rows before updating any, with transaction rollback as a
      // second guarantee. No row is allowed to borrow a tenant from its actor.
      for (const row of rows) {
        if (typeof row.projectId !== "string" || !mapping.has(row.projectId)) {
          throw new Error("Child ownership migration refused: orphaned or missing project reference.");
        }
        const expected = mapping.get(row.projectId)!;
        if (row.organizationId !== undefined && row.organizationId !== expected) {
          throw new Error("Child ownership migration refused: conflicting child owner.");
        }
      }

      for (const row of rows) {
        const expected = mapping.get(row.projectId as string)!;
        if (row.organizationId === expected) {
          rowsAlreadyOwned += 1;
          continue;
        }
        const updated = await collection.updateOne(
          { _id: row._id, projectId: row.projectId, organizationId: { $exists: false } },
          { $set: { organizationId: expected } }, { session },
        );
        if (updated.modifiedCount !== 1) {
          throw new Error("Child ownership migration refused: concurrent update.");
        }
        rowsAssigned += 1;
      }
      // Reconcile within the same transaction, including every id and tenant.
      for (const row of rows) {
        if (await collection.countDocuments({
          _id: row._id, organizationId: mapping.get(row.projectId as string),
        }, { session }) !== 1) {
          throw new Error("Child ownership migration refused: reconciliation failure.");
        }
      }
      collectionCounts[name] = rows.length;
    }

    return {
      mode: "explicit-project-children",
      projectsVerified: projectRows.length,
      rowsAssigned,
      rowsAlreadyOwned,
      collectionCounts,
    };
  });
}
