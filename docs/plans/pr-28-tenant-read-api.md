# PR #28 — Opt-in tenant-scoped HTTP reads

## Implementation
- Mount `/api/tenant/projects/:projectId` and `/api/tenant/tasks/:taskId` using a separate router.
- Every request uses `requireAuth` followed by `requireTenantScope`, which validates the selected organization on the authenticated server-side session and rechecks active membership.
- Project/task lookup uses the exact tenant-constrained MongoDB authorization from PR #27. Project-role assignments also match organization, project and acting user.
- Responses use explicit field allowlists; embedded credentials and unrestricted MongoDB document contents are never returned.
- No client-provided organization selector or header changes tenant scope.
- Existing `/api/projects`, `/api/tasks`, and other legacy services remain unchanged and **are not yet tenant-isolated**.

## Tests
`backend/src/routes/tenantRead.routes.test.ts` covers:
- No login / no selected organization rejected.
- Positive authorized project and task responses.
- Foreign project IDs, missing tenant ownership, foreign tasks, inconsistent task/project ownership denied.
- Membership revocation during a live session.
- Two concurrently selected sessions for the same identity remain isolated.
- Legacy global admin identity does not substitute for explicit tenant project permission.

## Security limits / follow-up
The PR #27 explicit per-action project-assignment allow override remains temporary and restrictive: it is not a full tenant-specific permission-template policy. Do not activate staged memberships automatically or remove the production signup guard.

Existing legacy endpoints continue to use unscoped services. PR #29 should address another complete tenant-scoped endpoint/service flow and/or tenant permission policy without falling back to global org role settings. Production multi-tenant readiness is **not** claimed.
