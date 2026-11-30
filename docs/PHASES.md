# WorkSphere — Phases

Implementation controller. Do not skip ahead without updating MEMORY.md.

## Current phase

**Phase 23 complete** — Testing.  
Phases **1–23 complete** (frontend foundation through a tested, encrypted, MFA-enforced stack).  
**Stitch UI alignment** complete for Global Dashboard, My Work, Kanban, Vault, and Task Detail.

**Navigation architecture complete** — the common workspace and the project
workspace are now two distinct shells, selected by the router. See
[ARCHITECTURE.md](ARCHITECTURE.md#two-shells-selected-by-the-router) and
[plans/project-scoped-navigation-plan.md](plans/project-scoped-navigation-plan.md).

**Phase 24 next** — Deployment.

## Phase table

| Phase | Area | Status |
|-------|------|--------|
| 1 | Design system + Login | Complete |
| 2 | Application shell | Complete |
| 3 | Dashboard | Complete |
| 4 | Organization / User management | Complete (Team list) |
| 5 | Project creation | Complete |
| 6 | Project workspace | Complete (Overview + stubs) |
| 7 | Kanban / task management | Complete |
| 8 | Project Vault | Complete |
| 9 | Documents | Complete |
| 10 | Setup Guide | Complete |
| 11 | Daily Work | Complete |
| 12 | AI EOD Summary | Complete |
| 13 | Notifications | Complete |
| 14 | Announcements | Complete |
| 15 | GitHub / GitLab | Complete |
| 16 | Jira | Complete |
| 17 | Miro | Complete |
| 18 | Roles & permissions | Complete |
| 19 | Audit logs | Complete |
| 20 | Security hardening | Complete |
| 21 | Backend APIs | Complete |
| 22 | Encryption / security | Complete |
| 23 | Testing | Complete |
| 24 | Deployment | Pending |

## Dependencies

- Phases 1–20 were frontend/mock; Phase 21 replaced the service mocks with real HTTP calls into `backend/`
- Phase 22 encrypted vault payloads behind `store.getVaultPayload`/`setVaultPayload` and made `mfaPolicy` + `ssoStatus` actually enforced — see [SECURITY.md](SECURITY.md)
- Phase 23 added the test suites (`npm test` in both packages) and a clean `npm run lint` gate. It keeps `npm run smoke` / `smoke:security` as *live-server* checks rather than replacing them — the tests run in-process and cannot exercise CORS or process lifecycle
- Phase 24 replaces dev-session bootstrap, JSON persistence, mock integrations, document metadata and `sessionStorage` tokens with production equivalents; KMS plugs into `domain/masterKey.ts`

## What "testing is done" means here

Phase 23 is marked complete on a deliberately small, honest definition:

- `backend/npm test` — 174 checks, hermetic (random temp datastore per test file, ephemeral port)
- `frontend/npm test` — 115 checks, Vitest + Testing Library
- `npm run lint` clean in the frontend, `npm run typecheck` clean in both

Deliberately **not** claimed as done: visual regression, end-to-end browser
journeys, load/performance testing, and CI wiring. Those are Phase 24.
