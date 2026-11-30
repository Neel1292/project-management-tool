# WorkSphere — Product Requirements

## Branding

- **Name:** WorkSphere
- **Tagline:** Your Projects. Your Team. One Workspace

## Target users

- Project Managers (primary)
- Team Leads
- Team members (developers, designers, QA, viewers)

## Product vision

Centralized workspace to manage projects, teams, roles, permissions, tasks, Kanban boards, documents, secure vault credentials, setup guides, integrations (GitHub, GitLab, Jira, Miro), announcements, notifications, daily work, AI EOD summaries, and audit activity.

## Core UX

**Global Workspace vs Project Workspace**

- **Global:** Dashboard, My Work, Projects, Team, Documents, Reports, Integrations, Notifications, Organization Settings
- **Project:** Overview, Board, Tasks, Vault, Documents, Setup Guide, Activity, Announcements, Integrations, Project Settings

Entering a project feels like a dedicated application area while remaining inside WorkSphere. Project context must always be clear.

## Functional areas (summary)

| Area | Capability |
|------|------------|
| Dashboard | Org KPIs, project health, My Work, activity, EOD preview |
| Projects | Search, filter, grid/list, multi-step create |
| Project workspace | Header, subnav, overview health snapshot |
| Board / Tasks | Kanban, task detail edited through an explicit Update button (disabled until a field changes; success / error / warn / info toast for every outcome), closing with unsaved edits asks before discarding and reopening always shows the saved server copy, row and card kebabs with Edit / Delete (delete confirms, then removes and toasts; row/card click still opens the drawer), permissions-aware actions |
| Vault | Masked secrets, reveal/copy flows (no client secret storage) |
| Documents | Document register with search (metadata only; file storage is Phase 24) |
| Team / Roles | Org users, permission matrix |
| Integrations | Connection registry for GitHub, GitLab, Jira, Miro (stored and permission-aware; provider handshakes are not live) |
| Notifications / Announcements | Centers with navigation to entities |
| Reports | Daily summary and EOD preview composed from real workspace data (no external LLM) |
| Auth | Login with MFA; forgot/reset password is client-side validation only (the API has no reset endpoint yet); profile name and email are editable at `/settings/profile` (validated server-side, email unique per member → 409, initials recomputed, email change audited as `profile.updated`) |
| Admin | Org settings, security settings, audit logs |

## Non-functional

- Enterprise-ready, accessible, responsive (desktop-first)
- API-ready frontend (services layer)
- Reusable, scalable, maintainable component architecture
- Security is enforced by the backend on every request (auth middleware + 29-permission matrix); frontend gates are UX only
- Dates are trustworthy end to end: the date input is uncontrolled so typed years are accepted as typed (`0` no longer eats keystrokes; `2002` and any real year take), a year mangled mid-typing (`2026` → `0026`) is repaired once at commit (task drawer: on Update; other forms: on blur) and again at the API write boundary, so it can never be stored and silently read as overdue; clearing a date actually clears it
- The sidebar never shows two destinations as active at once: exactly one entry per list resolves for the current route, so `/settings/profile` marks only Settings and the other `/settings/*` pages mark only Organization

## Out of scope (current)

- Real provider handshakes for integrations — connections persist and surface in the UI, but no OAuth exchange with GitHub/GitLab/Jira/Miro runs
- LLM-generated text — daily summary and EOD copy are composed from workspace data by template
- Binary file storage — documents register metadata; blob storage is Phase 24
- httpOnly cookie sessions — the token lives in `sessionStorage` until Phase 24
- SSO handshake, password-reset API endpoint, QR rendering for MFA enrolment (manual-entry key works)
- Production deployment and custom domain — the domain is not chosen yet
