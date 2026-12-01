import type { ClientSession } from "mongodb";
import type { VerifiedMembership } from "../../domain/tenantScope";
import { COLLECTIONS } from "../collections";
import { findOneWhere, insertRecord, updateWhere } from "./repo";

/** Membership is separate from the globally unique login identity. */
export interface OrganizationMembership extends VerifiedMembership {
  readonly role: "admin" | "project_manager" | "team_lead" | "member" | "viewer";
  readonly createdAt: string;
}

/**
 * Read active membership by both tenant and actor. Never fall back to the
 * global users.orgRole, including for users registered before this migration.
 */
export async function findActiveMembership(
  organizationId: string,
  userId: string,
): Promise<OrganizationMembership | null> {
  if (!organizationId.trim() || !userId.trim()) {
    throw new Error("Organization and user IDs are required.");
  }
  return findOneWhere<OrganizationMembership>(COLLECTIONS.organizationMemberships, {
    organizationId,
    userId,
    status: "active",
  });
}

/** Intended for approved provisioning, not public registration. */
export async function insertMembership(
  record: OrganizationMembership,
  session?: ClientSession,
): Promise<void> {
  if (!record.organizationId?.trim() || !record.userId?.trim()) {
    throw new Error("Organization and user IDs are required.");
  }
  if (!["active", "invited", "disabled"].includes(record.status)) {
    throw new Error("Invalid membership status.");
  }
  await insertRecord(COLLECTIONS.organizationMemberships, {
    ...record,
    _id: `${record.organizationId}:${record.userId}`,
  }, session);
}

/** Revocation is scoped to the membership pair; no user-global role change. */
export async function setMembershipStatus(
  organizationId: string,
  userId: string,
  status: OrganizationMembership["status"],
): Promise<boolean> {
  if (!organizationId.trim() || !userId.trim()) {
    throw new Error("Organization and user IDs are required.");
  }
  if (!["active", "invited", "disabled"].includes(status)) {
    throw new Error("Invalid membership status.");
  }
  const result = await updateWhere(COLLECTIONS.organizationMemberships,
    { organizationId, userId }, { status });
  return result.matchedCount === 1;
}
