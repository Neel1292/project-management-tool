import type { AuthSession } from "../database/types";
import { COLLECTIONS } from "../database/collections";
import { findActiveMembership } from "../database/repositories/memberships";
import { requireMongoDb } from "../config/mongo";
import { forbidden, unauthenticated } from "../http/errors";
import { resolveSessionTenantScope } from "./tenantContext";

/**
 * Select an organization only on an authenticated, currently valid session.
 * This operation is not an entitlement grant: active membership is checked
 * before and after the update, and every tenant route checks it again.
 *
 * Existing bearer tokens remain the same; the selected tenant is persisted
 * server-side on THIS session only, never taken from an HTTP header.
 */
export async function selectActiveOrganization(
  session: Pick<AuthSession, "id" | "userId" | "organizationId">,
  authenticatedUserId: string,
  organizationId: string,
): Promise<{ organizationId: string }> {
  if (!session?.id || !session.userId || session.userId !== authenticatedUserId) {
    throw unauthenticated();
  }
  if (
    typeof organizationId !== "string" ||
    organizationId.length === 0 ||
    organizationId.length > 256 ||
    organizationId !== organizationId.trim()
  ) {
    throw forbidden("An active organization membership is required.");
  }

  const membership = await findActiveMembership(organizationId, authenticatedUserId);
  if (!membership) {
    throw forbidden("An active organization membership is required.");
  }

  const sessions = requireMongoDb().collection<{
    _id: string; userId: string; organizationId?: string; expiresAt: Date;
  }>(COLLECTIONS.authSessions);

  // Reject concurrent logout/expired session and stale organization selection.
  // Filter on both the session identity and the last resolved organization.
  const prior = session.organizationId;
  const result = await sessions.updateOne({
    _id: session.id,
    userId: authenticatedUserId,
    expiresAt: { $gt: new Date() },
    ...(prior === undefined
      ? { organizationId: { $exists: false } }
      : { organizationId: prior }),
  }, {
    $set: { organizationId },
  });
  if (result.matchedCount !== 1) {
    throw unauthenticated("Your session has changed. Sign in again.");
  }

  // A membership may have been revoked while the update was in progress.
  // Fail the request and clear the selected tenant when it is no longer active.
  try {
    await resolveSessionTenantScope({ userId: authenticatedUserId, organizationId }, authenticatedUserId);
  } catch (error) {
    await sessions.updateOne({
      _id: session.id, userId: authenticatedUserId, organizationId,
    }, { $unset: { organizationId: "" } });
    throw error;
  }

  return { organizationId };
}

/** Minimal, actor-scoped list for an organization picker; no global users query. */
export async function listSelectableOrganizations(userId: string): Promise<Array<{
  organizationId: string;
  role: string;
}>> {
  if (!userId || !userId.trim()) throw unauthenticated();
  const memberships = await requireMongoDb()
    .collection<{ _id: string; organizationId: string; userId: string; role: string; status: string }>(
      COLLECTIONS.organizationMemberships,
    )
    .find({ userId, status: "active" }, {
      projection: { _id: 0, organizationId: 1, role: 1 },
    }).toArray();
  return memberships.map(({ organizationId, role }) => ({ organizationId, role }));
}
