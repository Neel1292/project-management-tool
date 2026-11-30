import { rolePermissionMatrix } from "@frontend/lib/mock/roles";
import { orgSecuritySettings } from "@frontend/lib/mock/security";

import { requireMongoDb } from "../../config/mongo";
import { ALL_COLLECTION_NAMES, COLLECTIONS } from "../collections";
import { SCHEMA_VERSION } from "../schema";
import { DOCUMENT_ACCESS_VALUES, DOCUMENT_TYPE_VALUES } from "./fixtures";
import { getMeta } from "../repositories/appConfig";
import { countWhere, withTransaction } from "../repositories/repo";

/**
 * Initialize a NEW production installation with non-sensitive configuration
 * only. Never copy development accounts, projects, vault data or credentials.
 *
 * This intentionally does not use buildSeed() or resetDatabase(): a failure
 * must never erase existing customer data and a deployment must never
 * generate demonstration identities as part of onboarding.
 *
 * Returns true if initialized, false when a schema marker already exists.
 */
export async function bootstrapEmptyProductionDatabase(): Promise<boolean> {
  const meta = await getMeta();
  if (meta.schemaVersion !== 0) {
    if (meta.schemaVersion > SCHEMA_VERSION) {
      throw new Error("Database schema is newer than this server version.");
    }
    return false;
  }

  // An absent meta row does NOT prove the database is new. A previous partial
  // import could contain user data. Refuse rather than overwriting it.
  for (const collection of ALL_COLLECTION_NAMES) {
    if (await countWhere(collection as (typeof COLLECTIONS)[keyof typeof COLLECTIONS]) > 0) {
      throw new Error(
        "Production bootstrap refused: database contains records without a schema marker. " +
        "Investigate and repair the import before starting the API.",
      );
    }
  }

  const db = requireMongoDb();
  await withTransaction(async (session) => {
    // Recheck inside the transaction to guard against an interrupted boot.
    const existing = await db.collection<{ _id: string; [field: string]: unknown }>(COLLECTIONS.appConfig).findOne(
      { _id: "meta" }, { session },
    );
    if (existing) {
      throw new Error("Production bootstrap refused: schema marker appeared concurrently.");
    }
    await db.collection<{ _id: string; [field: string]: unknown }>(COLLECTIONS.appConfig).insertMany([
      { _id: "meta", schemaVersion: SCHEMA_VERSION, seededAt: "" },
      { _id: "orgSecuritySettings", ...structuredClone(orgSecuritySettings),
        ssoProvider: "", ssoStatus: "available", ipAllowlist: [],
        updatedById: "system", updatedAt: new Date().toISOString() },
      { _id: "permissionMatrix", ...structuredClone(rolePermissionMatrix) },
      { _id: "enums", documentAccess: [...DOCUMENT_ACCESS_VALUES], documentTypes: [...DOCUMENT_TYPE_VALUES] },
      { _id: "dailySummaryPreview", completed: 0, inProgress: 0,
        blocked: 0, projectsWorkedOn: [], items: [], draftSummary: "",
        syncedLabel: "Not synced yet" },
    ], { session });
  });
  console.info("[bootstrap] Production configuration initialized; no demo identities or credentials created.");
  return true;
}
