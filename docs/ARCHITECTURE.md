# WorkSphere — Architecture

## Monorepo

```
docs/       Source of truth (includes STITCH.md + stitch/ previews)
frontend/   Next.js App Router (TypeScript, Tailwind)
backend/    Express HTTP API (TypeScript)
docker/     Reserved (Phase 24)
```

Stitch design project: **Project Management Platform** — see `docs/STITCH.md`.

## Frontend architecture

### Routing

```
frontend/src/app/
├── layout.tsx                          root: metadata template, logo/ favicon icons
├── not-found.tsx                       custom 404 (brand lockup, robots noindex)
├── privacy/  terms/                    public legal pages, statically rendered
├── (auth)/login|forgot-password|reset-password/
├── (dashboard)/dashboard|my-work|projects|projects/new|team|documents|vault|reports|integrations|notifications|settings|settings/roles|settings/audit|settings/security|settings/profile/
└── projects/[projectId]/ (page = redirect) + overview|board|tasks|vault|documents|setup-guide|activity|announcements|integrations|settings/
```

- `(auth)` — unauthenticated layouts; each page exports `metadata` and renders a client form component (`LoginForm`, `ForgotPasswordForm`, `ResetPasswordForm`)
- `(dashboard)` — the **common workspace shell**; `/settings` org hub; `/settings/roles` permission matrix; `/team` members; `/vault` the Common Secret Vault; `/projects/new` the create wizard
- `projects/[projectId]` — the **project workspace shell** + ProjectHeader; `/settings` for member roles & overrides
- `privacy`, `terms` — root-level, signed-out reachable, shared metadata template; `not-found.tsx` backs every unmatched URL (links are plain anchors, not `Button`-inside-`Link`)

### Two shells, selected by the router

WorkSphere has two distinct navigation contexts. Which one you get is decided by
**the route's layout**, not by client state — that is what makes direct URLs,
refreshes and browser back/forward resolve correctly with no extra state to keep
in sync.

```
/projects/[projectId]/layout.tsx   →  passes projectContext  →  ProjectSidebar
(dashboard)/layout.tsx             →  omits projectContext  →  CommonSidebar
                                       │
                                       ▼
                                  AppShell picks on that prop
```

| Route | Shell | Sidebar |
|---|---|---|
| `/`, `/dashboard`, `/my-work`, `/projects`, `/projects/new`, `/team`, `/documents`, `/vault`, `/reports`, `/integrations`, `/notifications`, `/settings/**` | Common | `CommonSidebar` |
| `/projects/[projectId]` | Project | redirects → `.../overview` |
| `/projects/[projectId]/{overview,board,tasks,vault,documents,setup-guide,announcements,integrations,activity,settings}` | Project | `ProjectSidebar` |
| `/login`, `/forgot-password`, `/reset-password` | Auth | none |

`AppShell` is one component used by both layouts. It does not own the choice — it
receives `projectContext` and renders the matching sidebar.

### Navigation rules

1. **One config, two renderers.** `lib/navigation.ts` holds `COMMON_NAV`,
   `COMMON_FOOTER_NAV` and `PROJECT_NAV`. Both sidebars render from it, so a
   route cannot be spelled two ways and drift apart.
2. **Project links are slugs, not paths.** `PROJECT_NAV[i].href` is relative
   (`"board"`), resolved by `projectPath(projectId, slug)`. A project
   destination therefore *cannot* point outside the project — adding a dashboard
   link there is not possible by accident, because the helper always prefixes the
   project id.
3. **No competing Dashboard inside a project.** `PROJECT_NAV` contains no
   dashboard link; a member inside a project uses **Overview** as the landing
   page. The constraint lives in the data, not in a component-level filter, so it
   cannot be reintroduced by editing JSX.
4. **Exactly one way out.** "Back to Workspace" is rendered once, alone in the
   sidebar footer beneath a divider, as a plain `Link` to `/dashboard`. It is
   deliberately **not** `router.back()`, which would be wrong after a refresh or
   from a shared URL. The wordmark link is context-aware too — inside a project
   it points at that project's overview — so the logo cannot become a second,
   unlabelled exit.
5. **Project identity comes from the route.** `params.projectId` is the only
   source of the id below the project layout. Nothing reads a "currently selected
   project" from a client store, so switching projects cannot leave the previous
   project's data visible.
6. **Two vaults, two shells.** The project's own `Vault` and the workspace-wide
   `Common Vault` are separate entries on purpose. The Common Vault's `/vault`
   lives in `COMMON_NAV` only — never in `PROJECT_NAV`, where the bare label
   "Vault" already means that project's secrets and where a shared credential
   would wrongly look project-owned.
7. **Search is a third navigation surface.** The Topbar's search button (or
   `/` pressed outside a text field) opens `SearchDialog`: a combobox over
   `COMMON_NAV`, `COMMON_FOOTER_NAV`, the legal pages, the current project's
   sections when the URL is inside a project, and the member's projects
   fetched on open. The Topbar mounts it only while open, so every session
   starts from clean state with no reset effect.
8. **Exactly one active entry per list.** Entries are resolved with
   `activeNavHref(pathname, items)`, which picks the *most specific* match
   (longest href wins) instead of asking each item independently. Nested
   routes would otherwise light two entries at once: the footer's
   Organization (`/settings`) prefixes `/settings/profile`, so both used to
   highlight together. Now `/settings/profile` marks only Settings,
   `/settings/{roles,security,audit}` and `/settings` mark only
   Organization, and a route outside the list clears the highlight.

### Project sidebar contents

Ten destinations, every one backed by a page that already existed:

| Label | Route |
|---|---|
| Overview | `/projects/{id}/overview` |
| Board | `/projects/{id}/board` |
| Tasks | `/projects/{id}/tasks` |
| Vault | `/projects/{id}/vault` |
| Documents | `/projects/{id}/documents` |
| Announcements | `/projects/{id}/announcements` |
| Activity | `/projects/{id}/activity` |
| Integrations | `/projects/{id}/integrations` |
| Setup Guide | `/projects/{id}/setup-guide` |
| Project Settings | `/projects/{id}/settings` |
| **Back to Workspace** | `/dashboard` |

`ProjectHeader` previously rendered these same ten as a horizontal tab strip.
That strip was removed so project navigation lives in exactly one place; nothing
was lost, because the mapping is 1:1. The header keeps project identity (name,
key, status, PM, members) and its four quick-action buttons.

**Deliberately absent:** Milestones, project-scoped Team, and project-scoped
Reports have no pages and no data model. They were left out rather than stubbed —
a placeholder page that links nowhere is worse than an absent item. See
[plans/project-scoped-navigation-plan.md](plans/project-scoped-navigation-plan.md).

### Authorization

Hiding a nav item is never the security boundary. `projectService.getById`
returns `undefined` for a project the caller may not open (the API answers
403/404), and the project layout converts that to `notFound()`. The API
authorizes every request independently of what the sidebar happens to show.


### Layers

```
app/ (routes)
  → feature components (dashboard, projects, …)
    → layout (AppShell, CommonSidebar / ProjectSidebar, Topbar, ProjectHeader)
      → ui (Button, Input, Dialog, Toast, …)
        → lib/types + lib/services + lib/navigation (+ lib/mock)
```

Layout components:

| File | Role |
|---|---|
| `components/layout/AppShell.tsx` | Shared frame: sidebar slot, topbar, content. Picks the sidebar from `projectContext` |
| `components/layout/SidebarFrame.tsx` | Sidebar chrome both shells reuse: positioning, collapse toggle, wordmark, active styling, collapsed labels |
| `components/layout/CommonSidebar.tsx` | Common workspace navigation |
| `components/layout/ProjectSidebar.tsx` | Project identity + project navigation + "Back to Workspace" |
| `components/layout/ProjectHeader.tsx` | Project identity and four quick actions — Upload, Add Secret, Announce, Settings (no navigation — see above; its former `Add Task` linked to the board rather than a create form, and was removed) |
| `lib/navigation.ts` | The only place routes are declared |

Feature note: global dashboard widgets live in `frontend/src/components/dashboard/` (`DashboardKpiRow`, `ProjectHealthMonitor`, `MyWorkToday`, `DailySummaryEod`, `ActivityFeed`). Shared feedback: `components/ui/Toast` + `useToast`. Shared KPI shell: `components/ui/KpiCard`.

Stitch-aligned feature folders (presentation split for reuse):
- `components/my-work/` — KPI row, tasks table, sprint goal, review rail, EOD scratchpad
- `components/kanban/` — sprint header + TaskCard (board chrome). The card keeps its whole-surface click to open the drawer; its Edit/Delete kebab is a sibling layer above the card button (`actions` prop), because a `<button>` may not contain another button
- `components/vault/` — security banner, secrets table, env bundles
- `components/tasks/` — TaskDetailDrawer pieces (DoD, Dev/CI, attributes panel). The drawer itself edits a local `draft` copy and commits only through its Update button (`taskService.update` returns `Task | { error }` via `attempt`, so failures reach the user as a toast); ownership changes go through `taskService.assign`, because the main `PATCH /tasks/:id` route never accepts `assigneeId`. Closing runs through one `requestClose()`: a clean drawer closes at once, a dirty one (or one holding a typed comment) opens a confirm `Dialog` first, and a render-phase adjustment drops `task`/`draft`/`comment` whenever `open` is false, so all three call sites (Kanban, Tasks list, My Work — which keep the component mounted) can only ever reopen onto fresh server data. Deleting goes through `taskService.remove` behind its own confirm, reports to the parent via `onDeleted` (the parent owns the list copy) and is gated on `canDelete`

### Service boundary

- UI never imports mock data directly; use `lib/services/*`
- Each service module owns one domain and talks to `lib/api/http`
- `lib/services/index.ts` is a barrel — screens keep importing from `@/lib/services`
- `lib/api/http.ts` owns the transport only: URL, bearer token, JSON, error typing

```
app/ (routes)
  → feature components (dashboard, projects, …)
    → layout (AppShell, Sidebar, Topbar, ProjectHeader)
      → ui (Button, Input, Dialog, Toast, …)
        → lib/services (domain services)
          → lib/api/http (transport) → backend
        → lib/types
```

`lib/mock/` is retained **only** as the backend's seed source (see Backend
architecture). The frontend no longer imports it at runtime.

### Authorization (UX layer)

```
User → Org role → Project membership → Project role → Permission → UI action
```

The UI hides or disables unauthorized actions. The backend enforces the same
chain independently in `domain/access.ts`; both read the same persisted
permission matrix, so a role edited at `/settings/roles` affects the next
request. Frontend checks remain UX, never the security boundary.

### Vault

Treated as sensitive surface, not ordinary project data. Masked by default;
reveal requires `vault.reveal` server-side, returns ephemeral plaintext over a
POST body, is never cached, and is audited without the value. The client must
never write a revealed value to `localStorage`.

Payloads are stored encrypted at rest (AES-256-GCM envelope encryption) in a file
separate from the main datastore, and every vault lookup is scoped by project.

### Common Secret Vault (`/vault`)

The workspace-wide counterpart for credentials that belong to no single project:
a cloud root account, a status-page admin login, a shared admin token. Forcing
such a secret into one project would either hide it from the members who need it
or hand the whole project something far broader than the project.

The same two halves apply. `CommonVaultItem` is public metadata in
`commonVaultItems`; the secret itself lives only in `vault-payloads.json`,
encrypted, reachable only through `reveal`, and never returned by a list or a
get.

| | Project vault | Common Vault |
|---|---|---|
| Route | `/projects/:projectId/vault` | `/common-vault` |
| Guard | `requireProjectAccess("vault.*")` | `requirePermission("vault.*")` |
| Decided by | project role + assignment | **organization** role |
| Record shape | `VaultItem` (has `projectId`) | `CommonVaultItem` (has none) |
| Payload key | `<projectId>::<vaultId>` | `common::<vaultId>` |
| AAD | `vault:<projectId>:<vaultId>` | `vault:common:<vaultId>` |

Three deliberate properties:

1. **Zero new permissions.** The five existing `vault.*` actions are reused and
   resolved against the caller's org role, so the permission catalog, role
   templates and matrix needed no new entries. The rule stays simple: project
   vault = project role, common vault = org role.
2. **A separate array, not a nullable `projectId`.** `db.commonVaultItems` is
   its own collection so the project vault's invariant — every row belongs to a
   project — still holds, and neither surface can reach the other by accident.
3. **The scope is part of the ciphertext's identity.** Common secrets reuse the
   payload pipeline unchanged by passing the constant `COMMON_VAULT_SCOPE`
   (`store/store.ts`) where a project id would go. The AAD therefore namespaces
   to `common`, so a common secret cannot be copied into a project vault and
   decrypted there, or the other way round — a property the backend suite
   asserts in both directions.

On the frontend, `CommonVaultView` composes the same presentational children as
the project vault (`VaultSecretsTable`, `VaultEditorDialog`,
`VaultSecurityBanner`), all typed against `VaultItemMeta` — the row shape minus
`projectId` — precisely so they can serve both without pretending a shared
secret lives in a project. The editor's transport is a callback (`onSubmit`)
rather than an imported service, so the dialog knows how to collect a name and a
value and nothing about URLs or project ids. `VaultView` keeps its own
project-scoped wiring.

## Backend architecture

Strict layering — each layer may only call the one below it:

```
routes/     HTTP only: declare guards, validate input, call a service, send
  → services/   business rules, invariants, audit writes, notifications
    → domain/   pure logic: permissions, id generation, passwords, lookups
    → store/    persistence: JSON datastore + vault payload file
```

```
backend/src/
├── index.ts        Listen + graceful shutdown
├── app.ts          Express assembly (kept separate so tests can mount it)
├── config.ts       Env parsing with safe defaults
├── config/         mongo.ts — connection, replica-set check, health ping
├── database/       bootstrap · collections · indexes · persist · safeQuery
│                   + migrations/ (JSON → Mongo importer)
├── domain/         access · crypto · emailVerification · enums · ids ·
│                   masterKey · organizations · passwords · recoveryCodes ·
│                   scope · totp   (pure logic, every rule unit-tested here)
├── email/          mailer.ts — delivery seam; console mailer until SMTP lands
├── http/           cors · context · errors · middleware · pagination ·
│                   rateLimit · validate
├── routes/         One module per domain; index.ts only mounts
├── services/       One module per domain
├── store/          store.ts (persistence) + seed.ts (fixtures → datastore)
├── test/           harness · isolate (per-file test database isolation)
└── scripts/        smoke.ts · smoke-security.ts · reset-data.ts
```

Key decisions:

- **Authorization is declarative.** Routes declare `requireAuth`,
  `requirePermission(action)`, `requireProjectAccess(action)` or
  `requireTaskAccess(action)`. The enforcement story is one file, and every
  route states its requirement in one place.
- **Enum catalogs live once.** `domain/enums.ts` is derived from the same
  labels the frontend renders, so a union change surfaces as a type error
  rather than a runtime surprise.
- **The store is the only persistence concern.** Replacing the JSON file with
  Postgres is a repository change, not a route change.
- **Crypto has exactly one entry point.** Nothing outside `domain/` and
  `store/` touches `node:crypto` cipher calls. `domain/crypto.ts` holds the
  envelope format, `domain/masterKey.ts` resolves the key, and the store is the
  only caller — so Phase 24's KMS swap is one file.
- **Schema changes go through the migration table.** `SCHEMA_VERSION` plus a
  `MIGRATIONS` map means an existing workspace upgrades in place instead of being
  reseeded.
- **Domain types are shared.** The API imports `frontend/src/lib/types`, so UI
  and API cannot disagree about a `Task`.
- **Audit writes happen in services**, never from the client, and never include
  secret values.
- **Project-scoped lookups include the project.** `vault.reveal(projectId, id)`
  rather than `reveal(id)` — a guard proves access to the project in the URL, and
  the service proves the record belongs to it.

See [SECURITY.md](SECURITY.md) for the key hierarchy, the MFA flow, and what is
deliberately still not done.

### API surface

All routes are under `/api`. Auth is a bearer token (`Authorization: Bearer
…`); only the SHA-256 digest of a token is stored.

| Area | Endpoints |
|---|---|
| Health | `GET /api/health` |
| Auth | `POST /signup`, `/verify-email`, `/resend-verification` (pre-auth; see [API.md](API.md)) · `POST /login`, `/mfa/verify`, `/dev-session`, `/logout`, `/change-password` · `GET /me`, `/permissions` · `PATCH /me` (name/email/department edit: validated by `optionalString`/`optionalEmail`, email unique per member → 409, initials recomputed, email change audited as `profile.updated`) |
| Users | `GET /` · `GET /:userId` · `PATCH /:userId/org-role` |
| Dashboard | `GET /dashboard` |
| Projects | `GET|POST /` · `GET|PATCH|DELETE /:projectId` · members · activity · setup-guide |
| Tasks | `GET /tasks/my-work` · `GET|PATCH|DELETE /tasks/:taskId` · status · assignee · comments · checklist |
| Board | `GET|POST /projects/:projectId/tasks` |
| Vault | `GET|POST /projects/:projectId/vault` · `GET|PATCH|DELETE …/:vaultId` · `POST …/reveal` · `POST …/rotate` |
| Common vault | `GET|POST /common-vault` · `GET|PATCH|DELETE /common-vault/:vaultId` · `POST /common-vault/reveal` · `POST /common-vault/rotate` |
| MFA | `GET /security/mfa` · `POST /security/mfa/{enroll,confirm,disable,recovery-codes}` |
| Documents | `GET|POST /documents` · `GET|PATCH|DELETE /documents/:documentId` |
| Announcements | `GET /announcements` · `PATCH|DELETE /:id` · project feed under `/projects/:projectId/announcements` |
| Integrations | catalog · global connections · per-project git/jira/miro |
| Roles | templates · matrix · resolve · project assignments · overrides · explain |
| Audit | `GET /audit` · `GET /audit/actions` (read-only by construction) |
| Security | org settings · posture · sessions · connected accounts · mfa |
| Notifications | `GET /` · unread-count · read-all · read/unread · delete |
| Daily summary | `GET /` · notes · activity · summary · generate |

List endpoints accept `?limit`/`?offset`; the limit is always clamped to a
maximum of 200 (`limit=0` means "the maximum", not "unlimited" — a limit a
caller can switch off is not a limit) and responses are always plain arrays, so
the service signatures stay simple.

Vault `reveal`/`rotate` take the item id in the **request body**: a secret's
identifier should not land in access logs or browser history.

### Deliberately not done yet

- **KMS integration** — `domain/masterKey.ts` is the single seam; env var stands in
- **QR code rendering** — needs a dependency or a third-party image service that would leak the secret; manual entry works in every authenticator app
- **Real SSO handshake** — `ssoStatus: "enforced"` correctly *refuses* password login; the provider exchange is Phase 24
- **Binary file storage** (Phase 24) — documents register metadata only
- **httpOnly cookie sessions** (Phase 24) — the token currently sits in
  `sessionStorage`, which is XSS-readable
- **SMTP delivery** — `email/mailer.ts` prints activation links to the backend
  console. Production *forces* `REQUIRE_EMAIL_VERIFICATION=true`, so a real
  provider must be wired through `setMailer()` before cutover or nobody can
  complete sign-in (SECURITY.md §4)

## Testing architecture

Both packages have a test suite, and both suites are designed around the same
idea: **test the real thing, not a stand-in for it.**

### Backend — zero dependencies

`backend/` uses Node's built-in test runner (`node --test`) through `tsx`. No
test framework is installed, and none is needed: the runner, assertions and
mocks all ship with Node. That keeps the dependency surface at zero, which
matters more for a service than any individual feature of a framework.

```
src/
├── domain/*.test.ts    pure logic — no I/O at all
├── store/*.test.ts     persistence, encryption on the way in and out
├── http/*.test.ts      the real Express app, booted on an ephemeral port
└── test/
    ├── isolate.ts      MUST be the first import in every test file
    └── harness.ts      startServer() and a small typed HTTP client
```

**`test/isolate.ts` is the load-bearing piece.** The app keeps its datastore and
its master key in process-wide module state and reads configuration once, at
import time. Without isolation a test would write to `backend/.data` and encrypt
with the developer's real key. `isolate.ts` points both at a throwaway temp
directory and a fixed test key *before* anything else loads.

It has to be a separate side-effect **import**, not a function call, because
JavaScript evaluates imports in written order — a function could never run early
enough. That constraint is the whole reason the file exists, and it is the first
thing to understand when adding a test.

Each test *file* gets its own process (Node's default), so a per-process random
directory gives every file a private datastore with no cleanup logic.

**`http/*.test.ts` boots the real `createApp()`** on port `0`. Routing,
middleware, validation, guards, services and the store are all the production
ones — only the port and the datastore differ. A broken guard fails here even
though every unit test passes.

### Frontend — Vitest + Testing Library

`frontend/` uses Vitest. It runs the project's TypeScript with no Babel config
and reads `tsconfig.json` paths, so `@/components/ui/Button` resolves in a test
exactly as it does in a page. A test that has to import things differently from
the app is a test that drifts.

The environment is `jsdom` by default, opted out per file with a
`// @vitest-environment node` docblock for pure-logic tests. An opt-out per file
beats an opt-in per directory: a new test file works the moment it is written,
and the exception is visible at the top of the file that needs it.

`vitest.setup.ts` owns the three things every component test needs and should not
re-declare: unmounting between tests, fakes for `next/navigation` and
`next/link`, and a `navigator.clipboard` stub.

### Tests versus smoke scripts

Both exist because they answer different questions.

| | `npm test` | `npm run smoke` |
|---|---|---|
| Runs against | the app, in-process | a live server, over HTTP |
| Needs a server | no | yes |
| Touches your real data | no (temp dir) | yes |
| Covers CORS, process lifecycle | no | yes |
| Use it for | every change | after deploying, or debugging the live stack |

`npm test` is the gate. The smoke scripts are a deployment health check.

### Deliberately not done yet

- **Visual regression** — no screenshot baselines
- **Browser E2E** (Playwright) — no full user journey through a real browser
- **Load / performance testing**
- **CI wiring** — the suites run locally; there is no pipeline invoking them yet

These are Phase 24.

## Scalability principles

- Domain folders grow per feature phase
- Shared ui/layout never fork per page
- Types are the contract between UI and services
- Backend routes/services/domain grow as one folder per domain, not per feature
- Cross-cutting HTTP concerns stay in `http/`; cross-cutting data concerns in `domain/`
- Tests live *next to* what they test (`domain/crypto.test.ts` beside
  `domain/crypto.ts`), so a new module and its tests are added together
