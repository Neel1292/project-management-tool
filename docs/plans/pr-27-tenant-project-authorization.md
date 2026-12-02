# PR #27 — Opt-in tenant-aware project/task authorization

## Scope and limitations

Introduces tenant-filtered project, task and project-role-assignment lookups in
`backend/src/domain/tenantProjectAuthorization.ts`. Every lookup uses
`withTenantFilter(scope, ...)` as a MongoDB predicate and requires an already
verified `TenantScope` from the authenticated session/membership resolver.

Tenant A cannot retrieve B-owned or legacy unowned project/task rows. A task's
tenant ownership and parent project's ownership must agree. Assignments must
match the actor, project and tenant. Global `User.orgRole` and singleton
permission templates are never a fallback. Organization-scoped capabilities
cannot be granted by a project assignment.

**Conservative temporary permission policy:** until verified per-tenant
permission templates are implemented, only an explicit `allow` override on a
tenant-owned project-role assignment can grant a project action. This denies
some legitimate users by design; it is NOT a replacement for the completed
tenant permission model.

## Not wired to production routes

The old middleware and existing service read/write paths remain unscoped.
Applying an isolated guard to one route while allowing its downstream service
to perform unscoped queries would create a false security boundary. The helpers
therefore have no HTTP wiring in PR #27. Future T3/T4 PRs must convert a
complete route/service/repository graph before enabling the guard.

No memberships are activated; no data migrations, signup changes or
production deployment are performed.

## Validation and next PR

MongoDB-backed tests in `tenantProjectAuthorization.test.ts` cover same-tenant
access, cross-tenant ID probes, legacy ownership, mismatched parent ownership,
assignment ownership and forged scope. CI validation results must be reviewed
before merge.

Next PR: tenant-scoped permission policy and an opt-in Express guard, followed
by end-to-end service-by-service conversion. Public production signup remains
blocked.
