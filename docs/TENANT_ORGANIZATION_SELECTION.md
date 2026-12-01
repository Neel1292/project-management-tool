# T3 — authenticated organization selection (opt-in)

This PR introduces a server-side organization picker for already-authenticated users.

- `GET /api/auth/organizations` returns only `status: active` organization memberships of the authenticated actor. It does not expose all tenants or staged disabled memberships.
- `POST /api/auth/active-organization` takes only `organizationId` in the JSON body. The server verifies the user's active membership, current session identity, expiration and selected-organization compare-and-swap, then saves `organizationId` to that exact session.
- `resolveSessionTenantScope` (PR #25) validates the saved organization and active membership again on tenant-aware requests. Membership revocation therefore stops tenant authorization regardless of the stored session organization.
- A stale request cannot overwrite a newer selection: the session update requires the organization field to match its previously authenticated value.
- Invalid, foreign, nonexistent or disabled memberships fail closed. No global role fallback, auto-activation, privileged membership grant or client-header authorization.

**Important: existing legacy HTTP routes are NOT yet tenant-isolated.** This selection state is only the prerequisite for later converted routes. A frontend organization-picker integration, project/task tenant-route migration, cross-tenant adversarial tests, security policy separation and complete data migration remain necessary before enabling public production signup.

The select response intentionally returns only the chosen organization ID. Login and bearer tokens remain unchanged. No production data is modified by this PR.
