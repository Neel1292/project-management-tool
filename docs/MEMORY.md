# WorkSphere — Memory

## Branding

- **Name:** WorkSphere
- **Tagline:** Your Projects. Your Team. One Workspace

## Completed

- Phases 1–19
- **Phase 20: Security hardening**
  - `/settings/security` — posture score, password policy, MFA/sessions, SSO, IP allowlist, vault safeguards
  - `/settings/profile` — profile, MFA toggle, change password (mock), connected accounts, sessions revoke
  - Login SSO CTA reflects configured Okta (still disabled/mock)
  - `securityService` + `lib/mock/security.ts`; permission `security.manage`
  - Docs: RULES + ARCHITECTURE updated
- **Dashboard ↔ Stitch Global Dashboard alignment**
  - Layout: KPIs → Project Health Monitor table → My Work Today + AI EOD → Activity
  - Widgets in `frontend/src/components/dashboard/`
  - Extended `DashboardData` KPIs (utilization, due-today progress, personal open tasks)
  - Derived project health badges (on_track / needs_attention / at_risk)
  - AI EOD briefing is point-wise (project → task/ticket lines); section header icons; Share to Slack stub
  - Dashboard icons aligned to Stitch Material Symbols via Lucide equivalents (KPI / section / feed / toolbar)
  - Reusable `Toast` / `useToast` (`success` | `error` | `info` | `warn`; default 1.5s / error 3s); all app toasts migrated to shared top-center Toast
  - Project Health Monitor: removed Live stream indicator (not shown on dashboard)
- **Stitch 4-screen UI alignment (My Work, Kanban, Vault, Task Detail)**
  - Shared `KpiCard` (`components/ui/KpiCard.tsx`) for Dashboard + My Work
  - `/my-work`: KPI row → tabbed tasks table → sprint goal / review rail / EOD scratchpad
  - Project board: sprint header, enhanced TaskCard (blocked/git/PR), sync footer
  - Project vault: security banner + session lock, secrets table, env bundle cards
  - Task drawer: wider two-column layout (DoD, Dev/CI, attributes / vault / attachments)
  - Refs: `docs/stitch/project-management-platform/{my-work,kanban-board,project-vault,task-detail}.{html,png}`
- **Phase 21: Backend APIs**
  - `backend/` — Express 4 + TypeScript, layered `routes → services → domain → store`
  - **Auth**: scrypt password hashes, opaque bearer tokens stored as SHA-256 digests only, org `sessionTimeoutMinutes` / `maxSessionsPerUser` enforced, password change revokes other sessions
  - **Enforcement**: `requireAuth` / `requirePermission` / `requireProjectAccess` / `requireTaskAccess` middleware evaluate `org role → project role → override` against a persisted permission matrix; the admin template is pinned so an org cannot lock itself out
  - **Persistence**: JSON datastore + a *separate* vault-payload file; `getDb()`/`mutate()` are the only I/O boundary, so Postgres is a repository swap
  - **Audit**: written by services, never from the client, never containing secret values; capped by `AUDIT_LOG_LIMIT`
  - **Coverage**: 15 service modules, 16 routers, full API surface mirroring every frontend service
  - **Verification**: `npm run smoke` — 41 assertions over auth, least privilege, validation, lifecycle, counter refresh, vault secrecy, roles, integrations, and audit; also `npm run typecheck`
  - **Frontend swap**: `lib/api/http.ts` (transport) + one service module per domain; `lib/services/index.ts` is a barrel so no page changed its imports. `lib/mock/` survives only as the backend's seed source
  - Vault `reveal`/`rotate` take the item id in the POST body so the secret identifier never enters a URL or access log
  - Docs: ARCHITECTURE (backend architecture + API surface), PHASES, RULES, README updated
- **Phase 22: Encryption / security**
  - **Envelope encryption at rest** — `domain/crypto.ts`: AES-256-GCM with a per-secret DEK wrapped by an env-supplied KEK; AAD binds each ciphertext to its record (`vault:<projectId>:<vaultId>`)
  - **Key management** — `domain/masterKey.ts` is the single seam: `VAULT_MASTER_KEY` env → dev key file → refuse to boot in production. Rotating the KEK only re-wraps DEKs (`crypto.rewrapSecret`)
  - **Real MFA (TOTP, RFC 6238)** — `domain/totp.ts` + `domain/recoveryCodes.ts`; two-step login where the password step never issues a session once MFA applies; 5-minute single-use challenges with 5-attempt lockout
  - **Recovery codes** — 10 single-use codes, scrypt-hashed, shown once; a 6-digit input is treated as TOTP, anything else as a recovery code (one field covers both)
  - **TOTP secrets are encrypted too** — they are credentials; readable only via `store.openMfaSecret`
  - **Policy now enforced, not just stored** — `mfaPolicy` (`off`/`optional`/`required`) and `ssoStatus: enforced` both block sign-in server-side; `required` + unenrolled returns an explanatory `policyBlock` rather than stranding the user
  - **Schema v1 → v2 migration** — additive migration table in `store/store.ts`; existing installs upgrade in place, no reseed
  - **Payload upgrade is automatic** — legacy keys re-keyed and plaintext sealed on first load; orphaned payloads dropped when a project is deleted
  - **Fixed a real cross-project leak** — `vault.reveal`/`rotate`/`update`/`remove` now scope lookups by project (caught by the new test)
  - **Frontend** — `LoginForm` two-step sign-in, `MfaPanel` enrolment/removal with one-time recovery codes, org-role params dropped from per-caller service methods
  - **Docs** — new [SECURITY.md](SECURITY.md) plain-language guide (key hierarchy, TOTP, policy table, what's deliberately not done)
  - Verification: `npm run smoke:security` (34 checks) + `npm run smoke` (41 checks) + 26/26 pages 200
- **Phase 23: Testing**
  - **Backend suite, zero dependencies** — Node's built-in `node --test` via `tsx`. No test framework installed; assertions, runner and mocks all ship with Node
  - **`test/isolate.ts` is the load-bearing piece** — must be the *first import* in every test file. The datastore and master key are process-wide module state read at import time, so a test without isolation would write to `backend/.data` and encrypt with the developer's real key. It must be a side-effect import rather than a function call because JS evaluates imports in written order — a function could never run early enough
  - **Per-file process, per-process temp dir** — Node runs each test file in its own process, so a random dir gives every file a private datastore with no cleanup logic
  - **`test/harness.ts`** — `startServer()` boots the *real* `createApp()` on port 0; `server.client()` gives a small typed HTTP client (`get`/`post` throw on non-2xx; `status()` for "must be rejected" assertions)
  - **Tests sit next to what they test** — `domain/crypto.test.ts` beside `domain/crypto.ts`, so a module and its tests are added together
  - **RFC 6238 published test vectors** in `domain/totp.test.ts` pin TOTP to the standard rather than to itself — the only real way to be confident a member's authenticator app agrees with us
  - **Frontend suite** — Vitest + Testing Library; `jsdom` by default, `// @vitest-environment node` to opt out; `vitest.setup.ts` owns cleanup, `next/navigation`/`next/link` fakes and the clipboard stub
  - **Kept the smoke scripts** — they answer a different question (is a *live* server healthy, including CORS and process lifecycle) than `npm test` (is the code correct). Documented the split rather than creating two sources of truth
  - **Fixed a privilege-escalation footgun** — `domain/access.can()` let a *project* role grant organization-scoped powers (`role.manage`, `security.manage`, `team.manage`, `audit.view`). No route exploited it, but one careless `requireProjectAccess("team.manage")` would have. Org-scoped actions are now decided by the org role alone (`isOrganizationScoped`)
  - **Fixed a 500-that-should-be-a-400** — `express.json()` rejects malformed bodies with its own status, but `errorHandler` only understood `ApiError`, so invalid JSON returned "Something went wrong" and invited a pointless retry
  - **Added pagination to `GET /projects`** — the route ignored `?limit`/`?offset` while the API docs promised them on list endpoints
  - **Accessibility fix** — `Input`'s error span had no `role="alert"`, so validation errors were unannounced to screen readers on any form using it (including the MFA code step)
  - **Cleared all 4 pre-existing lint errors** — `TaskDetailDrawer` and `VaultEditorDialog` cleared stale state inside an effect; both now adjust state during render (React's documented pattern for "reset when a prop changes"), so fields are correct on the first painted frame instead of one frame late. Also removed a dead `prefer-const` pair and an unused `Badge` import
  - Docs: ARCHITECTURE gains a "Testing architecture" section (including tests-vs-smoke), PHASES updated
  - Verification: backend `npm test` 174 checks + `npm run typecheck`; frontend `npm test` 67 checks + `npm run typecheck` + clean `npm run lint` + successful `next build`; `npm run smoke` 41 + `npm run smoke:security` 34 against the live server; 16/16 pages 200

- **Navigation architecture: common workspace vs project workspace**
  - **Root cause found by audit, not assumption** — there was *no* project shell. `Sidebar` rendered one unconditional global `mainNav`; the project layout only added a "Project context" badge. Project nav lived in a horizontal tab strip inside `ProjectHeader`. Verified against the running app: `/projects/proj-1/overview` rendered the full global sidebar (My Work, Projects, Team, Documents, Reports, Integrations, Notifications) alongside project context
  - **The reported symptom did not reproduce** — clicking Dashboard *did* leave the project shell correctly (`/dashboard` renders clean common chrome, no project context). There was no sticky project sidebar because there was no project sidebar. Documented rather than papered over
  - **`lib/navigation.ts` is now the only place routes are declared** — `COMMON_NAV`, `COMMON_FOOTER_NAV`, `PROJECT_NAV`, `projectPath()`, `isActivePath()`. Previously nav was written out inline in two components and could drift
  - **Project nav items are slugs, not paths** — `projectPath(id, slug)` always prefixes the project id, so a project destination *cannot* point outside the project. The "no competing Dashboard" rule lives in the data, not in a component filter, so editing JSX cannot reintroduce it
  - **`SidebarFrame.tsx` holds the shared sidebar chrome** — positioning, collapse toggle, wordmark, active styling, collapsed-label rules. `CommonSidebar` and `ProjectSidebar` are thin renderers over the shared config, which is what prevents the duplication the brief forbids
  - **Shell selection stays in the router** — the layout group decides, not client state, so direct URLs, refresh and back/forward resolve with no bookkeeping
  - **Removed `ProjectHeader`'s horizontal tab strip** — project nav now lives in one place. Safe because the strip's 10 destinations and the sidebar's 10 are a 1:1 mapping; the header keeps identity and its quick actions (five then, four now — the `Add Task` shortcut linked to the board rather than a create form and was removed 2026-11-04)
  - **Wordmark link made context-aware** — it pointed at `/dashboard` in both shells, which would have made the logo a second unlabelled exit from a project. Inside a project it goes to that project's overview, so "exactly one link to /dashboard" is now structural and test-enforced
  - **Milestones / project Team / project Reports omitted** — no pages, no data model. Confirmed rather than stubbed, since a placeholder page linking nowhere is worse than an absent item. "Daily Updates" maps to the existing Announcements
  - **Fixed a lossy test mock** — the `next/link` mock in `vitest.setup.ts` forwarded only `href`/`children`, discarding `aria-current`, `aria-label`, `title` and `className`. It made the first sidebar test run fail for unrelated reasons; a lossy mock can hide a real regression as easily as it causes a false one
  - Verification: frontend 115 tests (up from 67) + clean lint + clean typecheck + successful build; backend 174 tests + smoke 41 + smoke:security 34 unchanged; 15/15 common + 10/10 project routes 200; bare `/projects/{id}` 307s to overview; three invalid ids 404; proj-2 shows no proj-1 leakage
  - **Not verified**: real browser back/forward and refresh (jsdom has no history stack — needs Playwright); visual/responsive pixels were not screenshot-compared
  - Docs: ARCHITECTURE gains "Two shells, selected by the router" + navigation rules + component table; new `docs/plans/project-scoped-navigation-plan.md` with the full audit and implementation record

- **Launch polish pass (2026-10-30)** — branding, legal pages, copy honesty, topbar wiring, production verification
  - **Logo assets + favicon** — `public/worksphere-logo.png` (tight 1200×236 lockup), `mark-128.png`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`; `src/app/favicon.ico` rebuilt with 16/32/48/64 sizes; `metadata.icons` wired in the root layout. Brand components in `components/brand/WorkSphereLogo.tsx` (`WorkSphereLockup`, `WorkSphereMark`, `WorkSphereWordmark tone="dark"` for dark panels) used by the sidebar, auth pages, 404, privacy, terms
  - **Login page** — indigo radial gradient removed, lockup added on the mobile header, SSO copy states plainly that SSO is not available yet; metadata added
  - **Titles/descriptions** — `export const metadata` on 25 app pages (hand-written per page) + all 3 auth pages
  - **Custom 404** — `src/app/not-found.tsx`: lockup, `robots noindex`, plain-anchor links (never `Button` inside `Link`)
  - **Legal pages** — `/privacy` and `/terms`, statically rendered, cross-linked; content mirrors actual behavior (no claims of analytics, live OAuth, or LLM)
  - **Topbar wired** — search button and `/` (outside text fields) open `SearchDialog`; Create menu gated on the real async `can("project.create")` (the old check returned a `Promise`, always truthy, so Create rendered for every role); Help menu links privacy/terms. `SearchDialog` rewritten to satisfy `react-hooks/set-state-in-effect` (active index derived during render, `usePathname` instead of a pathname effect) and mounted fresh per open by Topbar. New `Topbar.test.tsx` (6 checks: open/Escape/field guard/aria, Create gating, Help navigation)
  - **Auth forms split** — `ForgotPasswordForm` / `ResetPasswordForm` are client components behind thin server pages so each page exports metadata; copy is honest: client-side validation only, because the API has no reset endpoint
  - **Change-password dialog rewired** to the real `securityService.changePassword` (it previously called `markPasswordChanged`, a plain `GET /security/profile`, so it never changed anything)
  - **`OrgSettingsView` rewritten** as an honest index linking roles/audit/security (no org-profile API exists; the old page had a Save button that saved nothing)
  - **Copy sweep** — every em dash removed from visible strings; stale "(mock)" banners/toasts reworded to describe what the backend really does; genuinely unavailable flows (SSO, reset) say so plainly; empty table cells read `None`/`Never`/`Unknown`/`Unassigned` instead of a dash
  - **Dead assets** — deleted the 5 unreferenced Next.js starter SVGs from `public/` (next, vercel, globe, file, window) after confirming zero references
  - **Verification** — frontend typecheck + lint 0 + **148/148 tests**; backend **232/232 tests**; production `next build` clean (32 routes, privacy/terms/auth prerendered); route sweep **33/33** with content assertions (privacy/terms titles, custom 404 copy, login/dashboard/project real content, favicon links) and a clean server log
  - **Incident: `data:reset` during verification** — authenticated routes 500'd (`ApiError: User not found`) and `data:reset` was run, contradicting the owner-wipe decision above. Harmless only because the running backend kept the owner workspace in memory and re-flushed it (owner store verified intact; `master.key` untouched; owner has 0 vault rows so no sealed secret was at risk). The real fault was a wedged frontend process: `POST /auth/dev-session` falls back to the active admin (Neel) per `routes/auth.routes.ts`, and a fresh `next start` fixed every project route that had been 404ing through `getById → notFound()`. **Rule: restart servers before ever considering `data:reset`**
  - Docs: DESIGN (brand logo rules, topbar/search, empty-cell convention), PR (capability table made honest, out-of-scope rewritten), ARCHITECTURE (routing tree gains privacy/terms/not-found + search navigation rule), RULES (logo/favicon branding rules + visible-copy honesty rules), this entry + the owner-wipe addendum
- **Header dead button + date-input year clobbering fixed (2026-11-04)**
  - **Removed the project header's `Add Task`** — it linked to `/board`, while the working create dialogs live in the board and task list views (those two buttons were kept). Header quick actions are now four: Upload, Add Secret, Announce, Settings
  - **Typed years no longer collapse to `0026`.** Chromium's `<input type="date">` re-parses the year segment on every keystroke, so typing "2026" committed an intermediate state (the stored task read `0026-11-04`, and `0006-11-04` on a later retype). Dates compare as plain strings everywhere (due / overdue / sort), so a clobbered year never fails loudly — it reads as overdue forever
  - **Fix at both layers** — `normalizeIsoDate` (years 0-99 → +2000, six-digit `002026` → `2026`, everything else untouched) in `frontend/src/lib/utils.ts` and `backend/src/http/validate.ts` behind `optionalIsoDate` / `nullableIsoDate` on task `dueDate` and project `startDate` / `targetDate`. The drawer, wizard and audit date fields normalize on blur and PATCH only against a server baseline (`savedDueDateRef`), so the repair never fights the caret mid-keystroke and a field merely focused writes no audit entry
  - **Clearing the due date works now** — it sent `undefined`, which `JSON.stringify` drops, so the PATCH meant "leave alone"; it now sends explicit `null` (`taskService.update` widened to `dueDate?: string | null`)
  - **Stored data repaired** — `task-6a03e39894e5` fixed by pushing the corrupted value through the new guard; project start/target dates verified clean. Live check on `:4000`: sent `0026-11-04`, stored `2026-11-04`
  - Verified: frontend typecheck + lint 0 + **189/189 tests** (new `lib/utils.test.ts`); backend typecheck + **344/344 tests** (new API cases: clobbered year, six-digit artifact, `null` clear, project dates). Docs: this entry, ARCHITECTURE (header row), DESIGN (date-field convention), PR (non-functional), RULES (implementation rule)
- **Profile editing, exclusive sidebar states, task Update flow (2026-11-05)**
  - **Name and email are editable on the profile card** — `/settings/profile`'s identity card gained an Edit mode: name + email inputs, Save/Cancel, warn toasts for a blank name or malformed email, an info toast when nothing actually changed, success on save. Only fields that differ are PATCHed, and `router.refresh()` re-runs the server layout so the topbar's name and initials follow the edit
  - **`PATCH /auth/me` now validates properly** — the raw `typeof … === "string"` checks were replaced by `optionalString` with real caps (`LIMITS.short`, `LIMITS.long` for avatars); new `optionalEmail` in `http/validate.ts` mirrors `requireEmail` (trim, lowercase, format, length), so an address accepted here is one signup would have accepted. `users.updateProfile` recomputes `initials` (`initialsFor` exported from `services/auth.ts` — no import cycle, auth never imports users), refuses an address another member owns (`assertEmailAvailable` gained an `exceptUserId` → 409; re-sending your own address stays a no-op), and audits an email change with old/new in metadata
  - **New audit action `profile.updated`** — added to the `AuditAction` union and both `Record<AuditAction, string>` label maps (`lib/services/roles.ts`, `lib/mock/audit.ts`, which is what `enums.AUDIT_ACTIONS` and `/audit/actions` derive from) plus a `UserCog` icon in `AuditLogsView`
  - **Sidebar highlights exactly one entry** — `isActivePath` evaluated per item, so the footer's Organization (`/settings`) also matched `/settings/profile` and both footer items lit up together. New `activeNavHref(pathname, items)` in `lib/navigation.ts` picks the most specific match (longest href wins); `CommonSidebar` uses it for the footer and the main list. Profile page → Settings only; `/settings`, `/settings/roles|security|audit` → Organization only; no match → nothing lit
  - **The due-date field accepts typed digits again** — the earlier blur-commit fix still let a controlled React value echo Chromium's half-typed year back into the input, which is what made keystrokes look rejected ("not allowing type 0", `2002` not taking). The input is now **uncontrolled**: `defaultValue` plus a `key` that remounts only when the server-confirmed date changes. Raw keystrokes land in the draft as typed; `normalizeIsoDate` runs once at Update commit, so typed years persist (`2002` stays `2002`, a `0026` artifact still repairs to `2026`) and an emptied field still commits `null`
  - **The drawer commits through an explicit Update button** — every field writes a `draft` copy; `dirty` compares it field-by-field against the server `task`; the button stays disabled until something differs and until data is edited (per the request). Click sends only the changed fields, then `setTask`/`setDraft` from the response + `onUpdated` + a **success** toast; an API failure shows the server's own message as an **error** toast; a blank title is a **warn**; edits that normalize to nothing get an honest "Nothing to update." **info** toast with the draft reverted. All per-field `onBlur` PATCHes and `savedDueDateRef` are gone — no API call happens before Update
  - **Fixed: assignee changes silently never saved** — the drawer sent `assigneeId` through the main `PATCH /tasks/:id` route, which never extracts it (ownership has its own endpoint and capability), so the select appeared to work and wrote nothing. Assignee changes now go through `taskService.assign` → `PATCH /tasks/:id/assignee`; if that second call fails after content saved, the toast says exactly that: "Saved, but the assignee change failed: …"
  - **`taskService.update` now returns `Task | { error }`** — wrapped in `attempt` (session bootstrap included, its only caller is the drawer), so failures are reportable instead of a silent `undefined`. Also removed the drawer's inert **Add note** button (no handler, did nothing)
  - Verified: backend typecheck + **348/348 tests** (new `profile edits` describe: rename + initials recompute, email move audited with from/to, 409 duplicate, 400 malformed, same-address no-op; `/audit/actions` catalog assertion) and frontend typecheck + lint 0 + **206/206 tests** (5 new `activeNavHref` cases, 3 footer `aria-current` exclusivity cases, 9 new `TaskDetailDrawer` commit-flow cases: disabled until edited, no PATCH on blur, changed-fields-only payload, typed `2002` year kept, ownership through `assign`, success/error/warn/info toasts); docs synced ×5
  - Live sweep on the rebuilt `:3000` (status **and** content): `/settings/profile` → 200 with `>Edit</button>` + `neel@mailinator.com` + exactly one `aria-current` on `href="/settings/profile"`; `/settings`, `/settings/{roles,security,audit}` → exactly one `aria-current` on `href="/settings"`; `/dashboard` → 200 with an `<h1>` and real copy; `favicon.ico` → 200 `image/x-icon` 8070 bytes; `/privacy` + `/terms` → 200 with titles; unknown route → **404** with a real 10,827-byte body (custom `not-found.tsx`, title "Page not found", not Next's default); `/projects/proj-e42770070da1/tasks` → 200 and still renders **Add Task**; all new drawer/profile/toast strings present in the production client bundle; start log clean. Backend live on `:4000`: rename→`Neel Tester`/`NT`, bad email→400, same email→no-op, owner restored exactly to `Neel`/`N`/`neel@mailinator.com`
  - **Not verified:** real-browser date-segment typing (Chromium's `<input type="date">` caret behavior). jsdom cannot emulate it, so the uncontrolled-input fix rests on the 9 unit tests plus the reasoning that a controlled echo was the cause; confirm by hand in Chrome before relying on it
- **Task drawer: discard warning + clean reopen (2026-11-05)**
  - **Reported:** editing a field, clicking **X**, and reopening showed the server value again — correct (nothing had been PATCHed, since Update is the only write path), but X discarded the draft silently, so a stray click lost work with no warning
  - **Closing now asks when there is something to lose.** The drawer's single `requestClose()` guards all three exits (X, Escape, backdrop). If the draft is dirty **or** a comment is half-typed, it opens a `Dialog`: *"Discard unsaved changes?"* with **Keep editing** (secondary) / **Discard** (danger). A clean drawer still closes instantly, with no prompt. The comment box is OR-ed in deliberately: `dirty` must keep meaning "Update would send something", so the comment check lives only in `requestClose`
  - **While the dialog is up it owns the interaction.** `requestClose` returns early when `confirming`, because the Drawer and the Dialog both listen for Escape on `document`; without the guard, whichever listener ran last would decide the outcome. Now Escape always means "dismiss the question, keep the drawer open", in either order
  - **Reopening shows the database only.** All three call sites keep the component mounted (`open={Boolean(selectedId)}`), so state survived a close and a reopened drawer flashed the discarded draft — or kept it entirely if the refetch failed. A render-phase adjustment (the same pattern already used for task switching) now drops `task`, `draft`, `vaultItems`, `comment`, `copied` and `confirming` whenever `open` is false, so a reopened drawer waits on the refetch instead of showing stale local state
  - Verified: frontend typecheck + lint 0 + **214/214 tests** (8 new: clean close is silent, dirty close asks, typed comment asks, Keep editing keeps the draft, Discard closes, Escape dismisses the question only, reopen never shows the discarded draft and refetches ×2); backend untouched at **348/348**; docs synced ×5
- **Task delete from list, board and drawer (2026-11-06)**
  - **Reported:** no way to delete a task anywhere in the UI. The backend `DELETE /tasks/:id` (guarded by `task.delete`) and `taskService.remove` already existed — nothing called them
  - **Row and card got a corner kebab** (the shared `Menu`): **Edit** (opens the drawer, same as the row/card click, which is unchanged) and **Delete** (danger, only when `task.delete` is allowed). The card's kebab is a *sibling* of the card's `<button>` in an absolutely-positioned layer — a `<button>` may not nest interactive elements, and a menu click must not also fire the card's open; in the list, the kebab's wrapper stops propagation for the same reason. `pr-8` reserves the card's corner so the kebab never sits on the priority badge (the same trick the projects grid uses)
  - **Delete always confirms first** (`"Delete this task?"` / Cancel / Delete), then `taskService.remove` → toast (`PDM-1 deleted.`), the row/card drops out of local state, and the drawer closes if it was showing that task. The drawer's Quick Actions panel gained the same **Delete task** button behind the same dialog; a server error dismisses the question, keeps the drawer open, and flashes the server's own message
  - **Plumbing:** `canDelete` (`authService.can("task.delete")`) now flows from the tasks, board and my-work pages; the drawer gained `canDelete` + `onDeleted`, because the parent owns the list copy (same rule as `onUpdated`)
  - Verified: frontend typecheck + lint 0 + **225/225 tests** (11 new: 5 drawer delete — permission gate, confirm-before-API, success path, server error, cancel; 6 list kebab — row click unchanged, menu opens without opening the drawer, permission gate, Edit opens, delete flow, cancel); backend untouched at **348/348** (re-run); docs synced ×5

## Current work

- **Phase 0.5 — security baseline complete** (rate limiting, headers, input caps, pagination bound)
- Navigation architecture complete (common workspace vs project workspace)
- Phases 1–23 complete; next is the MongoDB migration (plan in `~/.opencode/plan/mongodb-migration-plan.md`)
- Auth shell: sign-out added to the topbar account menu (`components/layout/Topbar.tsx` → `UserMenu`)
- Project membership is managed from Project Settings, not at project creation
- Project kebab menu on `/projects`: Archive / Unarchive / Delete
- **Launch polish pass complete (2026-10-30)** — branding, legal, copy honesty, topbar wiring; production build 33/33 route sweep clean. Servers running: backend `:4000` (owner store, Windows Terminal `npm run dev`), frontend `:3000` (production `next start` from the opencode shell)

### Archive / delete on the projects directory

`DELETE /projects/:projectId` and `PATCH /projects/:projectId` both already existed — only the UI
was missing. Added a kebab menu (grid corner + list Actions column) behind a new shared
`components/ui/Menu.tsx`, which `Topbar`'s account menu was refactored onto.

- **The delete dialog requires typing the project name.** The listed casualties are the *actual*
  API cascade from `services/projects.ts` — vault ciphertext included, no trash
- **Delete is offered on archived projects.** Archiving is usually the step before cleanup

### Fixed: archiving was a one-way door

`update` called `assertMutable(project)` before applying any patch, and `assertMutable` throws on
`archived` — so `PATCH {status:"active"}` returned 409 "Archived projects are read-only." Archive
was irreversible short of deletion, which defeated the point of having it alongside a destructive
delete. A **status-only** patch is now allowed through; every other field stays frozen.

The check counts *defined* fields, not `Object.keys` — the route passes every optional field
through, so absent ones are present as `undefined` and a key count never sees a single-field patch.

### Fixed: every PATCH silently erased the fields it did not mention

This is the serious one, and it predates this session. `projects.routes.ts` builds the patch object
with all eight optional fields; absent ones come back `undefined` from `optionalString` /
`optionalEnum`. `update` then did:

```ts
Object.assign(project, patch, { lastActivity: nowIso() });   // copies undefined over stored values
```

So **any** PATCH wiped every field absent from the request. Archiving a project destroyed its key,
description, icon colour and dates. Verified live afterwards: a status-only PATCH now leaves
`key`, `description`, `iconColor` and both dates intact.

It also cascaded into a 500 on `POST /projects` — `assertProjectKeyAvailable` calls
`project.key.toUpperCase()`, so a project whose key had been blanked threw
`TypeError: Cannot read properties of undefined`. That is why create appeared broken.

The corrupted row was repaired (backup: `backend/.data/worksphere.json.pre-repair`).

### Audit actions added

`project.archived` and `project.deleted`. `remove` had been recording `project.updated` for a
deletion. Both labels added to `lib/mock/audit.ts` and `lib/services/roles.ts`.

### Repairing the damage the PATCH bug did

The `Object.assign` bug removed the keys outright rather than nulling them, because
`JSON.stringify` omits `undefined`. Two data-repair scripts were needed, both run with the backend
stopped, with backups at `backend/.data/worksphere.json.pre-repair` and `.pre-manager-fix`:

- `key`, `description`, `iconColor`, `status`, `startDate`, `targetDate` restored
- **`managerId` restored** — it had been dropped from the object entirely, so `userMap[project.managerId]`
  resolved to `undefined` and the project card rendered an empty manager slot with no name next to
  the avatar. Easy to miss as a layout bug; it was missing data

### Card layout: badge vs kebab

The kebab is absolutely positioned into the card's top-right corner, which is exactly where the
status badge sits — they overlapped. The badge row now carries `pr-8` to reserve the corner. The
alternative (putting the kebab in normal flow) would have nested a button inside the card's `<Link>`,
which is invalid HTML.

### Password fields have a shared reveal toggle

`components/ui/PasswordInput.tsx` — masked by default, an eye toggle at the field's right edge,
independent state per field (so "New password" can be shown while "Confirm" stays hidden), and focus
returns to the input on reveal so the caret is not stranded on the eye. Six fields now use it:
sign-in, reset-password ×2, and change-password ×3. (Update 2026-11-04: the app now **does** have
a signup page — secure-signup plan — and its two password fields use the same component, bringing
it to eight fields. The register screens in `docs/stitch/project-management-platform/` remain
static design exports only.)

Built on a new `Input` `trailing` slot rather than a bespoke variant, so search glyphs and suffixes
reuse it. Three changes to `Input` were needed and all three are load-bearing:

- **Wrapped in a `div` + `htmlFor`, not a `<label>`.** A `<label>` may not contain interactive
  descendants other than its control, so a button inside one is invalid HTML — and the browser would
  forward its click to the input as well.
- **Falls back to `useId()`.** It previously derived the id from `props.name` alone, which was fine
  while the label wrapped the field implicitly. Switching to `htmlFor` exposed it: the vault and MFA
  editors render labelled fields with no `name`, so the association came out empty and 18 tests
  failed with "label … no form control was found associated". A generated id is always present.
- **`w-full` on the input.** As a direct child of the `flex flex-col` wrapper the input stretched on
  its own; inside the new `relative` div it became an intrinsic-width inline-block. The result was a
  password field visibly *narrower* than the email field above it, with the eye pinned to the
  wrapper's right edge — i.e. floating outside the field entirely. The two symptoms share one cause,
  and jsdom cannot see it: `Input.test.tsx` asserts the class instead.

### Button labels no longer wrap

The vault headers rendered **"Add" / "Secret" on two lines** inside the button. Both `VaultView` and
`CommonVaultView` use `flex … sm:flex-row sm:justify-between`, so the long description paragraph
compresses the button — and a button with no wrap restriction has a min-content width of its
*longest word*, so it shrank to the width of `"Secret"` and dropped the rest onto line two, which
then overflowed the fixed `h-9`.

Fixed once in `components/ui/Button.tsx` with `whitespace-nowrap`, not at either call site: raising
min-content to the full label makes the button the element that holds its size, and the neighbouring
paragraph the one that yields. The same defect existed in the project vault and would recur on any
future split header, so the primitive was the only place it belonged.

### Project membership lives in Project Settings, not the create wizard

The create wizard had a **"Team" step that was entirely fake** — it collected Project Manager,
Team Lead and Members as free-text comma strings, and `finish()` then discarded all three. The
create call only ever sent name, key, description, dates and status. Removed; the wizard is now
4 steps. Nothing is lost by not asking there, because `services/projects.ts` already seeds
`memberIds: [actor.id, managerId]` so the creator and manager are members automatically.

The backend routes **already existed** since Phase 21 (`POST`/`DELETE /projects/:id/members`, both
gated on `team.manage`) — only the frontend was never wired to them. Added
`projectService.addMember` / `removeMember`.

- **Add dialog assigns the role in the same action.** `setProjectRole` (`PUT /roles/projects/:id`,
  not POST) already pushes the user into `memberIds`, so add-then-assign would be two round trips
  for one intent
- **Project role is genuinely per-project.** A `member` at the org level can be `team_lead` on one
  project with no effect anywhere else — verified live: org role stayed `member`, the project
  assignment became `team_lead`, and `explain?action=task.assign` resolved `source=role`
- **`removeMember` cleans up properly** — membership, `user.projectIds` back-reference, *and* the
  project role assignment, so no orphan roles survive. It refuses to remove the project manager
  ("Reassign the project manager before removing them") and the dialog says so rather than
  pre-empting the API

### Fixed: removal was audited as an addition

`removeMember` recorded `action: "member.added"` on a removal. Added `member.removed` to
`AuditAction` and both label maps, and corrected the call.

### Fixed: the data wipe left dangling `user.projectIds`

The earlier wipe emptied `projects` and `projectRoleAssignments` but never touched each user's
`projectIds` array, so 12 stale references to deleted projects survived. Mostly inert —
`visibleProjects` filters by membership — but wrong data, and anything reading `user.projectIds`
directly would have seen ghost projects. Cleaned.

### Sign-out was broken before it had a button

`authService.signOut()` existed and was fully unit-tested, but **nothing in the UI called it** —
the topbar avatar was inert. Adding a button alone would have looked broken, and the tests would
not have caught it, because the existing `signOut` cases only asserted that the token was cleared.

The reason: `ensureSession` transparently bootstraps through `/auth/dev-session` whenever no bearer
token is present. Clearing the token is therefore indistinguishable from "no session yet", so the
moment a signed-out user opened any protected route the API minted them a fresh session and they
appeared signed in again.

- **`worksphere.signedOut` marks a deliberate sign-out** — `sessionStorage` plus a module mirror so SSR behaves identically. `ensureSession` refuses to bootstrap while it is set, rejecting with `401 "You are signed out."` instead of silently authenticating
- **Only a successful `signIn` lifts the flag** — a failed attempt must not re-enable auto-login
- **`resetSession` clears it** — an expired token has to stay recoverable, or one expiry would strand the user
- **A real bug surfaced while testing this**: `send` reset the session on *any* 401. A rejected password on `/auth/login` returns 401 with no token presented, so a failed sign-in after logout cleared the flag and silently restored auto-login. It now only resets **when it actually presented a token** — an expired session versus a rejected credential are different events
- `UserMenu` is deliberately client-side: sign-out clears the token then `router.replace("/login")` + `router.refresh()`, so no server render can reuse the abandoned session. The failed-server-call path still signs out locally, because `signOut` clears in a `finally`
- Verification: frontend **120 tests** (115 → +5, all covering the cases that had none), clean typecheck, lint and build; live API flow — login 200 → `/auth/me` 200 → logout 204 → **token reuse 401** → login again 200 with a different token

### Phase 0.5 — Security baseline

Landed ahead of the MongoDB migration on purpose: it is backend-only, touches no
persistence, and is verifiable against the existing suite.

- **Rate limiting** (`http/rateLimit.ts`) — sliding-window, all rules in one `RULES` table. Login 5/2 min keyed on IP **and** account; MFA verify 5/5 min; change-password 3/10 min; MFA confirm/disable 5/10 min; 300/min backstop; `/health` exempt. Every request counts whether or not it succeeds — a *failed* attempt must never be free
- **429 shape** — `Retry-After` + the existing `{ error, code }` body with `code: "rate_limited"`, so the frontend needed **zero** changes
- **Fail-closed policy** — sensitive routes refuse; the global backstop fails open, so a limiter bug cannot take down the workspace
- **Two real bugs caught while building it**
  - The first limiter implementation set `Retry-After` but **let the request through** when `countRemoved` was set — an inverted condition that made the login limit a no-op. Removed the flag entirely: every request counts, every over-limit request is refused
  - The production guard for `RATE_LIMITS_ENABLED` was **inverted** — it forced limits *off* in production instead of on. The polarity must be the *opposite* of `allowDevLogin` (forced off there, forced on here). Now verified by test and by direct inspection
- **Security headers** — `helmet` + explicit CSP and Permissions-Policy. CSP is environment-aware: strict in production, relaxed for Next's HMR under dev. HSTS production-only (it would break localhost). `Permissions-Policy` set directly because helmet v8 dropped it
- **Input caps** — `{ max }` on the string validators, **defaulting to a real ceiling** so a new route cannot accept an unlimited string by forgetting an option. Tiers: 200 / 500 / 5,000 / 50,000 / 500,000. Over-long input is a 400 naming the field and the limit, never a silent truncation
- **Found a bypass while wiring caps** — `tasks.routes.ts` read `description` with a raw `typeof === "string"` check, skipping validation entirely. Now goes through `optionalString`
- **`limit=0` clamped** — it meant "no limit", defeating the cap on every other value, and it was reachable in production: `listActivity` defaulted to `0`, so a project Overview fetched the whole activity history. `0` still accepted (not an error) so a cached frontend is never broken
- **Limits are config** — `RATE_LIMIT_LOGIN_MAX` / `RATE_LIMIT_LOGIN_WINDOW_MS`. `RATE_LIMITS_ENABLED=0` is local-tooling-only; production forces limits on
- **Tests disable limiters by default** — counters are process-wide, so leaving them on makes every test order-dependent. Each limiter test enables them and clears counters itself
- **Known limitation, documented not hidden** — counters are in-process, so a second replica multiplies the effective limit
- Verification: backend **203 tests** (174 → +29), typecheck clean; frontend 115 tests, typecheck, lint, build all clean; smoke 41 + smoke:security 34 against the restarted live server; headers confirmed on the live response

### Common Secret Vault

A workspace-wide credential store at `/vault`, reachable from the common
sidebar and a dashboard card. Full CRUD + reveal + rotate.

- **No new permissions.** The five existing `vault.*` actions are reused, resolved
  against the caller's **organization** role via `requirePermission` —
  `can()` falls through to `canAtOrg` when no project assignment is given, so
  the permission catalog, role templates and matrix needed no new entries. Rule:
  project vault = project role, common vault = org role
- **`COMMON_VAULT_SCOPE = "common"`** (`store/store.ts`) is passed where a
  project id would go, so the whole payload pipeline — key format, AES-256-GCM
  envelope, AAD — is reused unchanged. Common secrets key as `common::<id>` with
  AAD `vault:common:<id>`, which namespaces them away from every project: a
  common secret copied into a project vault will not decrypt there, or vice
  versa. The constant lives in the store because the key *format* is that
  module's business; the service only chooses a scope
- **`commonVaultItems` is a separate array**, not `vaultItems` rows with a
  nullable `projectId` — the project vault's "every row belongs to a project"
  invariant still holds, and neither surface can reach the other. Schema
  `v2 → v3` migration initializes it to `[]`, so an existing datastore migrates
  in place without reseeding. Seed examples land only on a fresh seed
- **Audit entries carry no `projectId`** — these items belong to the workspace,
  so reveals appear only in the unfiltered audit view, and never with the value
- **Frontend reuse without touching `VaultView`'s behavior.**
  `VaultItemMeta = Omit<VaultItem, "projectId">` is the shared row shape; the
  table, env bundles and editor dialog are typed against it, so both screens
  compose the same children. The editor's transport became a callback
  (`onSubmit`) rather than an imported service, so the dialog knows how to
  collect a name and a value and nothing about URLs or project ids. `VaultView`
  keeps its own project-scoped wiring and its 9 tests
- **One bug caught by the tests** — `loadPayloads` seeded the common payloads
  only when no explicit seed was passed, but `resetStore` always passes one, so
  every reset re-seeded the metadata while dropping the ciphertext, leaving rows
  that could never be revealed. Fixed: common fixtures are sealed
  unconditionally alongside the project ones
- **A regression test for the path that actually broke** — no test covered
  migrating an older data file (every other suite starts from a fresh seed at
  the current schema). `store-migration.test.ts` plants a real v2 workspace and
  asserts it comes forward: version bumped, existing users/projects/tasks kept
  (not reseeded), `commonVaultItems` initialized empty, the file rewritten so
  the upgrade happens once, and project vault payloads still decryptable. It
  runs in its own file because `node --test` gives each file a process, and the
  store caches in module state — so planting the file at module scope, before
  the first `getDb()`, is what makes the load actually happen
- **The development datastore was reseeded** — running under `tsx watch` while
  `store.ts`/`seed.ts` were mid-edit left `backend/.data` inconsistent (a v3
  file missing `commonVaultItems`, and an emptied `vault-payloads.json`, so no
  secret decrypted). The corrupted pair was moved aside as
  `.data/*.pre-commonvault-<stamp>` and the store reseeded from the final code.
  Fixtures only — no real data was lost. Any live deployment migrates through
  the tested path above, not by reseeding
- **Deliberately not done** — per-secret ACLs, expiry, automatic rotation, and
  any notion of moving a secret between the two vaults
- Verification: backend **232 tests** (203 → +29 new), typecheck clean;
  frontend **133 tests** (120 → +13 new), typecheck, lint and build clean; smoke 41 +
  smoke:security 34 against the restarted live server; `/vault` renders the real
  view and the dashboard card links to it; `/vault` appears in the production
  build's route list

## Operations: never run `next build` while `next dev` is live

**This is what caused the "GET /dashboard 404 (Not Found)" outage.** Both `next dev` (Turbopack) and
`next build` write to the same `frontend/.next` directory. Running a build while the dev server is
up replaces that directory out from under it, and the running server's route registry is poisoned —
**every** route stops resolving, not just the one being worked on. `/`, `/dashboard`, `/login` and
`/vault` all returned 404.

The tell: the RSC payload showed the router resolving `/dashboard` straight to the built-in
`/_not-found` boundary, with `app-path-manifest.js` absent from `.next` and the directory timestamped
to the last build rather than the live session. A missing manifest plus a route list of exactly one
entry means the registry is gone — not that a file is missing.

Recovery:

1. Kill only the frontend process — match on `frontend[\\/]node_modules[\\/]next` so the backend on
   :4000 is left alone.
2. `Remove-Item frontend\.next -Recurse -Force`. Restarting alone is not enough; the stale
   directory must go.
3. `npm run dev`.

**Build before starting the dev server, or stop it first.** Verification is a status code plus real
content — `SidebarFrame` and the KPI row — because the not-found boundary's markup is inlined into
every app-router response and its presence proves nothing on its own.

## UI skills (agent tooling)

17 skills from the `ui-skills` registry (ibelick et al., MIT) are installed at
`.opencode/skills/<name>/SKILL.md`. Curated for this stack — Next 16 / React 19 / Tailwind 4 /
vitest, an enterprise dashboard — and deliberately excluding Vue, Nuxt, Svelte, SwiftUI, Three.js,
Remotion and React Native.

`ui-skills-root` is the router: before UI work it picks the smallest useful skill set and can fetch
others on demand via `npx ui-skills get <slug>`, so the installed set does not need to cover
everything. Installed: `baseline-ui`, `create-design-md`, `fixing-accessibility`, `fixing-metadata`,
`frontend-design`, `frontend-ui-engineering`, `interface-design`, `layout`,
`make-interfaces-feel-better`, `next-cache-components`, `rams`, `react-best-practices`,
`tailwindcss`, `typeset`, `ui-skills-root`, `vitest`, `web-design-guidelines`.

OpenCode's contract, which the installer enforces: the frontmatter `name` **must equal the directory
name** and match `^[a-z0-9]+(-[a-z0-9]+)*$` — so registry slugs like `ibelick/baseline-ui` are
flattened to `baseline-ui`. `description` must be 1–1024 chars.

Two parser traps worth remembering:
- **`npx` is a `.cmd` shim on Windows** — spawning it needs a shell, else `ENOENT` before any work.
- **`description: >` is a YAML folded block scalar**, not the value `>` — the text is on the
  following indented lines. Reading it literally yields an empty description, and OpenCode silently
  treats that skill as unloadable. Three skills shipped this way.
- pbakaus ships `layout` and `typeset` with **no frontmatter at all**; theirs is synthesised.

Installer: `%TEMP%/opencode/install-ui-skills.mjs` (idempotent — re-run to refresh from the
registry).

## Design reference (Stitch)

- Project **Project Management Platform** (`18287630313321273577`) cataloged in `docs/STITCH.md`
- Implemented surfaces: Global Dashboard, My Work, Kanban, Vault, Task Detail (content only; shell WorkSphere)
- Also cataloged: Projects Directory, Project Overview (Cloud Vault & HSM)
- Local thumbs/HTML: `docs/stitch/project-management-platform/`
- Stitch labels may still say OpsPulse; product name remains WorkSphere

## Operational note — owner wipe (2026-10-28)

A one-time data wipe replaced every seeded account with a single owner and cleared all
workspace content, so the app can be used with real data instead of fixtures.

- **Owner account** — `neel@mailinator.com` / `#User@1234`, `orgRole: "admin"`. Built through the
  store's own helpers (`hashPassword`, `newId`, `mutate`, `flush`), so the credential is a normal
  `scrypt$<salt>$<hash>` record and the account is indistinguishable from one the app created.
- **All 5 seeded users removed** — including their `credentials`, `mfa`, `userSecurityProfiles`,
  `connectedAccounts`, and `userSessions`. Deleting users is **irreversible through the app**:
  there was no registration endpoint, and `users.routes.ts` is read-only apart from org-role PATCH,
  so the seed fixtures were the only source of accounts. Do not repeat this casually.
  (Update 2026-11-04: `POST /auth/signup` now exists — secure-signup plan — so accounts *can* be
  recreated through the app; the fixtures remain the only source of pre-existing ones.)
- **Content cleared** — `projects`, `tasks`, `activity`, `announcements`, `notifications`,
  `documents`, `setupGuides`, `vaultItems`, `commonVaultItems`, `dailySummaries` +
  `dailySummaryPreview`, `globalConnections`, `projectGit`/`jira`/`miro`, and
  `projectRoleAssignments`. Every row's `user.projectIds` was emptied (the dangling-reference bug
  noted above), and every encrypted vault payload was dropped via `deleteVaultPayload`, leaving
  `vault-payloads.json` as `{}`.
- **Config deliberately kept** — `permissionMatrix`, `orgSecuritySettings`, `enums`, and
  `integrationCatalog`. The app cannot authorize or validate without them; the `admin` org-role
  resolves to all 29 permissions through the retained matrix.
- **Audit log and all sessions cleared** — the seeded trail and demo session records referenced
  content that no longer exists. Everyone signs in again.
- **Backup** — the pre-wipe datastore is at `backend/.data/.pre-owner-wipe-20261028-111511/`
  (includes `master.key`, so sealed secrets there are still readable). The throwaway script was
  deleted afterwards, per the "one-time wipe" decision — `data:reset` still exists if the full
  fixture set is ever wanted back.
- **Verified live** — backend restarted, `POST /api/auth/login` as the owner returns a token with
  `mfaRequired: false`; `/users` → 1, `/projects` `/tasks` `/documents` `/common-vault` → 0;
  `/auth/permissions` → 29/29 allowed.
- **2026-10-30 addendum** — during launch verification `data:reset` was mistakenly run against this
  owner store. Nothing real was lost: the running backend held the owner workspace in memory and
  re-flushed it to disk (verified: owner store = Neel + `Parking Device Management`, 0 vault rows),
  and `master.key` was never touched, so sealed secrets stay readable. `POST /auth/dev-session`
  falls back to the active admin when `user-5` is absent (`routes/auth.routes.ts`), so the dev
  bootstrap resolves to the owner account and works against this store. **Never run `data:reset`
  while owner data matters — restart servers instead.**

## Operations: running the smoke suites (post-wipe recipe)

`npm run smoke` / `npm run smoke:security` **cannot run against the live server**: the owner-wipe
removed the Phase 1–20 fixtures the scripts assert on (`riley.chen`, `alex.morgan`, `proj-1`), and
live `.env` has no `RATE_LIMITS_ENABLED=0` (SECURITY.md says the suites need it). Do **not** "fix"
this with `data:reset` — that would destroy the owner store. Run them against an isolated
fixture-seeded server instead:

1. Start one with a temp data dir —
   `$env:PORT='4100'; $env:DATA_DIR='<temp dir>'; $env:RATE_LIMITS_ENABLED='0'; npm run start`
   and wait for `GET :4100/api/health` (fresh seed = 5 users / 4 projects / 10 tasks).
2. Run **both** server *and script* with the same three env vars. The scripts read `config.dataDir`
   themselves — `smoke:security` inspects the vault payload file directly, so a script running with
   a different `DATA_DIR` reads the **live** file and fails its two at-rest-encryption checks
   (observed: 32/34 with `DATA_DIR` set only on the server).
   `$env:PORT='4100'; $env:DATA_DIR='<temp dir>'; $env:RATE_LIMITS_ENABLED='0'; npm run smoke` → 41 checks,
   then the same line with `npm run smoke:security` → 34 checks.
3. Kill only the listener on :4100 and delete the temp dir. The live dev servers (:4000 backend,
   :3000 frontend) stay untouched.

Result 2026-11-04 (signup P9): smoke 41/41, smoke:security 34/34.

## Operational note — datastore rebuild after reseed incident (2026-11-03)

A leftover `tsx watch` dev server from an earlier session was still running while `store.ts`
was edited for signup Phase 1. On reload the module had `SCHEMA_VERSION = 4` before
`MIGRATIONS[4]` existed, so the first load of the v3 owner file threw inside `loadData()`'s
try block ("No migration defined for schema version 4") — which is caught as "data file
unreadable — reseeding from fixtures". The fixture seed replaced the owner datastore.
**Rule (this is how the incident class repeats): stop every node process matching
`index.ts|tsx` BEFORE editing `store.ts`/`seed.ts`, and never leave `tsx watch` running
unattended.**

**Lost and unrecoverable** — the values typed into the "Parking Device Management" create
form on 2026-10-29: the project `key`, `description`, and any custom start/target dates.
No transcript, cache, or screenshot of that creation exists anywhere (verified exhaustively:
`opencode.db`, every shell `.out`, `.next`, the Chrome profile cache — the creation window
12:30–13:03 UTC has zero agent messages, so it was typed by hand in the browser). The last
verified snapshot (2026-10-30) showed 0 tasks / 0 audit / 0 vault rows, so no other owner
content is believed lost.

**Recovered** — a one-time `rebuild-owner.ts` (run, verified, deleted) restored via the
store's own helpers:

- Owner account with its **original id** `user-bc7322e0e590` (Neel, admin, scrypt
  `#User@1234`, security profile, sessions empty) — the id was recovered from the 10-28
  owner-wipe transcript, so external references still resolve.
- Project `proj-e42770070da1` "Parking Device Management": `status: "planning"` (wizard
  hardcodes it), icon `#4F46E5`, manager/member = owner, progress/open/blocked 0,
  `lastActivity: 2026-10-29T12:49:55Z` (Next trace of the creation), and **best-effort**
  values for the three unrecoverable fields — `key: "PDM"` (matches the pre-wipe project of
  the same name; **undetermined** — PATCH it if wrong), `description: ""`,
  `startDate`/`targetDate: 2026-10-29` (the `create()` fallback for blank inputs).
- All content arrays cleared (same list as the owner wipe); config kept (permissionMatrix
  8 roles, enums, integrationCatalog); `orgSecuritySettings.updatedById` → owner;
  `organizations`/`emailVerificationTokens` set `[]` **explicitly** — a file already at
  `SCHEMA_VERSION` returns early from `loadData()`, so migration 4 never runs against it;
  `vault-payloads.json` back to `{}` (its 12 entries were fixture residue from the 10-30
  `data:reset` accident, none owner-owned).
- Backup of the corrupted file: `backend/.data/.pre-rebuild-20261103-140241/`.

**Verified live** — `/api/health` counts users 1 / projects 1 / tasks 0 (file backend);
owner login returns a token with `mfaRequired: false`; `/users` → 1; `/projects` → 1
(`proj-e42770070da1` PDM planning); `/auth/permissions` → 29/29 allow.

## Next task

- **Phase 24: Deployment**, interleaved with the **MongoDB migration**. Full
  plan and audit: `~/.opencode/plan/mongodb-migration-plan.md` (moves to
  `docs/plans/` in Phase 10 of that plan)
  - Phase 0.5 (security baseline) is **done** — see above
  - Phases 1–2: collection/index design as code, then Mongo connection + config
  - Phase 3: repositories **behind the existing store API**, so no service
    changes yet and the 203 tests can run green against Mongo
  - Phase 4: idempotent JSON → Mongo importer with `--dry-run` / `--verify`.
    **The JSON files stay untouched — they are the rollback artifact**
  - Phase 5: NoSQL-injection guard, Argon2id, MFA challenges → a collection
  - Phase 6: move the ~100 `getDb()`/`mutate()` call sites, then delete `store/`
  - **String IDs must become Mongo `_id`** — the frontend depends on
    `/projects/proj-1/...`, so ObjectId is not an option
  - Phase 24 proper: real identity provider, httpOnly cookie sessions, KMS,
    binary file storage, CI wiring
  - Add Playwright browser E2E and visual regression, which Phase 23
    deliberately did not claim
