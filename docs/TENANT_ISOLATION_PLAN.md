# WorkSphere tenant isolation: implementation plan

**Status:** architectural migration plan; **no tenant isolation is claimed to be implemented by this document.**

## Current security boundary

WorkSphere currently stores all customers' projects, tasks, users and configuration in shared MongoDB collections. A user may have `organizationId` after organization signup, but `Project` and many dependent records do not carry a tenant key. Existing `visibleProjects()` first loads all projects and evaluates the global permission matrix. Similarly, `users.list()` returns all users. Organization-wide authorization rules and the singleton `permissionMatrix` and `orgSecuritySettings` are global.

As of PR #14, **public production signup is blocked**. Keep this guard until end-to-end isolation and safe onboarding are complete. Authentication alone is not a tenant boundary.

## Non-negotiable invariants

1. Every tenant-owned document must have an immutable, server-assigned `organizationId`, never trusted from API input.
2. Repository queries and mutations must include the authenticated organization scope **in MongoDB filters**, including ID lookups, bulk updates, counters, deletes, aggregations, search and background jobs. Filtering only after a global read is insufficient.
3. A missing tenant scope or an unowned/legacy document must **fail closed** on tenant-facing paths. No implicit global fallback for organization users.
4. Per-tenant uniqueness (e.g. project key) must use compound indexes such as `{ organizationId: 1, key: 1 }`. Authentication email uniqueness remains global unless the identity model is explicitly redesigned.
5. User memberships and permissions must be evaluated within the acting tenant. Never infer administrative authority across organizations from `orgRole` alone.
6. Transactions must preserve tenant ownership across parents and children. Cross-tenant identifiers must be rejected before writes, and error responses should not reveal that a foreign document exists.
7. Operational/system tasks must have explicit, audited tenant scope or narrowly documented system access; no accidental unscoped service methods.
8. Development mocks and test fixtures must not leak into production bootstrap, and bootstrap must never backfill synthetic tenant ownership from ambiguous data.

## Suggested target model

- `organizations`: one row per tenant, immutable `_id`.
- `organization_memberships`: `{ organizationId, userId, role, status }`, compound unique `{ organizationId, userId }`. Users represent identity; membership represents tenant authorization. A user may belong to more than one organization once an explicit tenant-selection model exists.
- `projects`: mandatory `organizationId`, compound unique `{ organizationId, key }`, and existing global `_id`.
- `tasks`, comments, documents, vault metadata/payload ownership, announcements, notifications, activity, audit records, integrations, role assignments, summaries and sessions: explicitly decide whether tenant-owned, project-owned (scoped by project ownership), or identity-global. Provide tenant-scoped query access for every tenant-owned collection.
- `organization_settings`: per-tenant security and role/permission settings instead of global `app_config` singletons. Retain narrowly scoped global system configuration for database metadata only.
- `auth_sessions`: contain an immutable active `organizationId` or require explicit tenant selection before tenant routes; validate membership on each relevant request and after revocation.
- `organization_invitations`: single-use hashed tokens with expiration, intended email, tenant, inviter and role; redemption must be atomic and audited.

Do not add these fields as optional with a permissive fallback in production authorization. During migration, handle legacy rows via explicitly validated migration mappings rather than allowing arbitrary access.

## Delivery phases (one independently testable PR per phase)

### Phase T1 — Inventory and contracts
- Enumerate every HTTP route, repository, scheduled job, event stream, websocket room, file/blob path and integration callback that reads or writes tenant-owned records.
- Create a collection ownership matrix and request-context contract.
- Specify a tenant-aware repository interface and deny-unscoped tests, without turning on registration.
- Acceptance: complete route/collection map, test cases for missing/foreign scope, zero production behavior change.

### Phase T2 — Tenant-aware storage
- Add tenant membership records, mandatory tenant keys on new tenant-owned writes and compound indexes.
- Introduce reusable repository primitives requiring a `TenantScope` argument; keep system maintenance APIs explicitly separate.
- Add atomic migration scripts with dry-run, backups, per-collection counts, reconciliation and rollback guidance. Never auto-assign old documents to the first/new organization.
- Acceptance: cross-tenant CRUD and unique-key tests, migration tests and audited operator approval before live data updates.

### Phase T3 — Auth and request context
- Resolve active tenant from a server-validated membership/session, not a client-supplied header alone.
- Revalidate membership status and authorization after revocation.
- Convert `requirePermission`, `requireProjectAccess`, `requireTaskAccess` and nested-resource guards to tenant-scoped lookups.
- Acceptance: foreign-tenant IDs yield non-disclosing 404/403 behavior, impersonated tenant headers fail, revoked memberships lose access.

### Phase T4 — Service coverage
- Convert all list/detail, create/update/delete, counters, dashboard, search, export, vault access, role assignment, notifications and audit services to tenant-aware repositories.
- Ensure background processing, realtime events and storage keys carry tenant context.
- Acceptance: two real tenants with overlapping project keys, users and activities are isolated through the **actual HTTP API and database**, not just unit tests.

### Phase T5 — Onboarding and administration
- Build first-tenant provisioning via approved one-time operator workflow or verified ownership flow, with no demo identities.
- Implement organization invitations and lifecycle management with least-privilege defaults and last-admin protections per tenant.
- Keep global/system administration separate from tenant administrator roles.
- Acceptance: no self-granted global admin rights, all onboarding events audited, expired/reused invitation rejection verified.

### Phase T6 — Enable production registration
- Run full two-tenant adversarial test matrix, security review, migration reconciliation and staging smoke tests.
- Only then remove the PR #14 public-signup restriction in a separately reviewed, feature-gated PR.
- Acceptance: cross-tenant negative tests green, no unresolved legacy/unscoped data paths, verified production rollout/rollback procedures.

## Minimum adversarial test matrix

| Attack / regression | Expected result |
| --- | --- |
| Tenant A fetches Tenant B project/task/document by known ID | Rejected without existence disclosure |
| Tenant A lists, searches, exports or aggregates data | Only Tenant A data |
| Tenant A updates/deletes Tenant B record or role assignment | No mutation; audit appropriate denial |
| Two tenants create same project key | Both succeed with scoped indexes |
| User forges `organizationId` in body/query/header | Ignored or rejected; server context prevails |
| User removed from tenant attempts existing bearer session | Denied |
| Tenant admin attempts global role/security changes | Denied |
| Missing organization on a legacy record | Unavailable to tenant-facing requests |
| Concurrent invitation redemption / last-admin demotion | Invariant preserved atomically |
| Background job or websocket subscription crosses tenants | No cross-tenant delivery |

## Deployment gate

Do not deploy a multi-customer production instance based solely on the current CI suite: those tests predate organization data isolation. PR #14 remains the temporary signup guard, not a substitute for tenant-aware repositories. Historical tracked keys/backups also require separate sensitive-data inventory, credential rotation and coordinated Git-history cleanup.

**Next engineering PR:** Phase T1 ownership inventory and a fail-closed tenant-scope interface with tests. Do not claim tenant isolation until T2–T4 are integrated and the adversarial suite passes.
