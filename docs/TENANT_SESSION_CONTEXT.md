# T3 — session-bound tenant context (opt-in foundation)

This PR establishes an **opt-in, fail-closed tenant-scope resolver**. It does **not** convert existing project, user, dashboard, vault or security routes to tenant-aware repositories. Existing public production registration remains blocked.

## Contract

- A tenant-aware route must run `requireAuth` then `requireTenantScope`.
- `requireTenantScope` reads the already-authenticated session's `organizationId`, never a request header, URL parameter, body or arbitrary UI selection.
- It queries `organization_memberships` on every resolution for the exact session tenant and user ID, requiring `status: active`. Disabled, invited, missing, cross-tenant or revoked membership produces HTTP 403.
- Legacy sessions without `organizationId` are denied tenant scope. A mismatched authenticated user/session produces HTTP 401.
- `tenantOf(req)` fails if a handler neglected the guard. The branded, immutable `TenantScope` remains the input for tenant-scoped repositories.
- The `AuthSession.organizationId` property is optional for legacy compatibility. This PR **does not** issue organization-bound sessions or activate staged memberships.

## Security and rollout limits

Existing `requirePermission`, project guards, global-role matrix and service repositories are still unscoped. Therefore **do not install this guard globally**, switch existing routes to it without migrating their storage operations, or claim tenant isolation is complete. The next T3 work must implement a server-controlled, authenticated tenant-selection/session-issuance process with verified memberships, followed by incremental API route conversion with two-tenant adversarial tests.

Do not convert disabled staged memberships from PR #24 to active automatically. Any activation must be independently authorized and audited. Keep production public signup disabled until complete tenant isolation.

## Tests

MongoDB-backed tests verify valid active membership, legacy-session denial, foreign/disabled tenant rejection, mismatched actor denial, and immediate revocation without reliance on global user roles. No production data is changed and no deployment is included.
