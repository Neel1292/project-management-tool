import type { ClientSession } from "mongodb";
import type { TenantScope } from "../../domain/tenantScope";
import { withTenantFilter } from "../../domain/tenantScope";
import { COLLECTIONS } from "../collections";
import {
  type DocFilter,
  countWhere,
  deleteWhere,
  findAll,
  findOneWhere,
  insertRecord,
  updateWhere,
} from "./repo";

/**
 * Explicit allowlist for new tenant-owned data paths. Adding a collection here
 * requires a mandatory organizationId and cross-tenant tests for that entity.
 * Legacy system, identity and tenant-unmigrated repositories are excluded.
 */
export const TENANT_OWNED_COLLECTIONS = [
  COLLECTIONS.projects,
  COLLECTIONS.tasks,
  COLLECTIONS.documents,
  COLLECTIONS.announcements,
  COLLECTIONS.activity,
] as const;
export type TenantOwnedCollection = (typeof TENANT_OWNED_COLLECTIONS)[number];

export function assertTenantCollection(name: string): asserts name is TenantOwnedCollection {
  if (!(TENANT_OWNED_COLLECTIONS as readonly string[]).includes(name)) {
    throw new Error("Collection is not enabled for tenant-scoped operations.");
  }
}

export async function findForTenant<T>(
  scope: TenantScope, name: TenantOwnedCollection, filter: DocFilter = {},
): Promise<T[]> {
  assertTenantCollection(name);
  return findAll<T>(name, withTenantFilter(scope, filter));
}

export async function findOneForTenant<T>(
  scope: TenantScope, name: TenantOwnedCollection, filter: DocFilter,
): Promise<T | null> {
  assertTenantCollection(name);
  return findOneWhere<T>(name, withTenantFilter(scope, filter));
}

export async function countForTenant(
  scope: TenantScope, name: TenantOwnedCollection, filter: DocFilter = {},
): Promise<number> {
  assertTenantCollection(name);
  return countWhere(name, withTenantFilter(scope, filter));
}

/**
 * Ownership is sourced from a validated scope, never from the caller's record.
 * Reject mismatches rather than silently moving ownership.
 */
export async function insertForTenant(
  scope: TenantScope,
  name: TenantOwnedCollection,
  record: Record<string, unknown>,
  session?: ClientSession,
): Promise<void> {
  assertTenantCollection(name);
  // Validate scope even on insert; the read-side predicate performs this check.
  withTenantFilter(scope);
  if (
    "organizationId" in record &&
    record.organizationId !== scope.organizationId
  ) {
    throw new Error("Tenant ownership does not match the active organization.");
  }
  await insertRecord(name, { ...record, organizationId: scope.organizationId }, session);
}

export async function updateForTenant(
  scope: TenantScope, name: TenantOwnedCollection,
  filter: DocFilter, changes: Record<string, unknown>,
  session?: ClientSession,
): Promise<number> {
  assertTenantCollection(name);
  if ("organizationId" in changes || "_id" in changes || "id" in changes) {
    throw new Error("Tenant ownership and document identity cannot be updated.");
  }
  const result = await updateWhere(name, withTenantFilter(scope, filter), changes, session);
  return result.modifiedCount;
}

export async function deleteForTenant(
  scope: TenantScope, name: TenantOwnedCollection, filter: DocFilter,
  session?: ClientSession,
): Promise<void> {
  assertTenantCollection(name);
  await deleteWhere(name, withTenantFilter(scope, filter), session);
}
