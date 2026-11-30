# WorkSphere — API

The HTTP contract of the backend, in one place: conventions that apply
everywhere, the full route inventory, and the detailed request/response
contracts for the sign-up flow (the newest surface). Read this before adding a
route or changing a response shape.

---

## 1. Conventions

### Base URL and auth

Everything lives under `/api`. Authentication is a **bearer token**:

```
Authorization: Bearer <token>
```

A token is issued only by `POST /api/auth/login` (step 1), possibly followed by
`POST /api/auth/mfa/verify` (step 2), or — outside production only — by
`POST /api/auth/dev-session`. Signup and activation deliberately issue **no
session** (see §3). Only the SHA-256 digest of a token is stored server-side.

### The error envelope

Every failure, from every endpoint, has the same shape:

```jsonc
{ "error": "Human-readable message.", "code": "bad_request" }
```

| `code` | Status | Meaning |
|---|---|---|
| `bad_request` | 400 | Validation failed, or a malformed/oversized JSON body |
| `unauthenticated` | 401 | No session, wrong credentials, or an account that cannot sign in yet |
| `unauthorized` | 401 | Passed auth, failed a later credential step (stale/wrong MFA code) |
| `forbidden` | 403 | Authenticated but not permitted |
| `not_found` | 404 | No such object — or none you may see |
| `conflict` | 409 | Duplicate (e.g. email already registered) |
| `rate_limited` | 429 | Too fast; the response carries `Retry-After` |
| `internal_error` | 500 | Unexpected fault; includes a `reference` id that matches the server log |

Validation failures may add a `details` field. Messages are written to be shown
to users — the frontend surfaces `error` verbatim.

### Limits

- **Body:** JSON only, 1 MB maximum.
- **Strings:** every field is length-capped server-side (200–500,000
  characters by tier); over-long input is a `400` naming the field and the
  limit, never a silent truncation.
- **Pagination:** list endpoints take `?limit`/`?offset`; `limit` is clamped to
  200 (`limit=0` means "the maximum", never "unlimited") and responses are
  plain arrays.
- **Rate limits:** every secret-guessing route is bounded — see the table in
  [SECURITY.md §5](SECURITY.md). A refusal is `429` with
  `code: "rate_limited"`.

---

## 2. Route inventory

All mounts are exact (`backend/src/routes/index.ts`); each router declares its
own auth and permission requirements.

| Area | Endpoints |
|---|---|
| Health | `GET /api/health` (exempt from rate limiting, mounted before it) |
| Auth | `POST /api/auth/{login,signup,verify-email,resend-verification,mfa/verify,dev-session,logout,change-password}` · `GET /api/auth/{me,permissions}` · `PATCH /api/auth/me` |
| Users | `GET /api/users` · `GET /api/users/:userId` · `PATCH /api/users/:userId/org-role` |
| Dashboard | `GET /api/dashboard` |
| Projects | `GET|POST /api/projects` · `GET|PATCH|DELETE /api/projects/:projectId` · `GET|POST|DELETE /api/projects/:projectId/members` · `GET …/:projectId/activity` · `GET …/:projectId/setup-guide` |
| Project tasks | `GET|POST /api/projects/:projectId/tasks` |
| Project vault | `GET|POST /api/projects/:projectId/vault` · `GET|PATCH|DELETE …/:vaultId` · `POST …/reveal` · `POST …/rotate` |
| Project announcements | `GET|POST /api/projects/:projectId/announcements` · `PATCH|DELETE …/:id` |
| Project integrations | `/api/projects/:projectId/integrations/{git,jira,miro}` |
| Tasks (global) | `GET /api/tasks/my-work` · `GET|PATCH|DELETE /api/tasks/:taskId` · status · assignee · comments · checklist |
| Common vault | `GET|POST /api/common-vault` · `GET|PATCH|DELETE /api/common-vault/:vaultId` · `POST …/reveal` · `POST …/rotate` |
| Documents | `GET|POST /api/documents` · `GET|PATCH|DELETE /api/documents/:documentId` |
| Announcements (org) | `GET /api/announcements` · `PATCH|DELETE /api/announcements/:id` |
| Integrations (org) | catalog · global connections |
| Roles | templates · matrix · resolve · project assignments · overrides · explain |
| Audit | `GET /api/audit` · `GET /api/audit/actions` (read-only by construction) |
| Security | org settings · posture · sessions · connected accounts · `GET /api/security/mfa` · `POST /api/security/mfa/{enroll,confirm,disable,recovery-codes}` |
| Notifications | `GET /api/notifications` · unread-count · read-all · read/unread · delete |
| Daily summary | `GET /api/daily-summary` · notes · activity · summary · generate |

Vault `reveal`/`rotate` take the item id in the **request body**: a secret's
identifier should not land in access logs or browser history.

---

## 3. The sign-up flow in detail

Three pre-auth endpoints. The full design rationale lives in
`docs/plans/secure-signup-onboarding-plan.md`; this is the contract.

```
POST /auth/signup ──► { "status": "verification_pending" }   (201, no session)
      │
      ├─ mailer delivers APP_URL/verify-email?token=…
      │
POST /auth/verify-email { token } ──► { "status": "verified" }  (200, no session)
      │
      └─ user signs in through /auth/login like everybody else
```

### `POST /api/auth/signup` — 201

Rate limited: **3 per 5 minutes** per IP. No authentication.

```jsonc
{
  "accountType": "individual" | "organization",
  "name": "Ada Lovelace",
  "email": "ada@example.com",
  "password": "…",            // org password policy applies (min length,
  "confirmPassword": "…",     //   uppercase, number, symbol)
  "acceptTerms": true,
  // organization only:
  "organizationName": "Analytical Engines",   // required, ≤200 chars
  "role": "admin" | "project_manager"         // senior allowlist only
}
```

Rules the server enforces regardless of what the client sends:

- **The role is derived, never read.** `individual` always becomes `member`
  with no organization; `organization` intersects the submitted role with the
  server-side senior allowlist (`admin`/`project_manager`). Org-only fields on
  an individual payload are rejected; unexpected fields are never parsed.
- Duplicate email → `409 conflict` (`"An account with this email already exists."`).
- Success responds **`201`** with exactly:

```json
{ "status": "verification_pending" }
```

No token, no hash, no session — ever. The account exists but cannot sign in
until verified (when `REQUIRE_EMAIL_VERIFICATION` is on; always in production).

### `POST /api/auth/verify-email` — 200

Rate limited: **10 per 5 minutes** per IP. Body: `{ "token": "…" }`.

- Looks up `sha256(token)`; rejects unknown, expired and already-used tokens
  with the **same** `400` and the same message — one generic failure, so the
  endpoint cannot be probed for which links (or addresses) exist:
  `"This verification link is invalid or has expired."`
- Success returns `{ "status": "verified" }`, sets `users.emailVerifiedAt`,
  marks the token used — and issues **no session**.

### `POST /api/auth/resend-verification` — 200

Rate limited: **3 per 15 minutes** keyed on IP **and** the requested email.
Body: `{ "email": "ada@example.com" }`.

Always answers exactly:

```json
{ "status": "accepted" }
```

…whether the account is pending, already verified, or does not exist —
deliberately, so the endpoint cannot be used to enumerate addresses. When an
account *is* pending, a fresh token is minted and **all prior unused tokens
are deleted**: exactly one live link per account.

---

## 4. Signing in (unchanged, for context)

`POST /api/auth/login` with `{ "email", "password" }` (rate limited: 5 per
2 minutes keyed on IP and account) answers either

```jsonc
{ "user": {…}, "token": "…", "expiresAt": "…", "permissions": {…} }
```

or, when the account has a second factor,

```jsonc
{ "mfaRequired": true, "challengeToken": "…", "expiresAt": "…" }
```

which `POST /api/auth/mfa/verify` exchanges for a real session. An unverified
account (when verification is required) is refused **after** the password
check with a message naming the activation link — without the password, every
failure is the same "Invalid email or password."
