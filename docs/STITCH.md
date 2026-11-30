# Stitch — Project Management Platform

Source of design screens from Google Stitch. Product branding in Stitch may still say **OpsPulse**; app branding is **WorkSphere**.

| Field | Value |
|-------|--------|
| Project title | Project Management Platform |
| Project ID | `18287630313321273577` |
| Device | Desktop |
| Theme | Light, Geist + JetBrains Mono, primary `#4f46e5` |

## UI screens

| Title | Screen ID | Local preview |
|-------|-----------|---------------|
| Global Dashboard - OpsPulse | `2cc0db1b1be84e9990762b33d883bd02` | `docs/stitch/project-management-platform/global-dashboard.png` |
| Projects Directory - OpsPulse | `c2583839264247f89588aade0e4685ea` | `docs/stitch/project-management-platform/projects-directory.png` |
| Project Overview: Cloud Vault & HSM - OpsPulse | `e1e5b3288bea472a9353c4b75aaa0658` | `docs/stitch/project-management-platform/project-overview.png` |
| My Work - OpsPulse | `953e1fe45708403ca1ae831e7c36646c` | `docs/stitch/project-management-platform/my-work.png` |
| Kanban Board: Cloud Vault & HSM - OpsPulse | `9bbd7cfc932c4968af51937b99f604ff` | `docs/stitch/project-management-platform/kanban-board.png` |
| Project Vault: Cloud Vault & HSM - OpsPulse | `31a3970558bc4fcabafc6c03f1acffc4` | `docs/stitch/project-management-platform/project-vault.png` |
| Task Detail: CVLT-89 - OpsPulse | `3089fa658adc41dc9c348612ab8f299d` | `docs/stitch/project-management-platform/task-detail.png` |
| WorkSphere Register - Desktop Split | `08552bcee5d7464f86994293a6a0476f` | `docs/stitch/project-management-platform/register-desktop.png` |
| WorkSphere Register - Mobile | `ab61daa5dfc64d678941650de02d4e6e` | `docs/stitch/project-management-platform/register-mobile.png` |

**Register screens generated** against the Apex Precision design system (`assets/fb73ab47c7d84b51b42549faa0103477`) — indigo `#4f46e5` interactive, Geist, slate neutrals, WorkSphere Azure logo (`1c5d64be0e5c4794bd9dbe0a7200fbc9`) used raw with no tile. Desktop is a 46/54 split mirroring `/login`; mobile is a single 390px column. Fields: full name, work email, password + 4-segment strength meter (8–16 character rule), confirm password, terms checkbox, `Create account` CTA, and a "Already have an account? Sign in" footer. No SSO/social divider on this page. HTML refs: `register-desktop.html`, `register-mobile.html`.

**Global Dashboard implemented** on `/dashboard` (KPI row → health table → My Work + AI EOD → activity). Shell/sidebar remains WorkSphere; OpsPulse naming not adopted. Icons mapped from Stitch Material Symbols to Lucide (see `docs/DESIGN.md`). HTML reference: `docs/stitch/project-management-platform/global-dashboard.html`.

**My Work / Kanban / Vault / Task Detail aligned** to Stitch composition on `/my-work`, project board, project vault, and shared task drawer. HTML refs: `my-work.html`, `kanban-board.html`, `project-vault.html`, `task-detail.html` under `docs/stitch/project-management-platform/`.

## Assets (non-page)

| Title | Screen / asset ID | Notes |
|-------|-------------------|--------|
| OpsPulse Platform Logo | `05f4958be55743458b096063e88a89d2` | SVG logo — superseded by WorkSphere Azure Logo, do not use |
| DESIGN.md | `10896464237433324290` | Uploaded design system markdown |
| WorkSphere Azure Logo | `1c5d64be0e5c4794bd9dbe0a7200fbc9` | SVG brand mark, azure `#29ABE2` |
| Corporate headshot (PM) | `820917931fc3460bb76e28a72f2bbde5` | Image asset |

## Fetch again via MCP

```
list_screens projectId=18287630313321273577
get_screen name=projects/{project}/screens/{screen}
```
