# WorkSphere — Rules

## Branding

- Product name is **WorkSphere**
- Tagline is **Your Projects. Your Team. One Workspace**
- Do not use placeholder names (OpsPulse, Acme, etc.) in user-facing UI
- **Logo:** use the shipped assets through `components/brand/WorkSphereLogo.tsx` — `WorkSphereLockup` for brand surfaces, `WorkSphereMark` for the glyph alone, `WorkSphereWordmark tone="dark"` on dark panels. Never redraw, recolour, or place the mark inside a coloured tile; indigo remains the only action colour
- **Favicon and app icons** come from `public/icon-192.png`, `public/icon-512.png`, `public/apple-touch-icon.png` and `src/app/favicon.ico`, wired through `metadata.icons` in `layout.tsx` — keep them in sync if the asset ever changes

## Engineering: reusable, scalable, maintainable

### Reusable
- Build shared `components/ui` primitives first; compose pages from them
- Share shells (`AppShell`, `ProjectHeader`) across routes
- Use design tokens only — no one-off colors/spacing in pages
- One icon library (Lucide)

### Scalable
- Clear folders: `ui` → `layout` → feature domains → routes
- Domain types + service layer for every entity
- Client components only when interactivity requires them
- New phase screens extend patterns; do not invent parallel architectures

### Maintainable (legacy-ready)
- Consistent naming and file placement
- Small, single-responsibility components
- Explicit TypeScript for domain entities
- Prefer readable patterns over clever abstractions
- No throwaway UI that must be rewritten later
- **Backend layering:** `routes → services → domain → store`. Routes do HTTP only; services own rules and audit writes; `domain/` stays pure; `store/` is the only I/O boundary
- **One module per domain** in `routes/`, `services/` and `domain/`; shared cross-cutting behavior lives in `http/` or `domain/`, never duplicated per domain
- **Docs sync (required):** Every fix/update must also update the matching file(s) under `docs/` in the same turn — `docs/` is the source of truth
  - Progress / next task → `MEMORY.md`, `PHASES.md`
  - Structure / services / routing → `ARCHITECTURE.md`
  - Tokens / UI patterns → `DESIGN.md`
  - Product capabilities / UX → `PR.md`
  - Conventions / security / branding → `RULES.md`

## UI rules

- Professional, clean, enterprise, information-dense
- Neutral background, elevated white surfaces, deep indigo primary, slate secondary
- Subtle borders/shadows, moderate radius, compact spacing
- Avoid neon, heavy gradients, glassmorphism, giant type, decorative clutter
- **Visible copy must describe what actually happens.** No "(mock)" or "(simulated)" labels in banners/toasts — when a real route exists, state its behavior; when a flow is genuinely unavailable (SSO, password reset), say so plainly. Never fake metrics, customer counters, or progress
- **No em dashes (`—`) in visible strings** — end the clause or use the `·` separator; em dashes in UI copy read as AI-authored
- Banned in UI: purple gradients, pill-shaped buttons, emoji icons, cursor-following animations, heavy scroll animations, stock/AI-slop photography
- Empty table cells state a word (`None`, `Never`, `Unknown`, `Unassigned`), never a bare dash

## Security rules

- Never hardcode secrets or credentials
- Never store vault plaintext in localStorage
- Never expose secrets in URLs, logs, or source
- Mask vault values by default
- Frontend permissions are UX only — the API re-checks every action
- Sensitive actions (`vault.reveal`, `vault.rotate`) take the resource id in the request body, never the URL
- **Every project-scoped lookup takes the projectId** — `vault.reveal(projectId, id)`, not `reveal(id)`. The guard proves access to the project in the URL; the service proves the record belongs to it
- **Secrets at rest go through `domain/crypto.ts` only.** No module outside `domain/` and `store/` may call cipher APIs
- **The key-encryption key never touches disk in production.** `VAULT_MASTER_KEY` is required when `NODE_ENV=production`; a missing key must fail startup rather than regenerate
- **AAD must bind a ciphertext to its record** so it cannot be moved to another id or project
- Session tokens live in `sessionStorage` only until Phase 24 moves them to an httpOnly cookie
- `mfaPolicy` and `ssoStatus` are enforced in `services/auth.ts`, not hinted at in the UI. A policy that the UI honours but the API ignores is not a policy
- **A sign-in email change is identity, not profile text.** It goes through `optionalEmail` (the same normalize/format path as signup), is checked for uniqueness against every other member (`assertEmailAvailable` with an `exceptUserId` → 409), and is audited as `profile.updated` with the old and new address in metadata. Never accept it through a raw `typeof … === "string"` check
- Org security policies live at `/settings/security`; user sessions/MFA at `/settings/profile`

## Implementation rules

- Do not claim live GitHub/Jira/AI/upload behavior with mocks
- `lib/mock/` is the backend's **seed fixture source only**; never import it into a component
- Backend responses that represent simulated providers must keep `isMock: true`
- Do not add features outside the current phase
- Read docs before significant changes
- Date inputs (`type="date"`) are **uncontrolled**: `defaultValue` plus a remount `key` when the server value changes, never a controlled `value` — a controlled echo of Chromium's half-typed year is what made keystrokes look rejected. Keep the raw value in local state, run `normalizeIsoDate` (0-99 → +2000) once at the commit point (task drawer: on Update; other forms: on blur and only when it differs from the server's), `http/validate.ts` repeats the repair at the write boundary (`optionalIsoDate` / `nullableIsoDate`), and clearing sends `null`. Never persist a date per keystroke
- **An editor with an explicit action button writes nothing before it.** The task drawer edits a local draft, enables Update only when the draft differs from the server copy, PATCHes only the changed fields, and reports every outcome as a toast (`success` / `error` with the server's message / `warn` for invalid input / `info` when there is nothing to send). Do not reintroduce per-field auto-save next to an action button — the two models contradict each other
- **Unsaved edits are never discarded silently, and never shown again.** The drawer guards its single exit (X, Escape, backdrop) with one `requestClose()`: dirty draft or typed comment → a confirm dialog with an explicit choice; clean → close with no prompt. Local copies (`task`, `draft`, `comment`) are cleared whenever the drawer is closed, because call sites keep it mounted — a reopened drawer must wait on the refetch and show only server data
- **Destructive actions are never one click, and never hijack the row they sit in.** A delete goes: kebab → menu item → confirm dialog → API call, gated on the matching permission (`task.delete`); the row/card's own click keeps doing what it always did (open the detail), so the kebab's layer stops propagation rather than changing that behaviour. A failed delete dismisses the question and reports the server's message — it never pretends the item is gone
- **Resolve one active nav entry per list** with `activeNavHref(pathname, items)` (most specific match wins); evaluating `isActivePath` per item lights a parent and a child together whenever routes nest (`/settings` vs `/settings/profile`)

## Accessibility

- Keyboard navigation, focus states, labels, semantic HTML, contrast
- Do not rely on color alone for state
