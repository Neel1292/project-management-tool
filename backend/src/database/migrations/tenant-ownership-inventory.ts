import { ALL_COLLECTION_NAMES, COLLECTIONS } from "../collections";

/**
 * A complete classification of known MongoDB collections. This inventory is
 * intentionally independent of authorization: it documents what must be
 * migrated and audited, not what tenant members can currently access.
 *
 * "manual" means a relationship cannot be safely inferred from a uniform
 * organizationId / projectId / userId field, e.g. vault payload composite IDs.
 * Never derive tenant ownership from customer secret or credential content.
 */
export type OwnershipClass =
  | "tenant"
  | "project"
  | "identity"
  | "system"
  | "manual";

export interface OwnershipInventoryEntry {
  collection: string;
  ownership: OwnershipClass;
  relationshipField?: "projectId" | "userId";
}

export const OWNERSHIP_INVENTORY: readonly OwnershipInventoryEntry[] = [
  { collection: COLLECTIONS.users, ownership: "identity" },
  { collection: COLLECTIONS.projects, ownership: "tenant" },
  { collection: COLLECTIONS.tasks, ownership: "project", relationshipField: "projectId" },
  { collection: COLLECTIONS.taskComments, ownership: "manual" },
  { collection: COLLECTIONS.authSessions, ownership: "identity", relationshipField: "userId" },
  { collection: COLLECTIONS.vaultItems, ownership: "project", relationshipField: "projectId" },
  { collection: COLLECTIONS.vaultPayloads, ownership: "manual" },
  { collection: COLLECTIONS.commonVaultItems, ownership: "tenant" },
  { collection: COLLECTIONS.auditLogs, ownership: "manual" },
  { collection: COLLECTIONS.notifications, ownership: "identity", relationshipField: "userId" },
  { collection: COLLECTIONS.documents, ownership: "project", relationshipField: "projectId" },
  { collection: COLLECTIONS.announcements, ownership: "manual" },
  { collection: COLLECTIONS.activity, ownership: "project", relationshipField: "projectId" },
  { collection: COLLECTIONS.projectRoleAssignments, ownership: "project", relationshipField: "projectId" },
  { collection: COLLECTIONS.dailySummaries, ownership: "identity", relationshipField: "userId" },
  { collection: COLLECTIONS.globalConnections, ownership: "tenant" },
  { collection: COLLECTIONS.connectedAccounts, ownership: "manual" },
  { collection: COLLECTIONS.userSessions, ownership: "identity", relationshipField: "userId" },
  { collection: COLLECTIONS.integrationCatalog, ownership: "system" },
  { collection: COLLECTIONS.jiraRemoteProjects, ownership: "tenant" },
  { collection: COLLECTIONS.miroAvailableBoards, ownership: "tenant" },
  { collection: COLLECTIONS.appConfig, ownership: "manual" },
  { collection: COLLECTIONS.organizations, ownership: "system" },
  { collection: COLLECTIONS.organizationMemberships, ownership: "manual" },
  { collection: COLLECTIONS.emailVerificationTokens, ownership: "identity", relationshipField: "userId" },
];

/** Throw if a new collection is introduced without explicitly classifying it. */
export function assertInventoryComplete(
  collectionNames: readonly string[] = ALL_COLLECTION_NAMES,
  entries: readonly OwnershipInventoryEntry[] = OWNERSHIP_INVENTORY,
): void {
  const known = new Set(collectionNames);
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!known.has(entry.collection) || seen.has(entry.collection)) {
      throw new Error("Duplicate or unrecognized tenant audit collection.");
    }
    seen.add(entry.collection);
  }
  if (known.size !== seen.size || collectionNames.some((name) => !seen.has(name))) {
    throw new Error("Tenant ownership audit inventory does not cover all collections.");
  }
}

export interface ExtendedCollectionAudit {
  collection: string;
  ownership: OwnershipClass;
  total: number;
  /** Only for tenant-owned categories: no tenant key or an invalid key. */
  missingOrInvalidTenantKey?: number;
  /** Only when a well-defined relationship field exists. */
  missingOrInvalidReference?: number;
  /** Reference key is present but the target collection has no matching row. */
  danglingReference?: number;
  /** A manual review requirement; no ownership conclusions from count alone. */
  requiresManualMapping: boolean;
}
