# WorkSphere — Design System

## Brand

- **Name:** WorkSphere
- **Tagline:** Your Projects. Your Team. One Workspace
- Primary accent: deep indigo / blue-violet (`#4F46E5` family)
- **Logo assets:** `public/worksphere-logo.png` (full lockup: mark + wordmark + tagline), `public/mark-128.png` (W glyph alone), and the app icons `icon-192.png` / `icon-512.png` / `apple-touch-icon.png` / `favicon.ico`. React wrappers live in `components/brand/WorkSphereLogo.tsx`: `WorkSphereLockup`, `WorkSphereMark`, `WorkSphereWordmark`.

## Colors (tokens)

| Token | Value | Use |
|-------|-------|-----|
| `--color-canvas` | `#F8FAFC` | App background |
| `--color-surface` | `#FFFFFF` | Elevated panels |
| `--color-surface-subtle` | `#F1F5F9` | Table headers, toolbars |
| `--color-border` | `#E2E8F0` | Default borders |
| `--color-border-strong` | `#CBD5E1` | Active partitions |
| `--color-text` | `#0F172A` | Primary text |
| `--color-text-secondary` | `#334155` | Body |
| `--color-text-muted` | `#64748B` | Labels / meta |
| `--color-primary` | `#4F46E5` | Actions, active nav |
| `--color-primary-hover` | `#4338CA` | Hover |
| `--color-success` | `#059669` | Healthy / success toast text |
| `--color-success-bg` | `#ECFDF5` | Success toast background |
| `--color-warning` | `#D97706` | Degraded / warn toast text |
| `--color-warning-bg` | `#FFFBEB` | Warn toast background |
| `--color-danger` | `#DC2626` | Blocked / error toast text |
| `--color-danger-bg` | `#FEF2F2` | Error toast background |
| `--color-info` | `#0369A1` | Info toast text |
| `--color-info-bg` | `#F0F9FF` | Info toast background |
| `--color-vault` | `#6D28D9` | Vault / security |

## Typography

- Font: **Geist** (sans), JetBrains Mono for code/vault masks
- Page title: 28–32px / 600
- Section: 20–24px / 600
- Card title: 15–18px / 600
- Body: 14–15px / 400
- Secondary: 12–13px
- Nav: 13–14px

## Spacing & shape

- 4px base rhythm
- Control height: 32–36px
- Table row: ~40px
- Radius: 4px badges, 6px controls, 8–10px panels, 12px modals
- Shadows: subtle only (1–2 levels)

## Layout

- Sidebar: 240px (collapsed ~64px)
- Topbar: breadcrumb, search (opens the workspace search dialog — `/` outside text fields; the dialog mounts fresh per open), quick create (shown only after `project.create` resolves true), notifications, help (privacy / terms), profile
- Project header + horizontal subnav when in project context

## Patterns

- Empty states: title, description, primary action
- Empty table cells state a value in words, never an em dash: `None`, `Never`, `Unknown`, `Unassigned`, `Not set`. A dash reads as "data missing"; a word answers the question the column asks.
- Skeletons for dashboard, tables, kanban (not full-page spinners)
- Confirm dialogs for destructive / reveal actions
- Toasts: all app toasts use the shared top-center `components/ui/Toast` via `useToast()` — pass `message` + `type` (`success` | `error` | `info` | `warn`); optional `duration` (ms). Defaults: **1.5s** for success/info/warn, **3s** for error. Use `flash(message, type)` or `showToast({ message, type })` and render `{toast}`.
- Password fields: use `components/ui/PasswordInput`, never a bare `Input type="password"`. It renders the shared eye toggle (masked by default, independent state per field, focus returns to the input on reveal). `Input` takes an optional `trailing` slot pinned to the field's right edge, which reserves `pr-10` automatically — reuse it for search glyphs and suffixes rather than hand-positioning an icon.
- **`Button` sets `whitespace-nowrap`, and buttons should never carry it themselves.** Inside a flex row a button without it has a min-content width of its *longest word*, so a squeezed header compresses a two-word label ("Add Secret") to the width of "Secret" and drops the rest onto a second line — overflowing the fixed `h-9`. Fixed once in the primitive rather than per call site. If a button still needs to yield, give the *neighbouring* element `min-w-0`.
- `Input` wraps its field in a `div` + `htmlFor`, not in a `<label>`: a label may not contain interactive descendants other than its control, so a reveal button inside one is invalid HTML. It falls back to `useId()` when neither `id` nor `name` is passed, so the association never detaches.
- Date fields (`type="date"`): **uncontrolled** — `defaultValue` plus a remount `key` when the server-confirmed value changes, never a controlled `value`. Chromium re-parses the year segment on every keystroke, and echoing its half-typed answer back through React is what made typing look rejected ("can't type 0", `2002` not taking). Raw keystrokes land in local state as typed; `normalizeIsoDate` runs once at the commit point — the task drawer commits on **Update**, while `CreateProjectWizard` and `AuditLogsView` commit on blur and only when the repaired value differs from what the server holds (a field merely focused records no audit entry). `http/validate.ts` repeats the repair at the API's write boundary (`optionalIsoDate` / `nullableIsoDate`), and clearing a date sends `null`, never `undefined` (which `JSON.stringify` would drop).
- **Task drawer commits through one explicit Update button.** Fields edit a local `draft` that is compared field-by-field against the server copy; the button is disabled until something differs. One click sends only the changed fields and reports the outcome as a toast: `success` on save, `error` with the server's own message, `warn` for an invalid edit (blank title), `info` when the edits normalize to nothing ("Nothing to update."). Nothing PATCHes on blur or per keystroke. Closing follows the same rule: X, Escape and backdrop all route through one `requestClose()`, which closes a clean drawer instantly but shows a confirm dialog ("Discard unsaved changes?" / Keep editing / Discard) when the draft or a typed comment would be lost. Reopening never shows discarded work: local copies are dropped while the drawer is closed, so it waits on the refetch and renders only what the database holds.
- **Destructive task actions sit behind a kebab and a confirm.** Task rows and board cards carry a corner three-dots menu (shared `Menu`, `Edit` / `Delete` in danger tone) while the row/card itself keeps opening the drawer — the kebab lives in a layer outside the card button so its clicks never trigger the open behind it. Delete always asks ("Delete this task?" / Cancel / Delete) before `taskService.remove`, then drops the row, toasts (`PDM-1 deleted.`) and closes the drawer; the drawer's Quick Actions offer the same delete behind the same dialog. Without `task.delete`, the menu shows Edit only.
- **Exactly one active nav entry.** Each sidebar list resolves its highlight through `activeNavHref` (most specific match wins), so nested routes never light a parent and a child at the same time: `/settings/profile` marks only Settings, other `/settings/*` routes mark only Organization.
- **The profile identity card is editable in place.** Read view shows avatar, name, email and badges with an `Edit` button; editing swaps in name/email fields with Cancel / Save. Validation happens before any request (blank name, malformed email → `warn`), only fields that actually changed are sent, and a successful save refreshes the server-rendered layout so the topbar follows.

## Dashboard composition (`/dashboard`)

Aligned to Stitch Global Dashboard (WorkSphere branding). Top → bottom:

1. Greeting + stub toolbar (Last 7 Days / Export / Configure) + New project
2. Five KPI cards (Active Projects, My Open Tasks, Tasks Due Today, Team Utilization, Blocked Tasks)
3. Project Health Monitor table (derived health: On Track / Needs Attention / At Risk)
4. My Work Today + Daily Summary & AI EOD (side-by-side on `xl+`)
   - Section header icons (list / sparkles)
   - EOD briefing is **point-wise**: `1. Project name` then `→ KEY · task title` (not free-form prose)
5. Full-width Activity feed

Widgets live under `frontend/src/components/dashboard/`.

### Dashboard icons (Stitch Material Symbol → Lucide)

| Placement | Stitch | Lucide |
|-----------|--------|--------|
| KPI Active Projects | `folder_managed` | `FolderCog` |
| KPI My Open Tasks | `checklist` | `ListChecks` |
| KPI Tasks Due Today | `alarm` | `AlarmClock` |
| KPI Team Utilization | `groups` | `Users` |
| KPI Blocked Tasks | `gpp_maybe` | `ShieldAlert` |
| Project Health title | `monitoring` | `Activity` |
| My Work Today title | `task_alt` | `CircleCheckBig` |
| Daily Summary title | `psychology` | `Brain` |
| Milestones | `verified` | `BadgeCheck` |
| Share to Slack | `send` | `Send` |
| Activity title | `history` | `History` |
| Activity rows | `call_merge` / `key` / `upload_file` / `push_pin` | `GitMerge` / `KeyRound` / `FileUp` / `Pin` |
| Toolbar | `calendar_today` / `file_download` / `tune` / `add` | `Calendar` / `Download` / `SlidersHorizontal` / `Plus` |

Stroke width ~1.75 to approximate Material outlined weight.

Shared KPI shell: `frontend/src/components/ui/KpiCard.tsx` (used by Dashboard + My Work).

## My Work composition (`/my-work`)

Aligned to Stitch My Work. Top → bottom / main + rail:

1. Title + subtitle + Refresh
2. Four KPI cards (Assigned, In Progress, Due Soon, Completed)
3. Main: tabbed tasks table (Active / Reviews / Blocked / Completed) with Git/Branch column
4. Right rail: Sprint Goal Progress, Awaiting Your Review, Daily EOD Scratchpad

Pieces under `frontend/src/components/my-work/`.

### My Work icons

| Placement | Stitch | Lucide |
|-----------|--------|--------|
| KPI Assigned | `assignment_ind` | `UserRoundCheck` |
| KPI In Progress | (branch) | `GitBranch` |
| KPI Due Soon | `schedule` | `CalendarClock` |
| KPI Completed | `check_circle` | `CircleCheck` |
| Sprint goal | — | `Target` |
| Review rail | `rate_review` | `GitPullRequest` / `Eye` |
| EOD scratchpad | — | `NotebookPen` |

## Kanban composition (project board)

1. Sprint strip (done/total + blockers) + project title/health
2. Optional Jira strip (unchanged)
3. Filters + columns (DnD preserved)
4. Cards: blocked banner, labels, branch/PR chips, comments/attachments
5. Sync footer (mock)

Pieces: `KanbanSprintHeader`, enhanced `TaskCard`.

### Kanban icons

| Placement | Stitch | Lucide |
|-----------|--------|--------|
| Blocked banner | `gpp_maybe` | `ShieldAlert` |
| Branch / PR | `fork_right` / merge | `GitBranch` / `GitPullRequest` |
| Comments / attach | `chat_bubble` / `attach_file` | `MessageSquare` / `Paperclip` |
| Done column | `done_all` | `CheckCircle2` |

## Vault composition (project vault)

1. Header + Add Secret
2. Security status banner + session lock countdown
3. Secrets **table** (identifier, category, env, masked payload, owner, last accessed, rotate)
4. Secure Environment Configurations (.env) cards by environment
5. Cryptographic audit guarantee note

Pieces under `frontend/src/components/vault/`.

### Vault icons

| Placement | Stitch | Lucide |
|-----------|--------|--------|
| Header | `key` / lock | `KeyRound` |
| Security | `verified_user` | `ShieldCheck` |
| Session lock | `timer` | `Timer` |
| Reveal / copy | `visibility` / `content_copy` | `Eye` / `Copy` |
| Env bundles | `description` / `fingerprint` | `FileText` / `Fingerprint` |

## Task Detail composition (drawer)

Wider drawer (`max-w-3xl`), two columns on large screens:

1. Main: key/copy meta, title, status/priority/assignee/due, description, Update bar (hint + button, disabled until edited), Definition of Done, Dev/CI pipeline, comments
2. Side: Task Attributes, Linked Vault Credentials, Attachments, Quick Actions

Pieces under `frontend/src/components/tasks/`.

### Task Detail icons

| Placement | Stitch | Lucide |
|-----------|--------|--------|
| Copy / history | `content_copy` / `history` | `Copy` / `History` |
| Due | `schedule` | `Calendar` |
| DoD | checklist | `CheckSquare` |
| Dev pipeline | `account_tree` | `Workflow` / `GitBranch` / `GitPullRequest` |
| Vault links | `lock` / `key` | `Lock` / `KeyRound` |
| Quick actions | `bolt` | `Zap` |

## Auth composition (`/login`, `/register`)

Auth screens use the split layout. Desktop (`lg+`) is a two-column grid, `46% / 54%`:

1. **Left panel** — solid `#0F172A`, 56px padding, `justify-between`. Contains only the logo lockup, one headline (Geist 34px/600, white, `-0.02em`, max 22ch), one supporting paragraph (14px, `white/70`), and the footer caption `Enterprise-ready · Permission-aware · Integration-ready` (12px, `white/50`). No badges, status pills, illustrations, or screenshots.
2. **Right column** — `#F8FAFC`, form centred, max-width 400px, padding 48px. Logo lockup sits above the heading, then form.

Below `lg` the dark panel is hidden entirely and the logo lockup moves above the form as a single centred column.

**Logo** — the WorkSphere ribbon logo is used from the shipped PNG assets: never redrawn, never recoloured, never placed inside a coloured tile or button. `WorkSphereLockup` carries full brand surfaces (sidebar, auth pages, 404, privacy, terms), `WorkSphereMark` is the glyph alone where only a square fits, and `WorkSphereWordmark tone="dark"` renders white text for dark panels such as the login's left half. The logo's azure sits alongside indigo; indigo remains the only action colour. It is the only non-slate, non-indigo colour permitted on auth screens.

**Register form** — full name, work email, password + 4-segment strength meter, confirm password, terms checkbox, `Create account` CTA, then a "Already have an account? Sign in" footer. Register deliberately omits the SSO divider and social buttons that `/login` carries.

**Password rule** — 8–16 characters, surfaced in the meter hint (`Use 8–16 characters. Include a number or symbol.`). The meter renders its empty state only; it is not colour-coded.

Controls: 36px tall inputs on desktop, 48px on mobile; 6px radius; 1px `#CBD5E1` border; 16px desktop / 20px mobile field gaps; 40px desktop / 48px mobile primary button. Labels are 13px/500 `#334155`.

### Auth icon language

| Placement | Lucide |
|-----------|--------|
| Password visibility | `Eye` / `EyeOff` |
| Password strength state | `Check` / `AlertTriangle` (never colour alone) |

Stitch refs: `docs/stitch/project-management-platform/register-{desktop,mobile}.{html,png}`.

## Stitch

Stitch designs may inform density and token values. WorkSphere branding and original composition take precedence — do not pixel-dump unrelated screens.
