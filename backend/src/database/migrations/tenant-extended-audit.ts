import type { Document } from "mongodb";

import { requireMongoDb } from "../../config/mongo";
import { COLLECTIONS } from "../collections";
import {
  assertInventoryComplete,
  OWNERSHIP_INVENTORY,
  type ExtendedCollectionAudit,
  type OwnershipInventoryEntry,
} from "./tenant-ownership-inventory";

/** Query only counts; never materialize customer or encrypted values in Node. */
async function countAggregation(collection: string, pipeline: Document[]): Promise<number> {
  const rows = await requireMongoDb().collection(collection)
    .aggregate<{ count: number }>([...pipeline, { $count: "count" }]).toArray();
  return rows[0]?.count ?? 0;
}

const nonEmptyTenant = { organizationId: { $type: "string", $regex: "\\S" } };
const validReference = (field: string): Document => ({
  [field]: { $type: "string", $regex: "\\S" },
});

function relationshipTarget(entry: OwnershipInventoryEntry): string {
  return entry.relationshipField === "projectId"
    ? COLLECTIONS.projects
    : COLLECTIONS.users;
}

/**
 * All known collections are reported, including secret storage. For sensitive
 * collections (vault payloads, user identities, integrations) this audit reads
 * ONLY countDocuments/aggregate($count), never finds or logs actual records.
 *
 * A reference check is an existence diagnostic, NOT a proof of tenant
 * ownership. Projects must additionally be migrated and tenant-checked.
 */
export async function auditAllCollectionOwnership(): Promise<ExtendedCollectionAudit[]> {
  assertInventoryComplete();
  const db = requireMongoDb();
  const results: ExtendedCollectionAudit[] = [];
  for (const entry of OWNERSHIP_INVENTORY) {
    const collection = db.collection(entry.collection);
    const total = await collection.countDocuments();
    const result: ExtendedCollectionAudit = {
      collection: entry.collection,
      ownership: entry.ownership,
      total,
      // Even rows with a present key need a verified ownership mapping.
      requiresManualMapping: entry.ownership !== "system",
    };

    if (entry.ownership === "tenant" || entry.ownership === "project") {
      result.missingOrInvalidTenantKey = total -
        await collection.countDocuments(nonEmptyTenant);
    }

    if (entry.relationshipField) {
      const reference = validReference(entry.relationshipField);
      result.missingOrInvalidReference = total -
        await collection.countDocuments(reference);
      result.danglingReference = await countAggregation(entry.collection, [
        { $match: reference },
        { $lookup: {
          from: relationshipTarget(entry),
          localField: entry.relationshipField,
          foreignField: "_id",
          as: "linked",
        } },
        { $match: { linked: { $size: 0 } } },
      ]);
    }

    results.push(result);
  }
  return results;
}
