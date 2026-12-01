# Phase T1 — tenant ownership and route inventory

This is an inventory of the **current** backend at PR #15's merge. It is not an isolation implementation. The new domain tenant scope contract is deliberately not connected to HTTP handlers or MongoDB repositories; it only defines the fail-closed contract for T2/T3.

## Request-context findings

- HTTP authentication: `http/middleware.ts#requireAuth` resolves a bearer token and attaches `req.auth = { user, session }`.
- `http/context.ts` exposes `actorOf`, `userOf`, `projectOf`. None verifies an active organization membership.
- `requirePermission` and `requireAnyPermission` use global `app_config.permissionMatrix`. `requireProjectAccess` and `requireTaskAccess` resolve globally by ID before evaluating project-role assignments.
- `domain/scope.ts#visibleProjects` reads all projects, then evaluates permissions in memory. `services/users.ts#list` returns a global directory.
- `domain/publicSignupPolicy.ts` blocks self-service registration in production. Do not remove until T2–T6 pass.

**Proposed T3 request contract:** after token verification, resolve `activeOrganizationId` from server-controlled session/membership selection; load active membership from MongoDB; create a `TenantScope` only on an active match; require that scope for every tenant route and repository. Do not read tenant authority directly from request body, query, hostname or arbitrary header. Membership can be disabled mid-session, so recheck/revoke on access.

## Full router inventory (mounted under /api)

| Route module | Mount(s) | Tenant boundary needed |
| --- | --- | --- |
| auth.routes | /auth | Session active tenant; login/MFA, logout, profile, signup, verification and dev bootstrap need distinct identity vs membership rules |
| users.routes | /users | Tenant directory and role mutation; prevent global list and cross-tenant user role changes |
| projects.routes | /projects | Tenant-bound project CRUD, member assignments, activity and setup guide |
| tasks.routes | /tasks; /projects/:projectId/tasks | Tenant-bound project ownership for task create, list, detail, assignment, status, comments and checklist |
| vault.routes | /projects/:projectId/vault | Tenant-bound project vault metadata and encrypted payload read/write/reveal/rotation |
| commonVault.routes | /common-vault | Replace global common vault with tenant-specific ownership and key namespace |
| documents.routes | /documents | Tenant-bound document lists/detail/creation/edit/delete and any eventual blob paths |
| announcements.routes | /announcements; /projects/:projectId/announcements | Tenant-bound global and project announcements, including recipients |
| notifications.routes | /notifications | Tenant + recipient scope for list/count/read-all/read/unread/delete |
| dailySummary.routes | /daily-summary | Tenant + user scope for notes, summaries, activities and generation |
| dashboard.routes | /dashboard | Tenant-filter all joins and aggregates |
| integrations.routes | /integrations; /projects/:projectId/integrations | Tenant connections, provider tokens, Git/Jira/Miro callbacks and project mapping |
| roles.routes | /roles | Per-tenant permission matrices, role templates and project assignment overrides |
| audit.routes | /audit | Tenant-specific audit logs, action labels and resource identifiers |
| security.routes | /security | Tenant settings, posture, sessions, connected accounts, MFA and revocations |

Router registration source: `backend/src/routes/index.ts`. Route handlers must be revisited individually; a guarded parent route does not automatically protect a separately mounted router.

## Complete current MongoDB collection ownership matrix

| Collection | Target ownership | Current risk / T2–T4 action |
| --- | --- | --- |
| users | Global identity + tenant memberships | User currently carries orgRole and optional organizationId; separate tenant membership, scope directory |
| projects | Tenant | Add mandatory organizationId, scoped ID/key queries and compound unique key |
| tasks | Project-derived tenant | Carry tenant key or enforce scoped project join for every query and mutation |
| task_comments | Task-derived tenant | Include organizationId or verify task's scoped ownership |
| auth_sessions | Identity + active tenant | Bind session to validated active membership; revalidate on revocation |
| vault_items | Project-derived tenant | Scope list/detail/write and never expose a foreign vault ID |
| vault_payloads | Project/tenant encrypted secret | Scope AAD/key namespace, read/reveal/delete and rotation |
| common_vault_items | Tenant | Replace global common vault with tenant-level key |
| audit_logs | Tenant, with separate audited system events | Include immutable tenant on writes, scope filters/exports and retention |
| notifications | Tenant + recipient | Restrict bulk marking and deletions by actor and tenant |
| documents | Project/tenant | Scope file metadata and any external storage object paths |
| announcements | Tenant or project | Validate audience membership, project and owner |
| activity | Project/tenant | Scope dashboard/project timeline |
| project_role_assignments | Tenant + project + user | Verify tenant ownership on both sides, compound unique membership |
| daily_summaries | Tenant + user | Scope generated report by tenant and actor |
| global_connections | Tenant integration | Move from global to tenant-scoped credentials |
| connected_accounts | Tenant or identity (decide per provider) | Explicitly separate personal OAuth links from tenant-wide connections |
| user_sessions | Identity + active tenant | Distinguish UI session preferences from security bearer sessions |
| integration_catalog | System read-only | Preserve read-only global catalog, never store customer tokens here |
| jira_remote_projects | Tenant integration | Scope cached remote projects and sync callbacks |
| miro_boards | Tenant integration | Scope board cache and link/unlink |
| app_config | System metadata plus tenant config (split) | Move permission matrix and org security settings to tenant config; keep schema/meta global |
| organizations | Tenant root | One immutable tenant root; constrain admin changes to active membership |
| email_verification_tokens | Global identity / invitation flow | Token spending must be single-use, scoped to intended recipient and tenant if onboarding |

Source of truth: `backend/src/database/collections.ts`. This matrix must be updated alongside new collections.

## Repository, service, and non-HTTP audit surfaces

Repository boundary:
- `database/repositories/repo.ts`: generic `findAll`, `findById`, `findOneWhere`, `countWhere`, `insertRecord`, `updateRecord`, `updateWhere`, `deleteWhere` and bulk/array helpers are currently unscoped. T2 should create **separate** tenant-required wrappers instead of silently changing every existing signature.
- `database/repositories/users.ts`: user directory, credential, bearer sessions, email tokens. Distinguish global identity operations from tenant membership.
- `database/repositories/projects.ts`, `tasks.ts`, `roles.ts`: project + task ownership, role assignment and key lookups.
- `database/repositories/appConfig.ts`: global singleton reads/writes; split into tenant security configuration and narrowly global metadata.

Application services: `announcements`, `audit`, `auth`, `commonVault`, `dailySummary`, `dashboard`, `documents`, `integrations`, `mfa`, `notifications`, `projects`, `roles`, `security`, `tasks`, `users`, `vault`. Every path must pass tenant context rather than calling unscoped repositories behind a seemingly scoped route.

Other entrypoints found in the current backend:
- `backend/src/index.ts`: bootstrap, schema indexes and seed initialization (explicitly privileged system code, never a tenant API).
- `backend/src/scripts/reset-data.ts`: destructive development/test reset, must stay prohibited in production.
- `backend/src/scripts/smoke.ts` and `smoke-security.ts`: fixture/development smoke tests, not authorized production data migrations.
- `backend/src/database/migrations/json-to-mongo.ts`: migration/importer; require audited tenant mapping and dry run before migrating legacy unowned records.
- `backend/src/database/seeds/*`: production config-only initializer and test fixture seeding; separate operator-controlled system scope from regular tenant scope.
- `backend/src/database/payloads.ts`: encrypted data key namespace, AAD, tenant/project ownership.

No server-side scheduler queue or websocket module was identified in the inspected `backend/src` tree. Before T4 rollout, inspect deployments, worker repositories and infrastructure for untracked cron jobs, provider callbacks, storage buckets and event streams; absence from this tree is not proof they do not exist.

## Acceptance criteria before T2

- [x] Document router and MongoDB collection ownership surface.
- [x] Document repository/service and CLI/migration entrypoints.
- [x] Define an explicit tenant scope contract and tests for missing, foreign and disabled membership.
- [x] Define a query predicate contract that cannot be overridden by caller filters.
- [ ] T2: Persist memberships and tenant keys; implement scoped repository wrappers with database integration tests.
- [ ] T3: Resolve active tenant from authenticated membership and replace live guards.
- [ ] T4: Convert every service, storage and background integration; run cross-tenant HTTP tests.

**Do not claim isolation is effective yet.** PR #14's public signup restriction remains mandatory until full end-to-end coverage.
