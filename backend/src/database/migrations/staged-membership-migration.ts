import { createHash } from "node:crypto";
import type { ClientSession } from "mongodb";

import { requireMongoDb } from "../../config/mongo";
import { COLLECTIONS } from "../collections";
import { withTransaction } from "../repositories/repo";

/**
 * Import only reviewed, NON-PRIVILEGED memberships, disabled until a separate
 * audited onboarding workflow verifies/activates them.
 *
 * This is a library-only migration stage: never wire into HTTP, boot, CI,
 * signup, or an executable production command. No global roles are modified.
 */
export type StagedMembershipRole = "member" | "viewer";
export interface StagedMembership {
  organizationId: string;
  userId: string;
  role: StagedMembershipRole;
}
export interface MembershipManifest {
  schema: "worksphere-staged-memberships-v1";
  memberships: StagedMembership[];
}
export interface MembershipMigrationApproval {
  backupRestoredAndVerified: true;
  expectedDatabase: string;
  expectedManifestSha256: string;
}
export interface MembershipMigrationResult {
  mode: "disabled-memberships-only";
  staged: number;
  alreadyStaged: number;
  checked: number;
}

const LIMIT = 1000;

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 &&
    value === value.trim() && value.length <= 256 && !value.includes("\0") && !value.includes(":");
}

export function parseMembershipManifest(input: unknown): MembershipManifest {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Invalid staged membership manifest.");
  }
  const obj = input as Record<string, unknown>;
  if (
    Object.keys(obj).sort().join(",") !== "memberships,schema" ||
    obj.schema !== "worksphere-staged-memberships-v1" ||
    !Array.isArray(obj.memberships) ||
    obj.memberships.length === 0 ||
    obj.memberships.length > LIMIT
  ) {
    throw new Error("Invalid staged membership manifest.");
  }

  const seen = new Set<string>();
  for (const row of obj.memberships) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("Invalid staged membership entry.");
    }
    const entry = row as Record<string, unknown>;
    if (
      Object.keys(entry).sort().join(",") !== "organizationId,role,userId" ||
      !validIdentifier(entry.organizationId) ||
      !validIdentifier(entry.userId) ||
      (entry.role !== "member" && entry.role !== "viewer")
    ) {
      throw new Error("Invalid staged membership entry.");
    }
    // Collision-free tuple key, independent of allowed punctuation in IDs.
    const key = JSON.stringify([entry.organizationId, entry.userId]);
    if (seen.has(key)) {
      throw new Error("Duplicate staged membership assignment.");
    }
    seen.add(key);
  }
  return input as MembershipManifest;
}

export function stagedMembershipSha256(input: MembershipManifest): string {
  const manifest = parseMembershipManifest(input);
  const entries = [...manifest.memberships].sort((a, b) => {
    const lhs = JSON.stringify([a.organizationId, a.userId]);
    const rhs = JSON.stringify([b.organizationId, b.userId]);
    return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
  });
  return createHash("sha256").update(JSON.stringify({
    schema: manifest.schema,
    memberships: entries,
  })).digest("hex");
}

/**
 * Strict transaction: a foreign/missing user or organization, a previously
 * active membership, or an incompatible existing row aborts ALL staging.
 * Idempotent replays are permitted only for identical disabled memberships.
 *
 * NOTE: the backup flag is a caller assertion, not verification of an actual
 * backup. The migration must remain unreachable from live runtime paths.
 */
export async function stageApprovedMemberships(
  input: MembershipManifest,
  approval: MembershipMigrationApproval,
): Promise<MembershipMigrationResult> {
  const manifest = parseMembershipManifest(input);
  const db = requireMongoDb();
  if (
    approval?.backupRestoredAndVerified !== true ||
    approval.expectedDatabase !== db.databaseName ||
    !/^[a-f0-9]{64}$/.test(approval.expectedManifestSha256) ||
    approval.expectedManifestSha256 !== stagedMembershipSha256(manifest)
  ) {
    throw new Error("Membership staging refused: backup, database and manifest approval required.");
  }

  return withTransaction(async (session: ClientSession) => {
    const users = db.collection<{ _id: string }>(COLLECTIONS.users);
    const orgs = db.collection<{ _id: string }>(COLLECTIONS.organizations);
    const membershipCollection = db.collection<{
      _id: string;
      userId: string;
      organizationId: string;
      role: string;
      status: string;
      createdAt?: string;
    }>(COLLECTIONS.organizationMemberships);

    // Validate the entire manifest before writing any rows.
    for (const entry of manifest.memberships) {
      const [user, org] = await Promise.all([
        users.findOne({ _id: entry.userId }, { session, projection: { _id: 1 } }),
        orgs.findOne({ _id: entry.organizationId }, { session, projection: { _id: 1 } }),
      ]);
      if (!user || !org) {
        throw new Error("Membership staging refused: user or organization is missing.");
      }
      const existing = await membershipCollection.findOne(
        { organizationId: entry.organizationId, userId: entry.userId }, { session },
      );
      if (existing && (
        existing.status !== "disabled" ||
        existing.role !== entry.role ||
        existing._id !== `${entry.organizationId}:${entry.userId}`
      )) {
        throw new Error("Membership staging refused: existing membership conflicts.");
      }
    }

    let staged = 0;
    let alreadyStaged = 0;
    for (const entry of manifest.memberships) {
      const existing = await membershipCollection.findOne(
        { organizationId: entry.organizationId, userId: entry.userId }, { session },
      );
      if (existing) {
        alreadyStaged += 1;
        continue;
      }
      await membershipCollection.insertOne({
        _id: `${entry.organizationId}:${entry.userId}`,
        ...entry,
        status: "disabled",
        createdAt: new Date().toISOString(),
      }, { session });
      staged += 1;
    }

    for (const entry of manifest.memberships) {
      const matching = await membershipCollection.countDocuments({
        organizationId: entry.organizationId,
        userId: entry.userId,
        role: entry.role,
        status: "disabled",
      }, { session });
      if (matching !== 1) {
        throw new Error("Membership staging refused: reconciliation failed.");
      }
    }
    return {
      mode: "disabled-memberships-only",
      staged,
      alreadyStaged,
      checked: manifest.memberships.length,
    };
  });
}
