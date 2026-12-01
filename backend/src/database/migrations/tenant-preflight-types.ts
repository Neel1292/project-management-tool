import { COLLECTIONS } from "../collections";
import type { ExtendedCollectionAudit } from "./tenant-ownership-inventory";

/**
 * Explicitly limited to the collections already opted into the tenant-aware
 * repository. A dry run must not read secrets, payload values, or identity
 * fields. Extend this inventory only with a separate ownership review.
 */
export const AUDITED_TENANT_COLLECTIONS = [
  COLLECTIONS.projects,
  COLLECTIONS.tasks,
  COLLECTIONS.documents,
  COLLECTIONS.announcements,
  COLLECTIONS.activity,
] as const;

export interface CollectionOwnershipCounts {
  collection: string;
  total: number;
  owned: number;
  missingOwner: number;
  invalidOwner: number;
  unknownOrganization: number;
}

export interface MigrationPreflightReport {
  mode: "read-only";
  schema: "tenant-ownership-v1";
  collections: CollectionOwnershipCounts[];
  /** Complete inventory: counts only, including manually mapped/sensitive collections. */
  extendedCollections: ExtendedCollectionAudit[];
  orphanMemberships: number;
  nonActiveMemberships: number;
  crossTenantProjectReferences: Record<string, number>;
  safeToMigrateAutomatically: false;
}

/**
 * All reported fields are counts. Never serialize source documents or their
 * identifiers, which can reveal customers or vault-adjacent metadata.
 */
export function migrationPreflightSummary(report: MigrationPreflightReport): string {
  return JSON.stringify(report, null, 2);
}
