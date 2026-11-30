# WorkSphere — Secure Signup & Onboarding: Phase 0 Audit + Plan

Status: **Audit complete. Plan drafted. No application code changed.**
Target on implementation: `docs/plans/secure-signup-onboarding-plan.md` (authored here in plan mode; moves into the repo when Phase 1 begins).

Product: WorkSphere — One Workspace.

---

## 0. How to read this plan

The brief describes a signup system for a MongoDB-backed app that already has an
Organization model, email verification, and single-device login. **This repository
has none of those.** The audit below documents the real state, then the plan
rebuilds the brief's *intent* on top of what actually exists, in the order the
operator chose: **MongoDB migration first, then signup on top of it.**

Two decisions from the operator shape everything:

1. **Do the MongoDB migration first.** Signup is designed for MongoDB and is
   blocked until that prerequisite lands. The migration has its own complete,
   audited plan (`~/.opencode/plan/mongodb-migration-plan.md`); this plan
   *references* it rather than restating it.
2. **Individual vs Organization = a role decision, not full multi-tenancy.**
   Individual signup uses the existing flow (member role). Organization signup
   records an organization and grants the creator a **senior role only**. We do
   **not** build per-org data isolation in this pass.

---

## 1. Phase 0 — Current implementation findings

> **Snapshot note (P10):** this section records the codebase as Phase 0 found it. Parts of it
> were overtaken by the work this plan shipped — there is now a `POST /auth/signup` (§5.5), an
> `organizations` collection (§5.1), email verification (§7), and MongoDB behind the store (the
> Prerequisite). Read the execution table (§13) for what actually exists today.

### 1.1 The brief's assumptions vs. the actual codebase

| Brief assumes | Reality (verified) | Consequence |
|---|---|---|
| MongoDB models + repositories | **No MongoDB.** JSON-file datastore (`worksphere.json`), zero driver code. Services call `getDb()`/`mutate()` directly. | Persistence target is decided by §0: migration first. |
| An existing signup/register to extend | **None.** No `/auth/register` or `/auth/signup`. `users.routes.ts` is 2 GETs + 1 PATCH. Users exist only via seed fixtures. | Signup is built from scratch. |
| An Organization / membership model | **None.** No `Organization`, no `orgId`, no tenant field. One flat document; singleton `orgSecuritySettings` + `permissionMatrix`. | A lightweight `organizations` collection is added (§5). |
| Email verification capability | **None.** Deps are exactly `express` + `helmet`. No nodemailer/SMTP. `/forgot-password` is a frontend stub that never calls the API. | Verification is modeled as a pending state with an unconfigured mailer (§7). |
| "Existing single-device login" + trusted-device approval | **Does not exist** — not even a plan or TODO. What exists is `maxSessionsPerUser` (default 5) enforced as a *concurrent-session cap with LRU eviction*. | Signup reuses the existing session model; no device subsystem is invented (§8). |
| Theme `#2563EB` blue, Inter font | App uses **`#4F46E5` indigo + Geist**. Tokens live in `globals.css` (`--color-primary: #4f46e5`). | Signup matches the live app, not the brief's stale palette (§6). |
| Login return-URL redirect | **Not supported.** No `returnTo`; login hardcodes `router.push("/dashboard")`. | Safe return URLs are added only if needed (§6.5). |

### 1.2 Existing authentication architecture (what signup must integrate with)

- **Transport:** opaque bearer token in `Authorization: Bearer <token>`. **No
  cookies** — which is why CSRF does not apply and CORS sets no credentials.
- **Issuance:** `issueSession()` returns `randomBytes(32).toString("hex")`; only
  `sha256(token)` is persisted as `AuthSession.tokenHash`. Raw token returned once.
- **Expiry:** `orgSecuritySettings.sessionTimeoutMinutes` (default 480), absolute,
  no idle refresh.
- **Concurrency:** `maxSessionsPerUser` (default 5) with least-recently-seen eviction.
- **MFA:** TOTP + recovery codes, real and enforced at login when `mfaPolicy` requires it.
- **Password hashing:** **scrypt** (`N=16384, r=8, p=1, keyLength=64`), stored
  `scrypt$salt$hash`. Argon2id is a *planned* Mongo Phase 5 item, not present.
- **Validation:** `http/validate.ts` — `requireString`/`optionalString` with default
  `LIMITS.text` (50k) ceiling, `requireEnum` whitelists, `{ max }` caps.
- **Rate limiting:** in-memory sliding window (Phase 0.5). Login 5/2min, MFA 5/5min,
  backstop 300/min. 429 → `{ error, code:"rate_limited" }` + `Retry-After`.
- **Errors:** `{ error, code, details? }`; terminal handler never leaks internals.
- **Authorization:** declarative middleware (`requireAuth`, `requirePermission`,
  `requireProjectAccess`). Org-scoped actions (`team.manage`, `role.manage`,
  `security.manage`, `audit.view`) can never be granted by a project role.

### 1.3 Roles available (the constraint on "senior position")

`ORG_ROLES = admin | project_manager | team_lead | member | viewer`.
`orgRoleToRoleId` maps `member → developer` for project work. `admin` is the top of
the inheritance chain (full 29 permissions). **"Senior position" = `admin` or
`project_manager`** — the two org roles that carry organization-level authority.

### 1.4 Environment status (verified this session)

- MongoDB **8.2 installed** (`C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe`, `mongosh` present).
- **Not running** — port 27017 closed. Must be started (or containerized) before migration Phases 2–4.
- `mongodb` driver **not installed** in the backend yet.
- Live datastore currently holds the **single owner account** (`neel@mailinator.com`,
  admin) created by the recent owner-wipe. This is what the migration imports.

### 1.5 Security gaps relevant to signup (from the migration audit)

Already good: bearer auth (no CSRF surface), CORS allowlist, uniform login errors
(no enumeration), tokens hashed, secrets AES-256-GCM, scrypt, string caps, declarative authz.

Open and relevant here: no rate limit on a register route (none exists), NoSQL-injection
guard lands with Mongo (migration Phase 5), password hashing stays scrypt for now.

---

## 2. Prerequisite — MongoDB migration (must complete first)

Signup is designed for MongoDB and is **blocked** on the migration. The full plan is
`~/.opencode/plan/mongodb-migration-plan.md`. Summary of what must be true before
signup Phase 1 starts:

- Migration **Phase 0.5 (security baseline) — DONE.**
- Migration **Phases 1–4** land collections, connection, repositories behind the
  existing store API, and the JSON→Mongo importer/verifier.
- Migration **Phase 5** adds the NoSQL-injection guard (signup writes must go through it).
- Migration **Phase 6** moves services off `getDb()`/`mutate()`.

**Environment prep (operator/implementation):** start `mongod` (local service or
container), install the `mongodb` driver, set `MONGODB_URI`. The plan's §12 open
questions (retention, Argon2id, rollback window) still apply.

**Data continuity:** the migration imports the current single-owner workspace. The
`neel@mailinator.com` admin account must survive cutover — signup adds users on top of it.

---

## 3. Proposed signup user journey

```
/login  ──"Don't have an account? Sign up"──▶  /signup
/signup
  1. Choose account type:  ( ) Individual   ( ) Organization
     — two cards, each with a one-line explanation of the difference
  2. Fill account fields (both types):
       Full name · Email · Password · Confirm password
       [ ] I agree to the Terms of Service and Privacy Policy
  3. If Organization selected, additionally show:
       Organization name · Your role in the organization  ← senior roles only
  4. Submit  →  POST /api/auth/signup
  5. Server creates the account (pending email verification) and returns
     { status: "verification_pending" }   — NO session token issued
  6. Frontend routes to /signup/verify  →  "Check your email to activate your account"
     (in dev the activation link is printed to the backend console — no SMTP yet)
  7. User opens the activation link → /verify-email?token=…
     → POST /api/auth/verify-email  →  account activated (emailVerifiedAt set)
  8. → /login  →  normal login (MFA if policy requires)  →  dashboard
```

**Key rule:** signup completion is **separate from session issuance**. No protected
route is reachable until the account is activated *and* a normal login succeeds.
Signup never bypasses authentication and never creates a device session.

---

## 4. Individual vs Organization behavior

| | Individual | Organization |
|---|---|---|
| Purpose | A person managing their own work/projects | A company or team creating a workspace |
| Fields | name, email, password, confirm, ToS | + organization name, + role (senior only) |
| Organization record | **None created** | `organizations` doc created (name, unique slug) |
| Creator's org role | `member` (existing default flow) | **`admin` or `project_manager` only** |
| Data isolation | n/a | **Not in this pass** — orgs are a real record + role grant; projects are not yet org-scoped. Documented limitation (§10). |
| Self-privilege escalation | Impossible — server sets `member` from `accountType`, never from the payload | Impossible — role restricted server-side to the senior allowlist |

- The account type is **explicitly selected**; never inferred from email domain.
- Public signup can **never** assign `super_admin`/system roles — the server derives
  the role from `accountType` and, for Organization, from a **server-side senior
  allowlist** (`admin`, `project_manager`). A payload claiming any other role is rejected.
- The brief's rule is honored: an Individual account does **not** create an organization.

---

## 5. Required schema and API changes

All schema below is **MongoDB** (post-migration). Field names mirror the existing
`@frontend/lib/types` so no service contract changes.

### 5.1 New collection — `organizations`

```
_id        string   "org-<12 hex>"            (newId("org"))
name       string   ≤ 200
slug       string   ≤ 200, unique index      (derived from name, de-duplicated)
createdBy  string   userId of the owner
createdAt  ISODate
```

Minimal on purpose. No membership sub-collection yet: the link is `User.organizationId`
plus the creator's org role. A fuller membership model belongs with real multi-tenancy
(a later phase), not here.

### 5.2 `users` document changes

```
organizationId?  string   present only for Organization accounts
emailVerifiedAt? ISODate  ABSENT = pending / unverified  (the "pending" state)
```

- `status` keeps its existing values (`active|invited|disabled`) — **email verification
  is tracked separately** by `emailVerifiedAt`, so the account-lifecycle enum is untouched.
- Everything else (`name`, `email`, `initials`, `orgRole`, `department`, `lastActive`,
  `projectIds`) is unchanged.

### 5.3 New collection — `email_verification_tokens`

```
tokenHash  string   unique index   (sha256(token) — never the raw token)
userId     string
expiresAt  ISODate  TTL index (expire after 0s past expiry → auto-clean)
usedAt?    ISODate  set on success; single-use
createdAt  ISODate
```

Only the **hash** is stored (same discipline as session tokens). TTL mirrors the
`auth_sessions.expiresAt` pattern from the migration plan.

### 5.4 Indexes added

| Collection | Index | Serves |
|---|---|---|
| `users` | `{email:1}` **unique** | login + race-safe duplicate rejection (already in migration plan §4.2) |
| `organizations` | `{slug:1}` **unique** | unique org slug |
| `email_verification_tokens` | `{tokenHash:1}` **unique** | token lookup + replay rejection |
| `email_verification_tokens` | `{expiresAt:1}` TTL 0 | auto-expire/cleanup |

### 5.5 API endpoints

**`POST /api/auth/signup`** — rate limited **3 / 5 min keyed on IP** (mass account creation).

Request (account-type-specific; unexpected fields rejected):
```jsonc
{
  "accountType": "individual" | "organization",   // required, enum
  "name":  "…",                                    // required, ≤200
  "email": "…",                                    // required, normalized + valid
  "password": "…",                                 // required, policy-checked
  "confirmPassword": "…",                          // required (frontend mirror; server re-checks equality)
  "acceptTerms": true,                             // required, must be true
  // organization only:
  "organizationName": "…",                         // required if organization, ≤200
  "role": "admin" | "project_manager"              // required if organization; senior allowlist only
}
```

Response — **never** a token, never a hash:
```jsonc
{ "status": "verification_pending" }
```
Failure: existing `{ error, code }` envelope (`bad_request`, `conflict`, `rate_limited`).

**`POST /api/auth/verify-email`** — rate limited (verify + resend). Body `{ token }`.
Looks up `sha256(token)`; rejects if unknown, expired, or `usedAt` set. On success sets
`users.emailVerifiedAt`, marks `usedAt`, returns success so the UI routes to `/login`.

**`POST /api/auth/resend-verification`** — rate limited (e.g. 3 / 15 min, IP + email).
Regenerates a token, invalidates prior unused ones. Response is **identical whether or
not the email exists** (no enumeration).

### 5.6 Atomic creation (Organization signup)

**Chosen path (implemented in Phase 3–4, recorded here per the plan's rule):**
signup runs on the current store API (the recorded deviation in §13), so there is
**no per-signup `withTransaction` and no compensating workflow**. Atomicity comes
from two properties that already exist:

1. **One synchronous `mutate()`.** User, credential and organization (including
   slug reservation) are pushed together or not at all. `mutate` runs the whole
   callback against the single in-memory document with no `await` inside, so no
   request can interleave between the duplicate/slug checks and the writes — and
   a throw before the first push leaves the store untouched. The duplicate
   pre-check is repeated *inside* this mutation, which is what makes it
   authoritative rather than a fast path.
2. **The durable write is itself transactional.** The store's coalesced write is
   a full-replace (`deleteMany` + `insertMany` over every collection) inside one
   Mongo transaction (`persist.ts`); file mode uses an atomic file write. What
   landed in memory lands in the backend atomically.

**Cross-process caveat (documented, not hidden):** the store is single-writer by
design — one process owns the in-memory document. The unique indexes
(`users.email`, `organizations.slug`) remain the database-level authority for any
writer outside that model; migration Phase 6/7 (repositories, per-collection
writes) is where multi-writer signup would be re-evaluated. A compensating
workflow is deliberately *not* built: with a single write there is nothing to
compensate.

Duplicate protection is therefore **two-layered**: the check inside `mutate`
answers the request (Node's single thread makes it race-free within the
process), and the unique `users.email` index is the durable backstop — if a
writer outside the single-writer model ever violated it, the coalesced write
fails loudly rather than persisting two accounts.

---

## 6. Validation and security controls

Server-side (authoritative). Frontend validation improves UX but is **not** a boundary.

- **Required-field validation** via `requireString` / `requireEnum`.
- **Email:** normalized (trim + lowercase), format-checked, length-capped (`LIMITS.short`).
- **Password:** `checkPasswordPolicy()` against `orgSecuritySettings` (min length,
  uppercase/number/symbol). Hashed with scrypt. **Never logged, never returned.**
- **Confirm password:** server re-checks equality; frontend shows match state.
- **Organization name / slug:** length cap; slug derived server-side, lowercased,
  non-alphanumerics collapsed, de-duplicated against the unique index. **Never trusted from the client.**
- **Role:** for Organization, intersect with the **server-side senior allowlist**;
  anything else → 400. For Individual, force `member`. **Never read a privilege from the payload.**
- **Unexpected fields rejected** — the body is read by explicit key (existing
  `validate.ts` discipline), so an injected `orgRole`/`isSuperAdmin` is simply never read.
- **NoSQL injection:** every value reaches the driver as a scalar through `validate.ts`;
  the migration's `safeFilter()` + sort allowlist is the second layer. Object-valued
  fields (`$ne`, `$where`, dotted keys) are rejected by the type-checked validators.
- **Rate limiting:** signup 3/5min (IP); verify + resend limited; login already 5/2min.
- **Enumeration resistance:** duplicate email → `409` with a generic message; resend
  → identical response regardless of existence. (Note: a `409` on signup does reveal
  existence — accepted and documented, because a usable signup must tell the user their
  email is taken; the alternative harms UX more than it helps security here.)
- **CSRF:** not applicable — bearer token, no cookie, CORS allowlist without credentials.
- **CORS:** existing allowlist unchanged; signup is a normal `/api` route under the backstop.
- **Safe errors:** reuse `{ error, code }`; never leak stack/DB detail (existing terminal handler).
- **Tokens:** verification token = 32 random bytes hex; only `sha256` stored; single-use;
  TTL-expired; invalidated after use. Same discipline as session tokens.

---

## 7. Email verification — pending state, no SMTP yet

Operator decision: **"for now just keep pending for the email verification."**

- The full secure flow is built: hashed single-use expiring tokens, an activation
  policy, a `resend` endpoint, rate limits.
- **No email is sent.** A `mailer` interface is introduced with a single
  `sendVerification(email, link)` method. The default implementation **logs the
  activation link to the backend console** and is a no-op for delivery. No SMTP
  credentials are invented. `.env.example` documents the config a real provider needs.
- **Accounts are never silently marked verified.** `emailVerifiedAt` stays absent.
- **Activation policy is explicit and configurable** — `REQUIRE_EMAIL_VERIFICATION`
  env flag:
  - `false` (default in dev): unverified users may still log in, so the app is usable
    with no SMTP. The pending state is recorded and surfaced in the UI.
  - `true` (recommended in prod): login is refused for unverified accounts with a
    clear message pointing to resend. Enforced **in the backend**, not the UI.
- This honors the brief's fallback: build the interfaces, document the config, do not
  pretend verification happened.

---

## 8. Session / device integration (reuse existing model)

Operator decision: **use the existing session model; do not invent single-device login.**

- Signup issues **no session**. It returns `{ status: "verification_pending" }`.
- The only place a token is issued is the existing `/auth/login` (and `/auth/mfa/verify`).
- Activation (`/verify-email`) also issues **no session** — it only flips
  `emailVerifiedAt`; the user then logs in normally.
- Therefore signup **cannot** bypass MFA, the `maxSessionsPerUser` cap, the SSO
  `enforced` refusal, or the `disabled` check — those all live in `login()`, which every
  session still goes through.
- No trusted-device approval is built. Documented: the app's real policy is a
  concurrent-session cap, not single-device; a device-trust subsystem is future work
  and deliberately out of scope here.
- Duplicate/concurrent signup cannot create session state, because signup creates none.

**Frontend care:** `ensureSession()` currently auto-bootstraps a `/auth/dev-session`
for anonymous visitors. After signup, the user is deliberately signed-out. The
`worksphere.signedOut` flag must be respected so a fresh signup is not silently
re-provisioned a dev session and shown a dashboard before verifying/logging in.

---

## 9. Post-signup routing

Route by the **actual** server-returned state, never a hardcoded `/dashboard`:

| Server state | Frontend route |
|---|---|
| `verification_pending` | `/signup/verify` — "Check your email to activate your account" (+ resend action; in dev, link is in the backend console) |
| verify-email success | `/login` (with a success notice) |
| login, `REQUIRE_EMAIL_VERIFICATION=true` and unverified | blocked at login with resend guidance |
| login success, Individual | `/dashboard` (existing personal flow) |
| login success, Organization | `/dashboard` (workspace opens; org onboarding notes shown) — org-scoped dashboards are future work with real tenancy |

No protected project/org data is exposed before authorization succeeds — the existing
`requireAuth` / `requireProjectAccess` guards are unchanged and remain the boundary.

---

## 10. Frontend and backend files expected to change

### Backend (new)
```
src/routes/auth.routes.ts        + POST /signup, /verify-email, /resend-verification (rate-limited)
src/services/auth.ts             + signup(), verifyEmail(), resendVerification()
src/services/signup.ts           account-type handling, role allowlist, atomic create (or call users svc)
src/domain/emailVerification.ts  token generate/hash/validate (pure, testable)
src/email/mailer.ts              interface + console-logging default (no SMTP)
src/database/repositories/orgs.ts (post-migration) organization CRUD + unique slug
```

### Backend (modified)
```
src/config.ts                    + REQUIRE_EMAIL_VERIFICATION, mailer config
src/http/rateLimit.ts            + signup / verify / resend rules
src/domain/enums.ts              + ACCOUNT_TYPES (individual|organization), SENIOR_ORG_ROLES allowlist
.env.example                     + verification + mailer placeholders (no secrets)
```

### Frontend (new)
```
src/app/(auth)/signup/page.tsx            server shell + metadata (mirrors login page)
src/app/(auth)/signup/verify/page.tsx     "check your email" screen
src/app/(auth)/verify-email/page.tsx      consumes ?token=, calls verify, routes
src/components/auth/SignupForm.tsx        the form (client component)
src/lib/services/auth.ts                  + signUp(), verifyEmail(), resendVerification()
```

### Frontend (modified)
```
src/components/auth/LoginForm.tsx         + "Don't have an account? Sign up" link → /signup
src/app/(auth)/login/page.tsx             (if the cross-link lives in the shell)
```

### Reused unchanged
`ui/Input`, `ui/PasswordInput` (has the visibility toggle), `ui/Button`, `ui/Card`,
`http/validate.ts` helpers, `domain/passwords.ts`, existing auth guards, CORS, error handler.

**Theme:** match the live app — indigo `--color-primary: #4F46E5`, Geist font, semantic
utilities (`text-primary`, `border-border`, `bg-surface`), `rounded-[6px]` controls. The
brief's `#2563EB`/Inter tokens are stale and are **not** adopted.

---

## 11. Test cases and acceptance criteria

Backend (node:test, existing framework). At minimum:
1. Individual signup succeeds; user has `orgRole: "member"`, no `organizationId`.
2. Organization signup creates the org + user; user is `admin`/`project_manager`, `organizationId` set, slug unique.
3. `accountType` invalid → 400.
4. Role injection (`role: "admin"` on individual, or a non-senior role on organization) → rejected.
5. Duplicate email → single account, `409`; concurrent requests cannot create two (unique index).
6. Duplicate org slug → de-duplicated or 409; never two orgs with one slug.
7. Passwords stored hashed (`scrypt$…`), never plaintext, never returned.
8. Invalid email / weak password → 400 with field-named error.
9. Unexpected fields ignored/rejected per policy; no privilege field is ever read.
10. Verification token: expires, single-use, replay rejected; only hash stored.
11. With `REQUIRE_EMAIL_VERIFICATION=true`, unverified login is refused; after verify, allowed.
12. Signup issues **no token**; no protected route reachable pre-login.
13. Signup cannot bypass MFA / `maxSessionsPerUser` / SSO-enforced / disabled checks.
14. Login ↔ Signup cross-links navigate to `/login` and `/signup`.
15. Loading, validation, and error states render; submit disabled while busy.
16. NoSQL-injection attempts (`$ne`, `$gt`, `$where`, object id, sort injection) → 400/403.
17. Existing login/MFA/logout flows do not regress (existing suite stays green).

Frontend (vitest + RTL): form renders both account types, toggles org fields,
password visibility + strength guidance, disabled/loading submit, error banner,
cross-link presence, keyboard/focus.

**Gates:** `npm run typecheck`, backend `npm test`, `npm run lint`, frontend
`npm test` + typecheck + `npm run build`, and `npm run smoke` + `smoke:security`
against a live server. Report actual numbers; document anything untestable
(notably: end-to-end email delivery cannot be tested — no SMTP).

---

## 12. Rollout and backward compatibility

- **Order:** MongoDB migration Phases 0.5–5 → signup → migration Phase 6+.
  **Deviation (operator decision):** signup does *not* wait for Phase 6.
  Signup reads/writes through the existing store API (`getDb()`/`mutate()`),
  the same persistence boundary all 15 services use today, so it stays
  consistent with the codebase and hermetic file-mode tests keep working.
  Migration Phase 6 then migrates *every* service uniformly — signup included —
  in one mechanical pass. The injection guard (`safeFilter`/`sortSpec`) and
  the `validate.ts` query/body readers, which are the security prerequisites,
  **are** live.
- **No API breakage:** signup adds routes; existing routes and response shapes are
  unchanged, so the frontend contract the migration protects still holds.
- **Data continuity:** the single `neel@mailinator.com` admin survives migration and
  is the first login after cutover. Signup appends to it.
- **Rollback:** JSON files remain the rollback artifact for the migration (importer
  only reads them). Signup ships after cutover, so it has no JSON-era data of its own.
- **Config rollout:** `REQUIRE_EMAIL_VERIFICATION=false` in dev so the flow is usable
  without SMTP; flip to `true` in prod once a mailer is configured. Default is explicit,
  not implicit.
- **Honest-state rule (per brief):** planned behavior is never documented as done.
  Email delivery, per-org data isolation, and single-device login are documented as
  **not implemented**, with the exact config/work needed to add them.

### Known limitations (documented, not hidden)
1. **No real email delivery** — activation links print to the backend console until a
   mailer provider is configured.
2. **No per-org data isolation** — `organizations` is a real record and drives the
   creator's role, but projects/tasks are not yet org-scoped. Two orgs share the
   workspace pool. Full tenancy is a later phase.
3. **No single-device / trusted-device login** — the app's real policy is a concurrent
   session cap. Signup reuses it and does not invent device trust.
4. **Password hashing is scrypt, not Argon2id** — Argon2id remains Mongo Phase 5.
5. **`409` on duplicate signup reveals existence** — accepted trade-off for usable UX.

---

## 13. Execution order

| Phase | Work | Gate |
|---|---|---|
| **P0** | Research + audit + this plan | **done** |
| **Prereq** | MongoDB migration — Phases 0.5–5 (security baseline, data model, connection, dual-backend store, importer, injection guard). **Phase 6 (services off `getDb()`) deliberately deferred to *after* signup** (operator decision: signup ships on the current store API like every other service; Phase 6 then migrates all services uniformly, signup included — recorded deviation from §12's original ordering) | migration gates green; `neel` survives cutover |
| 1 | `organizations` + `emailVerification` domain + enums (`ACCOUNT_TYPES`, `SENIOR_ORG_ROLES`) | **done** — backend typecheck clean; file-mode tests 293/293; Mongo-mode 293/293; frontend typecheck + tests 148/148 |
| 2 | Signup page UI + cross-links + theme | **done** — frontend typecheck exit 0; vitest 169/169 (baseline 148 + 21 new); `next build` exit 0 with `○ /signup` |
| 3 | `POST /auth/signup` + validation + rate limit + duplicate safety | **done** — backend typecheck exit 0; file-mode 313/313; Mongo-mode 313/313 (baseline 293 + 20 new `signup.test.ts` cases) |
| 4 | Atomic org+user creation (transaction or compensating workflow) | **done** — concurrency tests green: typecheck exit 0; file-mode 316/316; Mongo-mode 316/316 (3 new atomicity cases); chosen path recorded in §5.6 (single synchronous `mutate` + transactional full-replace; no compensating workflow needed) |
| 5 | Verification tokens + mailer interface + `REQUIRE_EMAIL_VERIFICATION` | **done** — typecheck exit 0; file-mode 328/328; Mongo-mode 328/328 (12 new `email-verification.test.ts` cases: hash-only storage, console link gate, login refusal/allowance around the flag, replay + identical generic failure for unknown/expired/orphaned, production-forced polarity); `.env.example` documents `REQUIRE_EMAIL_VERIFICATION`/`APP_URL` + SMTP placeholders (no secrets) |
| 6 | Session integration (no token at signup; signedOut flag respected) | **done** — no bypass: backend typecheck exit 0; file-mode 333/333; Mongo-mode 333/333 (5 new "session integration" cases: zero session rows from signup; signed-up account still hits enforced SSO, MFA-required policy, disabled refusal, session cap); frontend tsc exit 0 + vitest 169/169 (`signUp` covers signed-out flag vs dev bootstrap) |
| 7 | Post-signup routing (`/signup/verify`, `/verify-email`, resend) | **done** — backend typecheck exit 0; file-mode 342/342; Mongo-mode 342/342 (9 new `verify-resend.test.ts` cases: verify limiter IP-keyed, resend IP+email-keyed, constant `{status:"accepted"}` for pending/verified/nonexistent, superseded-token deletion, single generic failure); frontend tsc exit 0 + vitest 187/187 (18 new: transport ×5, login guidance/notice ×3, `CheckEmailPanel` ×5, `VerifyEmailPanel` ×5 incl. StrictMode single-spend guard); `next build` exit 0 with `ƒ /signup/verify`, `ƒ /verify-email`, `ƒ /login` (now awaits `searchParams`) |
| 8 | Security review (OWASP auth/input/API-top-10 pass) | **done** — §14 checklist signed off: 17 controls each tied to the test proving them, OWASP API Security Top 10 sweep, 6 residual risks documented and accepted (resend timing side channel; no-SMTP production gate; token-in-URL; 409 duplicate-signup enumeration; per-process rate-limit counters; pre-existing login timing oracle → security backlog); no code change required |
| 9 | Full test suite + lint + typecheck + build + smoke | **done** — backend typecheck exit 0; file-mode 342/342; Mongo-mode 342/342 (mongod had died mid-phase — `ECONNREFUSED` in every hook; restarted, `rs0` recovered as PRIMARY, re-run green, `worksphere_test_*` dropped after); frontend tsc exit 0, vitest 187/187, **`npm run lint` exit 0** (the script *does* exist on the frontend — first-ever run found 1 pre-existing unescaped `'` in `LoginForm.tsx`, now fixed; the backend has no lint script), `next build` exit 0; `npm run smoke` **41/41** + `npm run smoke:security` **34/34** run against an isolated fixture-seeded server (PORT 4100, temp `DATA_DIR`, `RATE_LIMITS_ENABLED=0` per SECURITY.md). **Documented failure:** running smoke against the *live* server fails — pre-existing, not signup-caused: the owner-wipe removed the Phase 1–20 fixtures (`riley`/`alex`/`proj-1`) the scripts assert on, and live `.env` has no `RATE_LIMITS_ENABLED=0` (SECURITY.md says smoke needs it). Live data was not touched (`data:reset` stays forbidden — it would destroy `neel`) |
| 10 | Docs → `docs/plans/secure-signup-onboarding-plan.md` + ARCHITECTURE/SECURITY/API | **done** — plan rows P1–P10 all marked with actual gate numbers; ARCHITECTURE.md (auth routes incl. `/signup`·`/verify-email`·`/resend-verification`, backend tree now shows `config/`·`database/`·`email/`·`test/`, SMTP added to "deliberately not done"); SECURITY.md gained **§4 Email verification** (token discipline, no-enumeration answers, mailer seam + production lockout gate, residual risks pointer), rate-limit table gained the three new rows + env names, stale "no registration endpoint" rows corrected, sections renumbered (4→5…7→8); **`docs/API.md` created** — conventions (envelope, codes, limits, pagination), full route inventory, detailed signup/verify/resend contracts, login context |

Each phase updates this plan's status as it completes.

---

## 14. Security review (P8)

Reviewed against the shipped implementation (Phases 1–7). Method: walk every
new or changed file against the OWASP ASVS authentication / validation /
cryptography chapters and the OWASP API Security Top 10 (2023), then tie each
control to the test that proves it — a control with no test is not signed off.

### 14.1 Controls verified (signup / verify / resend surface)

| # | Control | Where | Proof |
|---|---|---|---|
| 1 | No session from signup, verify, or resend — each response carries only `status`; activation flips one field and hands off to normal login (MFA, session cap, SSO, disabled checks all intact) | `services/auth.ts` `signup` / `verifyEmail` / `resendVerification` | `signup.test.ts` zero-session cases; `verify-resend.test.ts`; frontend `http.test.ts` "issues no session" |
| 2 | Role is derived, never read: Individual forced to `member`; Organization intersected with the server-side `SENIOR_ORG_ROLES` allowlist; org-only fields rejected on an Individual payload | `services/auth.ts` `signup()` | `signup.test.ts` role-injection cases (§11 tests 1, 2, 4) |
| 3 | Unexpected fields are never parsed — the route reads explicit keys, so an injected `orgRole`/`isSuperAdmin`/`emailVerifiedAt` has no reader | `routes/auth.routes.ts` | `signup.test.ts` (§11 test 9) |
| 4 | Passwords: scrypt-hashed, policy-checked before hashing (cheap checks first), never logged, never returned | `domain/passwords.ts`, `signup()` ordering | `signup.test.ts` (§11 tests 7, 8) |
| 5 | Activation tokens: 32 random bytes (`crypto.randomBytes`), only SHA-256 stored, single-use (`usedAt` in the same mutation that validates), 24 h expiry enforced in code **and** by TTL index | `domain/emailVerification.ts`, `database/indexes.ts` (`email_verification_tokens_tokenHash_unique`, `…_expiresAt_ttl`) | `email-verification.test.ts` (12 cases) |
| 6 | One generic verify failure — unknown, expired, spent and orphaned answer byte-for-byte identically; the endpoint is no oracle | `services/auth.ts` `INVALID_VERIFICATION_LINK` | `email-verification.test.ts` replay + identical-failure cases |
| 7 | Resend answers one constant `{ status: "accepted" }` — body, status and shape identical for pending, verified and nonexistent addresses | `services/auth.ts` `resendVerification()` | `verify-resend.test.ts`; frontend `http.test.ts` exact-shape assertion |
| 8 | Supersession, not accumulation: prior unused tokens are deleted as a new one mints — exactly one live link per account; asking for a new link kills a stolen old one | `services/auth.ts` `resendVerification()` | `verify-resend.test.ts` superseded-token cases |
| 9 | Rate limits before any validation/service work: signup 3/5 min (IP), verify 10/5 min (IP), resend 3/15 min (IP+email), login 5/2 min unchanged, MFA tightest, global backstop for the rest; failed attempts consume budget; `Retry-After` sent | `http/rateLimit.ts` (`RULES`, `keyBy`), `config.ts` | `verify-resend.test.ts` limiter cases; `security-baseline.test.ts` |
| 10 | Production cannot switch a control off: verification forced **on**, rate limits forced **on**, dev login forced **off** (opposite polarities, applied last) | `config.ts` | `security-baseline.test.ts` "cannot be switched off in production"; `email-verification.test.ts` polarity cases |
| 11 | The unverified-login refusal fires **after** the password check — without the password every failure is the same "Invalid email or password.", so the message cannot enumerate addresses | `services/auth.ts` `login()` | `email-verification.test.ts` refusal/allowance around the flag |
| 12 | NoSQL injection: body must be a JSON object, field readers accept scalars only (objects/arrays rejected), enum allowlists; `safeFilter`/sort allowlist live since migration Phase 5 | `http/validate.ts`, `database/safeQuery.ts` | `security-baseline.test.ts` operator-object cases (`$ne`, `$gt`, repeated params, login body); `signup.test.ts` |
| 13 | Uniform `{ error, code }` envelope; unexpected faults are logged server-side with a ref id and answered with a generic 500 — no stack or internals reach the client | `http/middleware.ts` `errorHandler` | `api.test.ts` error-shape cases |
| 14 | Headers/config: helmet CSP (strict in production), Permissions-Policy, HSTS production-only, `x-powered-by` off; CORS allowlist **without** credentials (bearer auth, no ambient cookie) | `app.ts`, `http/cors.ts` | `security-baseline.test.ts` header cases |
| 15 | Atomic create: one synchronous `mutate` with the duplicate re-check at the write; unique `users.email` / `organizations.slug` indexes as the cross-process backstop (§5.6) | `services/auth.ts`, `database/indexes.ts` | `signup.test.ts` concurrency cases (P4) |
| 16 | Frontend: token never echoed into `metadata` or server-rendered output; interpolation is React-escaped text only (no `dangerouslySetInnerHTML`); every resend confirmation is non-committal; rate-limit answers surface verbatim | `(auth)/verify-email/page.tsx`, `CheckEmailPanel`, `VerifyEmailPanel`, `LoginForm` | `VerifyEmailPanel.test.tsx`, `CheckEmailPanel.test.tsx`, `LoginForm.test.tsx` |
| 17 | CSRF not applicable: bearer tokens, no credentialed CORS, no state-changing cookie; the three new endpoints are pre-auth by design and carry no object access beyond the secret token itself (API1/API2 posture) | existing architecture + §5.5 | `cors.ts`; baseline suite |

**API Security Top 10 (2023) sweep:** BOLA — n/a (token *is* the
credential) · Broken auth — no session issuance, hashed single-use tokens,
brute-force bounded (1, 5, 9) · BOPLA — responses expose only `status` (1) ·
Resource consumption — rate limits + 1 MB body cap + string caps + TTL (9) ·
Function-level — new endpoints intentionally public pre-auth; dev bootstrap
production-gated (10) · Business flow — mass signup/resend bounded per IP,
accepted without a captcha (see 14.2-1) · SSRF — no user-supplied URL is
fetched · Misconfiguration — 14 · Inventory — routes documented here and in
`docs/API.md` (P10) · Unsafe consumption — every client value re-validated
server-side (3, 12).

### 14.2 Residual risks (documented, accepted — not hidden)

1. **Resend timing side channel.** `resendVerification` performs real work
   (token mint, hash, one mutation, mailer call) only when the account exists
   and is unverified, so a patient caller could separate the cases by response
   time even though body, status and shape are identical. Accepted: the delta
   is small today (no SMTP — "sending" is a console write), every probe spends
   a 3/15 min IP+email bucket plus the global backstop, and the alternative —
   doing the work for every address — hands an attacker a free-compute lever.
   Revisit when a real mailer lands; an async send queue shrinks the delta
   further.
2. **No SMTP yet — production delivery is an operational gate.** The console
   mailer prints raw activation links server-side. Because production *forces*
   `REQUIRE_EMAIL_VERIFICATION=true`, deploying before wiring a provider means
   **nobody can complete sign-in** — existing accounts have no
   `emailVerifiedAt`, and their only recovery is the same console-printed
   resend. Loud, not silent: `setMailer()` must be wired at cutover (P10 docs
   repeat this).
3. **Activation token travels in the URL query.** Standard for email
   verification: single-use, 24 h, hashed at rest, and the landing page loads
   no third-party resources, so there is no Referer leakage. Residual: browser
   history and any proxy/access logs on the path retain the URL until
   overwritten — accepted trade-off for a link that must survive copy-paste.
4. **Duplicate signup answers `409`, revealing the address exists.** Already
   accepted in §6 and §12-5: a usable signup must tell the user their email is
   taken; signup is additionally rate-limited per IP (9).
5. **Rate-limit counters are per-process memory.** Documented in
   `rateLimit.ts`: behind N instances the effective limit multiplies by N.
   Single-instance deployment today; a shared counter store is migration
   follow-up.
6. **Pre-existing, not introduced by this work: login timing oracle.** A
   missing account skips the scrypt hash, so `login()` returns measurably
   faster for a nonexistent address than for a wrong password on a real one —
   the *response* is uniform either way. This predates signup (the P0 audit
   recorded response-level uniformity, not timing) and is outside this plan's
   scope; the cheap fix — hashing against a dummy credential when no account
   matches — is recorded for the security backlog rather than slipped into
   this change unreviewed.

### 14.3 Sign-off

No finding requires a code change before shipping Phases 1–7. Residuals 1–6
above are accepted with the stated rationale; item 6 is a pre-existing backlog
entry. Automated proof at sign-off: backend 342/342 (file mode and Mongo
mode), frontend 187/187, both typechecks and both builds green (P7 gates).
