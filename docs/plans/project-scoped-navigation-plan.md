# WorkSphere — Project-Scoped Navigation Architecture (Phase 0 Audit & Plan)

Status: **IMPLEMENTED** — Phases 0–6 complete and verified. See
[§13 Implementation record](#13-implementation-record) for what was actually
built and what was actually run.

> This plan was authored in plan mode at
> `~/.opencode/plan/project-scoped-navigation-plan.md` and moved here in Phase 6,
> because the plan-mode sandbox is not the repository.

---

## 1. Executive summary

The brief describes a bug where "the project sidebar and layout remain visible"
after clicking Dashboard. **I could not reproduce that symptom, and the
investigation says the underlying problem is the inverse of what was reported.**

What actually exists today:

- There is **no project shell at all**. The persistent vertical sidebar is
  *always* the global sidebar.
- Project navigation exists only as a **horizontal tab strip** inside
  `ProjectHeader`, which renders only on project routes.
- Clicking "Dashboard" from inside a project correctly leaves the project shell
  — verified against the running app, not assumed.

So the real defect is a **navigation-context mismatch in the other direction**:
inside a project, the persistent chrome is the *global* navigation, with a small
"Project context" badge above it, while the header and content are
project-scoped. A member sees global destinations (including a competing
Dashboard) sitting next to project context, and cannot tell which navigation
context they are in.

This is a genuine defect and it matches the *intent* of the brief
(§2: "Users cannot reliably distinguish project-level navigation from global
navigation"). The fix is the same fix the brief asks for: make the shell
route-determined, and give the project its own sidebar with a single
"Back to Workspace" exit.

---

## 2. Current architecture (verified)

### Route groups → layout

| Route group | Layout file | Shell rendered |
|---|---|---|
| `src/app/layout.tsx` | root | html/body, providers only |
| `src/app/(auth)/*` | none | bare auth pages |
| `src/app/(dashboard)/*` | `(dashboard)/layout.tsx` | `AppShell` (no `projectContext`) |
| `src/app/projects/[projectId]/*` | `projects/[projectId]/layout.tsx` | `AppShell` (**with** `projectContext`) |

`AppShell` is a **client** component (`components/layout/AppShell.tsx`) that owns
collapse state, the mobile drawer, and breadcrumb derivation. Both layouts pass
the *same* component; the only difference is the optional `projectContext` prop.

### Navigation configuration — duplicated in two places

| Location | Contents | Persistence |
|---|---|---|
| `components/layout/Sidebar.tsx` → `mainNav` | Dashboard, My Work, Projects, Team, Documents, Reports, Integrations, Notifications + Organization/Settings footer | always rendered |
| `components/layout/ProjectHeader.tsx` → `tabs` | Overview, Board, Tasks, Vault, Documents, Setup Guide, Activity, Announcements, Integrations, Settings | project routes only |

There is **no** shared route-helper or navigation module in the repo
(`grep` for `*nav*` / `*route*` / `*path*` under `src/lib` returns nothing).
Route strings are hardcoded at each call site. There is also **no**
`middleware.ts`; authentication is enforced per-page via
`authService.getCurrentUser()` and per-request by the backend.

### How `projectContext` is used today

`Sidebar` uses it for exactly one thing: a badge linking to
`/projects/{id}/overview` ("Project context", project name, project key). It does
**not** change the nav list. The global `mainNav` renders unconditionally.

### Empirical verification (running app, port 3000)

`GET /projects/proj-1/overview` → 200, 75,940 bytes:

| Global nav label present in project page HTML | Found |
|---|---|
| `>My Work<`, `>Projects<`, `>Team<`, `>Documents<`, `>Reports<`, `>Integrations<`, `>Notifications<` | **True** (all) |
| `Project context` | **True** |
| `<aside>` count | 2 |

`GET /dashboard` → 200:

| Check | Result |
|---|---|
| `Project context` | absent |
| Project name / key | absent |
| `<aside>` count | 1 |

Both `<aside>` elements on the project page are legitimate: one is the fixed
`w-60` sidebar, the other is a `space-y-6` content layout element from the
Overview page itself. **There is no nested/duplicated layout bug.**

---

## 3. Root cause

`Sidebar` renders a single, unconditional global `mainNav`. The project layout
passes `projectContext`, which only adds a badge. Nothing in the shell is
*derived from the route* beyond that badge, so:

1. The persistent navigation never reflects "I am inside a project".
2. Global destinations — including **Dashboard** — compete with project context
   (violates Rule 4).
3. Project navigation is split across two mechanisms (vertical global sidebar +
   horizontal project tab strip), so project state is expressed twice and
   inconsistently.

A sidebar click handler is **not** the cause, and no router change is needed.
Next's App Router already does the right thing on route→layout mapping; the
shell simply declines to differentiate.

---

## 4. Route-to-layout mapping (target)

| Route | Shell | Sidebar |
|---|---|---|
| `/`, `/dashboard`, `/my-work`, `/projects`, `/projects/new`, `/team`, `/documents`, `/reports`, `/integrations`, `/notifications`, `/settings/**` | Common | `CommonSidebar` |
| `/projects/[projectId]` | Project | redirects → `.../overview` |
| `/projects/[projectId]/overview` | Project | `ProjectSidebar` |
| `/projects/[projectId]/board` | Project | `ProjectSidebar` |
| `/projects/[projectId]/tasks` | Project | `ProjectSidebar` |
| `/projects/[projectId]/vault` | Project | `ProjectSidebar` |
| `/projects/[projectId]/documents` | Project | `ProjectSidebar` |
| `/projects/[projectId]/setup-guide` | Project | `ProjectSidebar` |
| `/projects/[projectId]/announcements` | Project | `ProjectSidebar` |
| `/projects/[projectId]/integrations` | Project | `ProjectSidebar` |
| `/projects/[projectId]/activity` | Project | `ProjectSidebar` |
| `/projects/[projectId]/settings` | Project | `ProjectSidebar` |
| `/login`, `/forgot-password`, `/reset-password` | Auth | none |

Selection stays **route-determined** (layout group), not client state — this is
what makes Rule 6 (direct URL, refresh, back/forward) work for free.

---

## 5. Decisions (RESOLVED)

### 5.1 Destinations with no equivalent — omitted

Confirmed: **omit** rather than invent pages.

| Requested | Resolution |
|---|---|
| Milestones | **Omitted** — no milestones in the data model, no route. Follow-up feature. |
| Team (project) | **Omitted** — only global `/team` exists. Members remain visible in the project header. Follow-up. |
| Reports (project) | **Omitted** — only global `/reports` exists. Follow-up. |
| Daily Updates | **Mapped → `Announcements`** (`/announcements`), the existing project-scoped equivalent. |

No placeholder or stub pages will be created.

### 5.2 Horizontal tab strip — remove (confirmed)

`ProjectHeader`'s `tabs` is removed so project navigation lives in exactly one
place (the sidebar).

**Flow-safety proof:** the tab strip has exactly 10 destinations, and the new
project sidebar has the same 10. The mapping is 1:1, so removing the strip loses
**no** destination and no feature. `ProjectHeader` keeps project identity (name,
key, status badge, PM, avatar group) and all five quick-action buttons (Add Task,
Upload, Add Secret, Announce, Settings) — those are unaffected.

### 5.3 Existing features — preserved and mapped

Vault, Setup Guide, Announcements and Integrations are retained, each mapped to
its real route.

### 5.4 Final project sidebar specification

Ordered as implemented. Ten items, in three visual groups separated by spacing
(same sidebar, one scroll container — no extra chrome):

| # | Label | Route |
|---|---|---|
| — | *Project identity block* (badge, name, key) | → `/{projectId}/overview` |
| 1 | Overview | `/projects/{id}/overview` |
| 2 | Board | `/projects/{id}/board` |
| 3 | Tasks | `/projects/{id}/tasks` |
| 4 | Vault | `/projects/{id}/vault` |
| 5 | Documents | `/projects/{id}/documents` |
| 6 | Announcements | `/projects/{id}/announcements` |
| 7 | Activity | `/projects/{id}/activity` |
| 8 | Integrations | `/projects/{id}/integrations` |
| 9 | Setup Guide | `/projects/{id}/setup-guide` |
| 10 | Project Settings | `/projects/{id}/settings` |
| — | *divider* | |
| — | **Back to Workspace** | `/dashboard` |

Rules enforced by this spec:

- **No `/dashboard` link anywhere in the project sidebar** (Rule 4).
- **Exactly one** workspace-exit control — "Back to Workspace", alone in the
  footer below the divider (Rule 3).
- Every href built by the shared `projectPath()` helper, so the project id is
  never hand-written (Rule 2).
- Active state via `pathname === href || pathname.startsWith(href + "/")`, with
  `aria-current="page"`.
- Collapsed: icon + `title` + `aria-label`; expanded: icon + label.

---

## 6. Files expected to change

| File | Phase | Change |
|---|---|---|
| `src/lib/navigation.ts` **(new)** | 1–2 | Single source of truth: common nav, project nav, `projectPath(id, slug)` helper |
| `src/components/layout/CommonSidebar.tsx` **(new, extracted)** | 2 | Current `Sidebar` global nav, verbatim styling |
| `src/components/layout/ProjectSidebar.tsx` **(new)** | 2 | Project identity + project nav + single "Back to Workspace" |
| `src/components/layout/Sidebar.tsx` | 2 | Reduced to a thin dispatcher, or removed in favour of the two above |
| `src/components/layout/AppShell.tsx` | 1 | Render `ProjectSidebar` when `projectContext` is set, else `CommonSidebar` |
| `src/components/layout/ProjectHeader.tsx` | 2 | Consume shared config; drop duplicate tab strip if 5.2(a) |
| `src/app/projects/[projectId]/layout.tsx` | 1 | Pass project identity for both sidebar and header |
| `src/components/layout/*.test.tsx` **(new)** | 5 | Sidebar selection, Back to Workspace, no-global-Dashboard |
| `docs/ARCHITECTURE.md` | 6 | Route→layout mapping + navigation rules |
| `docs/DESIGN.md` | 6 | Only if nav conventions live there |
| `docs/PHASES.md`, `docs/MEMORY.md`, `README.md` | 6 | Progress record |
| `docs/plans/project-scoped-navigation-plan.md` | 0, 6 | This document, with final status |

Deliberately **not** touched: backend, API contracts, permission model, design
tokens (`globals.css`), `Button`/`Input`/`Avatar`, auth services.

---

## 7. Behaviour rules to implement

1. **Rule 1 — opening a project.** Already satisfied: `ProjectsView.tsx:129`
   links to `/projects/{id}/overview`, and `projects/[projectId]/page.tsx`
   redirects the bare segment to `/overview`. Keep as-is; add tests.
2. **Rule 2 — project navigation.** All existing project routes keep their
   identifiers via a single `projectPath()` helper.
3. **Rule 3 — Back to Workspace.** Exactly one, bottom of `ProjectSidebar`,
   above a divider, `ArrowLeft` icon, visible label when expanded,
   `title` + `aria-label` when collapsed, plain `Link` to `/dashboard` (not
   `router.back()`).
4. **Rule 4 — Dashboard isolation.** `ProjectSidebar` must not contain a
   `/dashboard` link. Overview is the project landing page.
5. **Rule 5 — project context.** Name/key/ID from the layout's `params.projectId`
   only; no hardcoded sample data.
6. **Rule 6 — direct URLs / refresh / history.** Guaranteed by keeping
   selection in the layout group rather than client state.

Accessibility: `aria-label` on collapsed icon-only items, `title` tooltips,
`aria-current="page"` on the active link, keyboard reachable, focus rings
preserved.

---

## 8. Test plan (Vitest + Testing Library, already installed)

Existing infra to reuse: `frontend/vitest.config.mts`, `vitest.setup.ts`
(cleanup, `next/navigation` + `next/link` fakes, clipboard stub), and the
`// @vitest-environment node` opt-out convention.

| # | Test | Type |
|---|---|---|
| 1 | `/dashboard` renders common sidebar, no project sidebar | component |
| 2 | Project route renders project sidebar, no common sidebar | component |
| 3 | Project sidebar contains **no** `/dashboard` link | component |
| 4 | Back to Workspace → `/dashboard` | component |
| 5 | Back to Workspace is the only workspace-exit control in project sidebar | component |
| 6 | Overview/Board/Tasks preserve the project id | component |
| 7 | Active item styling follows the pathname | component |
| 8 | Collapsed sidebar keeps icon + accessible label | component |
| 9 | Switching project id updates name/key/context | component |
| 10 | Invalid/unauthorised project → not-found path | unit (mock `getById` → `undefined`) |
| 11 | Sidebar nav config matches real route files (no dead links) | unit |

Note: full-page navigation (refresh, back/forward) is best verified manually or
with Playwright; Vitest+jsdom cannot exercise a real history stack. I will verify
those by HTTP against the running dev server and say so explicitly rather than
claim a test I did not run.

Gates: `npm run lint`, `npm run typecheck`, `npx vitest run`, `npm run build`,
plus the existing 67 frontend / 174 backend checks must stay green.

---

## 9. Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Removing the tab strip changes 11 pages | Medium | Decision 5.2; verify every page after |
| Collapse state resets crossing the layout boundary | Low | Inherent to two shells; acceptable, note in docs |
| Sidebar is `"use client"`, layout is async server | Low | Pass plain serialisable project context across, as today |
| Duplicated nav config drifts again | Medium | One `navigation.ts` module both sides import |
| Nav config drifts from actual route files | Medium | Test 11 fails if a configured route does not exist |
| `getById` swallows 403/404/network alike → `notFound()` | Low | Pre-existing; Phase 4 may split error types, optional |
| Breadcrumbs currently show "WorkSphere → /dashboard" inside projects | Low | Legitimate breadcrumb; leave, but confirm it is not read as project nav |

---

## 10. Deliberately not done

- No router, state-management or design-system replacement.
- No backend/API/permission changes.
- No new functional pages for Milestones / project Team / project Reports
  (Decision 5.1).
- No visual redesign; existing tokens, spacing, typography, active/hover/focus
  states preserved.
- No Playwright/E2E or visual regression (that is Phase 24 work).

---

## 11. Implementation checklist

- [x] **Phase 0** — audit, root cause, plan
- [x] **Phase 1** — route/layout separation (`navigation.ts`, `AppShell` dispatch, layout param wiring)
- [x] **Phase 2** — `CommonSidebar` + `ProjectSidebar`, single Back to Workspace, remove global Dashboard from project nav
- [x] **Phase 3** — verify common workspace unaffected
- [x] **Phase 4** — project id propagation, loading/error/not-found, no cross-project leakage
- [x] **Phase 5** — tests + lint + typecheck + build + live HTTP verification
- [x] **Phase 6** — docs (ARCHITECTURE, DESIGN if applicable, PHASES/MEMORY/README, this plan)

---

## 12. Canonical documentation

No `APPLICATION_CONTEXT.md` exists. Update existing sources of truth rather than
adding a competing document:

- `docs/ARCHITECTURE.md` — route→layout mapping, navigation rules, component paths
- `docs/DESIGN.md` — only if it documents navigation conventions
- `docs/PHASES.md` + `docs/MEMORY.md` — progress record (repo convention)
- `README.md` — if route docs appear there
- `docs/plans/project-scoped-navigation-plan.md` — this file (new dir; no existing convention to follow)

Product identity check: `WorkSphere` is already used consistently; a repo-wide
grep found **zero** `FieldOps` references. Nothing to rename.
---

## 13. Implementation record

### Files changed

| File | Action | Phase |
|---|---|---|
| `frontend/src/lib/navigation.ts` | **new** — `COMMON_NAV`, `COMMON_FOOTER_NAV`, `PROJECT_NAV`, `projectPath()`, `projectHome()`, `isActivePath()`, `WORKSPACE_HOME` | 1–2 |
| `frontend/src/components/layout/SidebarFrame.tsx` | **new** — shared sidebar chrome + `SidebarLink` | 2 |
| `frontend/src/components/layout/CommonSidebar.tsx` | **new** — extracted global nav | 2 |
| `frontend/src/components/layout/ProjectSidebar.tsx` | **new** — project nav, identity block, Back to Workspace | 2 |
| `frontend/src/components/layout/AppShell.tsx` | modified — dispatches sidebar on `projectContext`; breadcrumbs use `WORKSPACE_HOME` / `projectHome()` | 1 |
| `frontend/src/components/layout/ProjectHeader.tsx` | modified — tab strip removed; identity + quick actions kept | 2 |
| `frontend/src/app/projects/[projectId]/layout.tsx` | modified — documents why the layout owns shell selection; unchanged behaviour | 1 |
| `frontend/src/components/layout/Sidebar.tsx` | **deleted** — superseded by the two sidebars above | 2 |
| `frontend/src/lib/navigation.test.ts` | **new** — 18 checks on nav config + route helpers | 5 |
| `frontend/src/components/layout/Sidebar.test.tsx` | **new** — 30 checks on both shells | 5 |
| `frontend/vitest.setup.ts` | modified — `next/link` mock now forwards all props | 5 |
| `docs/ARCHITECTURE.md`, `docs/plans/…`, `docs/PHASES.md`, `docs/MEMORY.md`, `README.md` | modified | 6 |

Not touched: backend, API contracts, permission model, `globals.css` design
tokens, `Button`/`Input`/`Avatar`, auth services.

### Deviations from the plan

- **Sidebar chrome was extracted into `SidebarFrame.tsx`** rather than letting the
  two sidebars each render their own `<aside>`. The brief forbids duplicating the
  common sidebar; a shared frame is what actually guarantees the two shells stay
  visually and behaviourally identical apart from their links.
- **The wordmark link became context-aware.** It originally pointed at
  `/dashboard` in both shells, which would have made the logo a second,
  unlabelled exit from a project. Inside a project it now points at that
  project's overview. This makes "exactly one link to `/dashboard`" structural
  rather than conventional, and it is asserted by a test.

### Test infrastructure bug found and fixed

The `next/link` mock in `vitest.setup.ts` forwarded only `href` and `children`.
It silently discarded `aria-current`, `aria-label`, `title` and `className`, so
the first run of the sidebar tests failed for reasons unrelated to the feature.
Fixed by spreading all props. Worth noting because a lossy mock can hide a real
regression just as easily as it causes a spurious failure.

### Verification actually run

| Command | Result |
|---|---|
| `npm run lint` (frontend) | exit 0, no errors or warnings |
| `npx tsc --noEmit` (frontend) | exit 0 |
| `npx vitest run` (frontend) | **115 passed / 115** (6 files) — up from 67 |
| `npm run build` (frontend) | Compiled successfully |
| `npm run typecheck` (backend) | exit 0 |
| `npm test` (backend) | **174 passed / 174** — unchanged |
| `npm run smoke` | 41 checks passed |
| `npm run smoke:security` | 34 checks passed |

Live HTTP against the dev server:

- 15/15 common routes → 200; 10/10 project routes → 200
- `/projects/proj-1` → 307 → `/projects/proj-1/overview`
- `proj-nope`, `does-not-exist`, `999` → **404**
- `/projects/proj-1/overview` contains project nav + "Back to Workspace";
  contains **no** "My Work" or "Reports"
- `/dashboard` contains global nav; contains **no** "Project context" and **no**
  "Back to Workspace"
- exactly one `aria-current="page"` on a project page
- the removed tab strip's markup (`-mx-1 overflow-x-auto`) is gone
- `/projects/proj-2/board` shows "Payments" and contains no `proj-1` href

### Not verified

- **Browser back/forward and refresh** were reasoned about (shell selection lives
  in the router's layout tree, so they resolve without client state) but not
  exercised in a real browser. jsdom has no history stack; that needs Playwright.
- **Visual/responsive appearance** was not screenshot-compared. Behavioural
  assertions cover collapsed labels and accessible names; pixels were not checked.
