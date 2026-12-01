import type { AuthSession } from "../database/types";
import { findActiveMembership } from "../database/repositories/memberships";
import { scopeFromVerifiedMembership, type TenantScope } from "../domain/tenantScope";
import { forbidden, unauthenticated } from "../http/errors";

/**
 * Resolve a tenant for an ALREADY authenticated session. This is not a tenant
 * selector: a client-supplied header, body or query parameter has no authority.
 *
 * Legacy sessions have no active organization and fail closed. Membership is
 * read on each resolution so disabling it immediately revokes tenant access.
 * No fallback to global user roles or users.organizationId is permitted.
 */
export async function resolveSessionTenantScope(
  session: Pick<AuthSession, "userId" | "organizationId">,
  authenticatedUserId: string,
): Promise<TenantScope> {
  if (!session || !authenticatedUserId || session.userId !== authenticatedUserId) {
    throw unauthenticated();
  }
  const organizationId = session.organizationId;
  if (
    typeof organizationId !== "string" ||
    !organizationId.trim() ||
    organizationId !== organizationId.trim()
  ) {
    throw forbidden("An active organization membership is required.");
  }

  const membership = await findActiveMembership(organizationId, authenticatedUserId);
  if (!membership) {
    throw forbidden("An active organization membership is required.");
  }
  return scopeFromVerifiedMembership(authenticatedUserId, organizationId, membership);
}
