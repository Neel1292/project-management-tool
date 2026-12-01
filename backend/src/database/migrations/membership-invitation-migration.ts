import { createHash } from "node:crypto";
import type { ClientSession } from "mongodb";

import { requireMongoDb } from "../../config/mongo";
import { COLLECTIONS } from "../collections";
import { withTransaction } from "../repositories/repo";

/**
 * T2: operator-approved, invitation-only membership preparation.
 *
 * This function has no API, startup hook, CLI, or background trigger. It cannot
 * provision active members or administrators: permissions cannot be granted by
 * importing legacy global user roles into tenants.
 */
export type ProvisionableRole = "member" | "viewer";

export interface MembershipMappingManifest {
  schema: "worksphere-membership-mapping-v1";
  memberships: Array<{
    organizationId: string;
    userId: string;
    role: ProvisionableRole;
  }>;
}

export interface MembershipMappingApproval {
  backupRestoredAndVerified: true;
  expectedDatabase: string;
  expectedManifestSha256: string;
}

export interface MembershipProvisioningResult {
  mode: "invitation-only";
  inserted: number;
  existingInvitations: number;
  complete: true;
}

const MAX_MEMBERSHIPS = 1000;
const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function exactKeys(value: object, names: string[]): boolean {
  return Object.keys(value).sort().join(",") === [...names].sort().join(",");
}

/** Strictly validate human-reviewed JSON before touching the database. */
export function parseMembershipMapping(value: unknown): MembershipMappingManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid membership mapping manifest.");
  }
  const doc = value as Record<string, unknown>;
  if (
    !exactKeys(doc, ["schema", "memberships"]) ||
    doc.schema !== "worksphere-membership-mapping-v1" ||
    !Array.isArray(doc.memberships) ||
    doc.memberships.length === 0 ||
    doc.memberships.length > MAX_MEMBERSHIPS
  ) {
    throw new Error("Invalid membership mapping manifest.");
  }
  const pairs = new Set<string>();
  for (const row of doc.memberships) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("Invalid membership mapping entry.");
    }
    const entry = row as Record<string, unknown>;
    if (
      !exactKeys(entry, ["organizationId", "userId", "role"]) ||
      typeof entry.organizationId !== "string" ||
      typeof entry.userId !== "string" ||
      !SAFE_ID.test(entry.organizationId) ||
      !SAFE_ID.test(entry.userId) ||
      (entry.role !== "member" && entry.role !== "viewer")
    ) {
      throw new Error("Invalid membership mapping entry.");
    }
    const pair = `${entry.organizationId}:${entry.userId}`;
    if (pairs.has(pair)) throw new Error("Duplicate membership mapping entry.");
    pairs.add(pair);
  }
  return value as MembershipMappingManifest;
}

export function membershipManifestSha256(value: MembershipMappingManifest): string {
  const manifest = parseMembershipMapping(value);
  const memberships = [...manifest.memberships].sort((a, b) =>
    a.organizationId.localeCompare(b.organizationId) ||
    a.userId.localeCompare(b.userId),
  );
  return createHash("sha256").update(JSON.stringify({
    schema: manifest.schema,
    memberships,
  })).digest("hex");
}

/**
 * Creates only "invited" rows. Re-running the identical approved mapping is
 * idempotent. An existing active/disabled membership or different role is a
 * hard conflict; a migration must never overwrite an authorization decision.
 *
 * Referential integrity and uniqueness are rechecked inside the transaction.
 * The caller's backup assertion is not independently verifiable by this code.
 */
export async function prepareApprovedMembershipInvitations(
  mapping: MembershipMappingManifest,
  approval: MembershipMappingApproval,
): Promise<MembershipProvisioningResult> {
  const manifest = parseMembershipMapping(mapping);
  const db = requireMongoDb();
  if (
    approval?.backupRestoredAndVerified !== true ||
    approval.expectedDatabase !== db.databaseName ||
    approval.expectedManifestSha256 !== membershipManifestSha256(manifest)
  ) {
    throw new Error("Membership provisioning refused: approved database, backup and mapping required.");
  }

  return withTransaction(async (session: ClientSession) => {
    const users = db.collection<{ _id: string }>(COLLECTIONS.users);
    const organizations = db.collection<{ _id: string }>(COLLECTIONS.organizations);
    const memberships = db.collection<{
      _id: string;
      organizationId: string;
      userId: string;
      role: string;
      status: string;
      createdAt: string;
    }>(COLLECTIONS.organizationMemberships);

    let inserted = 0;
    let existingInvitations = 0;
    for (const entry of manifest.memberships) {
      const [user, org] = await Promise.all([
        users.findOne({ _id: entry.userId }, { session, projection: { _id: 1 } }),
        organizations.findOne({ _id: entry.organizationId }, { session, projection: { _id: 1 } }),
      ]);
      if (!user || !org) {
        throw new Error("Membership provisioning refused: unknown identity or organization.");
      }
      const existing = await memberships.findOne({
        organizationId: entry.organizationId,
        userId: entry.userId,
      }, { session });
      if (existing) {
        if (existing.status !== "invited" || existing.role !== entry.role) {
          throw new Error("Membership provisioning refused: existing membership conflict.");
        }
        existingInvitations += 1;
        continue;
      }

      await memberships.insertOne({
        _id: `${entry.organizationId}:${entry.userId}`,
        ...entry,
        status: "invited",
        createdAt: new Date().toISOString(),
      }, { session });
      inserted += 1;
    }

    // Verify the entire approved set, not only the number of inserted rows.
    for (const entry of manifest.memberships) {
      if (await memberships.countDocuments({
        organizationId: entry.organizationId,
        userId: entry.userId,
        role: entry.role,
        status: "invited",
      }, { session }) !== 1) {
        throw new Error("Membership provisioning refused: reconciliation failed.");
      }
    }
    return { mode: "invitation-only", inserted, existingInvitations, complete: true };
  });
}
