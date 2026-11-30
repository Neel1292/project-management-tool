import type { Document } from "mongodb";

import type {
  DailySummaryPreview,
  DocumentAccess,
  DocumentFileType,
  OrgSecuritySettings,
} from "@frontend/lib/types";
import { requireMongoDb } from "../../config/mongo";
import { COLLECTIONS } from "../collections";
import type { PermissionMatrix } from "../types";
import { countWhere, findOneWhere, replaceRecord } from "./repo";

/**
 * `app_config` — the tiny, read-often documents the whole app shares.
 *
 * Five named documents live here, each with its own `_id`:
 *
 *   `meta`                  schema version + when the fixtures were seeded
 *   `orgSecuritySettings`   session timeout, SSO policy, session caps
 *   `permissionMatrix`      the role → action authorization table
 *   `enums`                 catalogs the API validates against
 *   `dailySummaryPreview`   the preview shell for /my-work summaries
 *
 * Grouping them keeps "config everything reads" in one place instead of five
 * collections with one document each, and a single `findOne` per request is
 * cheaper than five.
 */

/** Singleton names, mirroring the JSON store's top-level keys. */
const SINGLETONS = [
  "orgSecuritySettings",
  "permissionMatrix",
  "enums",
  "dailySummaryPreview",
] as const;

export type SingletonName = (typeof SINGLETONS)[number];

/** The `app_config` meta document: schema version + seed timestamp. */
export interface AppConfigMeta {
  schemaVersion: number;
  seededAt: string;
}

/** Strips MongoDB's `_id`, leaving the singleton object exactly as stored. */
function singletonFromDoc(doc: Document | null): Record<string, unknown> {
  if (!doc) return {};
  const { _id, ...rest } = doc;
  return rest;
}

/**
 * Reads one singleton by name.
 *
 * A missing document yields `{}` — the same as the old `assemble()` did — so a
 * database seeded before a field existed still boots; callers treat absent
 * fields as "use the default", exactly as they did when the key was absent
 * from the JSON file.
 */
export async function getSingleton<T>(name: SingletonName): Promise<T> {
  const doc = await findOneWhere(COLLECTIONS.appConfig, { _id: name });
  return singletonFromDoc(doc) as T;
}

/** Writes one singleton wholesale (the read-modify-write callers do). */
export async function setSingleton(
  name: SingletonName,
  value: Record<string, unknown>,
): Promise<void> {
  await replaceRecord(COLLECTIONS.appConfig, name, value);
}

/** The role → action authorization table. Read on every permission check. */
export async function getPermissionMatrix(): Promise<PermissionMatrix> {
  return getSingleton<PermissionMatrix>("permissionMatrix");
}

/** Session timeout, SSO policy, session caps. */
export async function getOrgSecuritySettings(): Promise<OrgSecuritySettings> {
  return getSingleton<OrgSecuritySettings>("orgSecuritySettings");
}

/** Enum catalogs (`documentAccess`, `documentTypes`). */
export async function getEnums(): Promise<{
  documentAccess: DocumentAccess[];
  documentTypes: DocumentFileType[];
}> {
  return getSingleton("enums");
}

/** The /my-work daily-summary preview shell. */
export async function getDailySummaryPreview(): Promise<DailySummaryPreview> {
  return getSingleton<DailySummaryPreview>("dailySummaryPreview");
}

/** The meta document, with defaults for a database seeded before v1. */
export async function getMeta(): Promise<AppConfigMeta> {
  const doc = await findOneWhere(COLLECTIONS.appConfig, { _id: "meta" });
  return {
    schemaVersion: (doc?.schemaVersion as number) ?? 0,
    seededAt: (doc?.seededAt as string) ?? "",
  };
}

/** Writes the meta document (seed, migration marker). */
export async function setMeta(meta: AppConfigMeta): Promise<void> {
  await replaceRecord(COLLECTIONS.appConfig, "meta", { ...meta });
}

/** Every singleton name — used by the seed and the round-trip tests. */
export function singletonNames(): readonly SingletonName[] {
  return SINGLETONS;
}

/** All five `app_config` documents, for the importer and the seed. */
export async function allConfigDocs(): Promise<Document[]> {
  const db = requireMongoDb();
  return db.collection(COLLECTIONS.appConfig).find({}).toArray();
}

/** Convenience: are there any users at all? (Boot seeds when empty.) */
export async function hasAnyUsers(): Promise<boolean> {
  return (await countWhere(COLLECTIONS.users)) > 0;
}
