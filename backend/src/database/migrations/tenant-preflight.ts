import type { Document } from "mongodb";

import { requireMongoDb } from "../../config/mongo";
import { COLLECTIONS } from "../collections";
import { auditAllCollectionOwnership } from "./tenant-extended-audit";
import {
  AUDITED_TENANT_COLLECTIONS,
  type CollectionOwnershipCounts,
  type MigrationPreflightReport,
} from "./tenant-preflight-types";

/** No records or IDs leave MongoDB: aggregations return counts only. */
async function aggregateCount(
  collection: string, pipeline: Document[],
): Promise<number> {
  const rows = await requireMongoDb().collection(collection)
    .aggregate<{ count: number }>([...pipeline, { $count: "count" }])
    .toArray();
  return rows[0]?.count ?? 0;
}

const ownedFilter = {
  organizationId: { $type: "string", $regex: "\\S" },
};
const missingFilter = { organizationId: { $exists: false } };

async function countOwnership(collection: string): Promise<CollectionOwnershipCounts> {
  const db = requireMongoDb().collection(collection);
  const [total, owned, missingOwner] = await Promise.all([
    db.countDocuments(),
    db.countDocuments(ownedFilter),
    db.countDocuments(missingFilter),
  ]);
  const unknownOrganization = await aggregateCount(collection, [
    { $match: ownedFilter },
    { $lookup: {
      from: COLLECTIONS.organizations,
      localField: "organizationId",
      foreignField: "_id",
      as: "matchedOrganization",
    } },
    { $match: { matchedOrganization: { $size: 0 } } },
  ]);
  return {
    collection, total, owned, missingOwner,
    invalidOwner: total - owned - missingOwner,
    unknownOrganization,
  };
}

/**
 * Count children whose project is missing or owned by another tenant.
 * The comparison uses stored _id, not a project key or client input.
 */
async function crossTenantProjectReferences(collection: string): Promise<number> {
  return aggregateCount(collection, [
    { $match: { projectId: { $type: "string", $ne: "" } } },
    { $lookup: {
      from: COLLECTIONS.projects,
      localField: "projectId",
      foreignField: "_id",
      as: "projectOwner",
    } },
    { $match: { $expr: { $or: [
      { $eq: [{ $size: "$projectOwner" }, 0] },
      { $ne: ["$organizationId", { $arrayElemAt: ["$projectOwner.organizationId", 0] }] },
    ] } } },
  ]);
}

/**
 * Read-only tenant migration preflight.
 *
 * It deliberately NEVER guesses ownership from project managers, legacy users
 * or demo fixtures, and NEVER changes records, indexes, or schema markers.
 * Output is aggregate counts only; vault ciphertext and credentials are never
 * queried or returned.
 */
export async function auditTenantOwnership(): Promise<MigrationPreflightReport> {
  const collections: CollectionOwnershipCounts[] = [];
  for (const collection of AUDITED_TENANT_COLLECTIONS) {
    collections.push(await countOwnership(collection));
  }

  const orphanMemberships = await aggregateCount(COLLECTIONS.organizationMemberships, [
    { $lookup: {
      from: COLLECTIONS.organizations,
      localField: "organizationId",
      foreignField: "_id",
      as: "organization",
    } },
    { $lookup: {
      from: COLLECTIONS.users,
      localField: "userId",
      foreignField: "_id",
      as: "user",
    } },
    { $match: { $or: [
      { organization: { $size: 0 } },
      { user: { $size: 0 } },
    ] } },
  ]);
  const nonActiveMemberships = await requireMongoDb()
    .collection(COLLECTIONS.organizationMemberships)
    .countDocuments({ status: { $ne: "active" } });

  const crossReferences: Record<string, number> = {};
  for (const collection of [
    COLLECTIONS.tasks,
    COLLECTIONS.documents,
    COLLECTIONS.announcements,
    COLLECTIONS.activity,
  ]) {
    crossReferences[collection] = await crossTenantProjectReferences(collection);
  }

  const extendedCollections = await auditAllCollectionOwnership();

  return {
    mode: "read-only",
    extendedCollections,
    schema: "tenant-ownership-v1",
    collections,
    orphanMemberships,
    nonActiveMemberships,
    crossTenantProjectReferences: crossReferences,
    safeToMigrateAutomatically: false,
  };
}
