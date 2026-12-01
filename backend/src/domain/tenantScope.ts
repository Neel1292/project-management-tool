import type { DocFilter } from "../database/repositories/repo";

/**
 * Phase T1 contract, NOT wired to production routes. Later phases must load a
 * membership from MongoDB and validate the active tenant against the session.
 * Never create memberships from client-controlled input.
 */
const tenantScopeBrand: unique symbol = Symbol("WorkSphere.TenantScope");

export interface TenantScope {
  readonly organizationId: string;
  readonly actorId: string;
  readonly [tenantScopeBrand]: true;
}

export interface VerifiedMembership {
  readonly organizationId: string;
  readonly userId: string;
  readonly status: "active" | "invited" | "disabled";
}

/** Fail closed on absent, foreign, revoked or inconsistent membership data. */
export function scopeFromVerifiedMembership(
  actorId: string,
  activeOrganizationId: string,
  membership: VerifiedMembership | null | undefined,
): TenantScope {
  if (
    typeof actorId !== "string" ||
    !actorId.trim() ||
    typeof activeOrganizationId !== "string" ||
    !activeOrganizationId.trim() ||
    !membership ||
    membership.status !== "active" ||
    membership.userId !== actorId ||
    membership.organizationId !== activeOrganizationId
  ) {
    throw new Error("Active tenant membership is required.");
  }
  return Object.freeze({
    organizationId: activeOrganizationId,
    actorId,
    [tenantScopeBrand]: true as const,
  });
}

/**
 * Compose a MongoDB predicate with an immutable tenant match.
 * The AND expression prevents an untrusted filter from replacing the
 * organization constraint, including via OR conditions or another tenant ID.
 * This is a contract for future tenant-aware repositories, not authorization
 * until all request/session paths obtain verified memberships.
 */
export function withTenantFilter(scope: TenantScope, filter: DocFilter = {}): DocFilter {
  if (
    !scope ||
    typeof scope.organizationId !== "string" ||
    !scope.organizationId.trim() ||
    typeof scope.actorId !== "string" ||
    !scope.actorId.trim() ||
    scope[tenantScopeBrand] !== true
  ) {
    throw new Error("Validated tenant scope is required.");
  }
  return { $and: [{ organizationId: scope.organizationId }, filter] };
}
