# WorkSphere — Security (Phase 22)

How encryption at rest and two-factor authentication actually work, in plain
language. Read this before changing anything under `backend/src/domain/` or
`services/mfa.ts`.

---

## 1. Why vault secrets needed encrypting

Phase 21 stored vault secrets in `backend/.data/vault-payloads.json`. That file
was plain text: anyone who copied it, or read it from a backup, had every API key
and password in the organization.

Phase 22 encrypts that file.

---

## 2. Envelope encryption — the core idea

The obvious approach is "encrypt everything with one key". The problem: that key
has to live *somewhere*, and if it lives next to the data then stealing the data
gets you the key too.

So we use **two kinds of key**.

| | Key-encryption key (KEK) | Data-encryption key (DEK) |
|---|---|---|
| What it does | Locks/unlocks DEKs | Encrypts one secret |
| Lifetime | Long-lived, set by an operator | Throwaway, one per secret |
| Where it lives | **Environment / KMS — never on disk** | Encrypted, next to the data |
| How many | A few, rotated rarely | One per vault item |

Think of it as a key cabinet. The cabinet key (KEK) stays on your person. Inside
the cabinet (the data file) are sealed envelopes, each holding a small key (DEK)
that opens exactly one secret.

### What happens when you save a secret

```
plaintext = "ws_demo_PRODUCTION_API_KEY_a1b2"

1.  DEK        = 32 random bytes                        ← fresh for this secret
2.  ciphertext = AES-256-GCM(DEK, plaintext)            ← seal the secret
3.  wrappedDek = AES-256-GCM(KEK, DEK)                  ← lock the small key
4.  store      = { wrappedDek, ciphertext, iv, tag }
```

### What happens when you reveal a secret

```
1.  DEK = AES-256-GCM-open(KEK, wrappedDek)             ← unlock the small key
2.  plaintext = AES-256-GCM-open(DEK, ciphertext)       ← open the secret
```

Both directions live in `backend/src/domain/crypto.ts` as `sealSecret` and
`openSecret`.

### Why the two-layer design is worth it

Rotating the KEK only means **re-wrapping every DEK**. The secrets themselves are
never re-encrypted, so rotation is cheap and needs no downtime. That operation is
`crypto.rewrapSecret`.

### Three details worth knowing

- **AES-256-GCM authenticates as well as encrypts.** A modified ciphertext fails
  to decrypt rather than quietly returning garbage.
- **A fresh random IV every time.** Reusing an IV with the same key is the one
  mistake that breaks GCM completely.
- **AAD — additional authenticated data.** Data that is *not* encrypted but *is*
  covered by the authentication tag. We bind the record identity
  (`vault:<projectId>:<vaultId>`), so a ciphertext copied to a different record or
  project will not decrypt there. The TOTP secret uses the same trick with
  `mfa:<userId>`, and the Common Secret Vault with `vault:common:<vaultId>` — see
  below.

### Where the KEK comes from

`backend/src/domain/masterKey.ts` is the only module that knows:

```
1. VAULT_MASTER_KEY env var  → base64 or 64 hex chars, 32 bytes. Use this in production.
2. DATA_DIR/master.key file  → generated on first run. Development convenience only.
3. (nothing)                 → production REFUSES TO START.
```

Refusing to start is deliberate. Silently generating a key would mean secrets
encrypted today become permanently unreadable after a restart.

**To plug in a real KMS later**, replace the env-var branch with a call to AWS
KMS / GCP KMS / Vault. Because `keyId` travels with every sealed secret, you can
hold several keys at once and migrate one at a time.

### The Common Secret Vault

Some credentials belong to no single project — a cloud root account, a status
page admin login, a shared admin token. The Common Secret Vault (`/vault` in the
UI, `/api/common-vault` in the API) holds those, and it reuses this entire
encryption design unchanged.

**Access control.** The five existing `vault.*` permissions are reused, but they
are resolved against the caller's **organization** role
(`requirePermission`) instead of a project role (`requireProjectAccess`). No new
permission was invented, and the rule stays short: *project vault = project
role, common vault = org role.* A member whose org role grants `vault.view` can
list shared secrets but still cannot reveal, edit or delete them unless that
role also grants those actions.

**Storage.** Metadata lives in `commonVaultItems`, a collection separate from
`vaultItems`. It is a separate array rather than `vaultItems` rows with a
nullable `projectId` so the project vault's invariant — every row belongs to a
project — still holds, and neither surface can reach the other by accident.

**Encryption.** Common secrets pass the constant `COMMON_VAULT_SCOPE`
(`"common"`) where a project id would normally go, so they reuse the same key
hierarchy, the same AES-256-GCM envelope, and the same payload file. What
changes is only the identity bound in:

| | Payload key | AAD |
|---|---|---|
| Project secret | `<projectId>::<vaultId>` | `vault:<projectId>:<vaultId>` |
| Common secret | `common::<vaultId>` | `vault:common:<vaultId>` |

Because the AAD namespaces to `common`, a common secret copied into a project
vault will not decrypt there, and a project secret copied into the Common Vault
will not decrypt here. The backend suite asserts both directions.

**Audit.** Reveals are audited the same way as the project vault — the fact of
the reveal, never the value — and because these items belong to the workspace
rather than to a project, the audit entry carries no `projectId`, so it appears
only in the unfiltered audit view.

**Residual risk.** This does not make shared credentials safe to *store* in the
weakest sense: anyone whose org role grants `vault.reveal` can read every common
secret, and there is no per-secret ACL, no expiry, and no automatic rotation.
Treat the org role as the blast radius.

---

## 3. Two-factor authentication

### The two-step sign-in

```
POST /api/auth/login          { email, password }
        │
        ├── MFA does not apply ──────────────► { token, user }        done
        │
        └── MFA applies
                │
                ▼
            { mfaRequired: true, challengeToken }
                │
                │   note: NO session token is issued here
                ▼
POST /api/auth/mfa/verify     { challengeToken, code }
                │
                ▼
            { token, user }                                      done
```

The password step alone never yields a usable session once MFA applies. An
attacker who steals only the password still cannot get in.

The challenge token is short-lived (5 minutes), single-use, and burned after
**5 wrong attempts**. It lives in memory, not on disk — see
`services/mfa.ts`.

### The three policy values

`mfaPolicy` at `/settings/security` is read live on every sign-in, so an admin
tightening it takes effect immediately.

| `mfaPolicy` | What happens |
|---|---|
| `off` | Second factor never demanded. Enrolment still allowed. |
| `optional` | Enrolled members are challenged; everyone else signs in normally. |
| `required` | **Everyone** must be enrolled and challenged. |

The awkward case is `required` + never enrolled. We must not let them in, but we
must not strand them either — so login returns `policyBlock` with an explanation,
and the UI tells them to enrol in their profile.

### Enrolment

```
POST /api/security/mfa/enroll     → { secret, provisioningUrl }    (nothing enforced yet)
   ↓ member adds the secret to their authenticator app
POST /api/security/mfa/confirm    { code } → { recoveryCodes }     (now enforced)
```

Enrolment is deliberately two-step: the secret is stored immediately but
`active` stays `false` until the member proves the app works. Abandoning setup
half-way therefore enforces nothing.

The TOTP secret is encrypted with the same envelope encryption as a vault
secret — it is a credential, and anyone who could read it could mint valid codes.

### How TOTP works

Both your phone and the server share one secret and repeatedly derive a 6-digit
number from the current time:

```
time ──► floor(now / 30s) ──► counter
secret ─┐
        ├─► HMAC-SHA1 ──► truncate ──► "123456"
counter ─┘
```

No network call is involved — both sides only need the same secret and a roughly
agreed clock. `TOTP_DRIFT_STEPS` (default 1) allows codes from the neighbouring
30-second windows to absorb ordinary clock skew.

Implementation: `backend/src/domain/totp.ts` (RFC 6238, base32 included).

### Recovery codes

Ten single-use codes shown **once** at enrolment. Only scrypt hashes are stored,
exactly like a password, so a datastore dump reveals nothing usable.

A submitted code is treated as a TOTP code if it is six digits, and as a
recovery code otherwise — that is why the sign-in form needs only one field.

---

## 4. Email verification (signup activation)

Signup hands out **no session**. `POST /api/auth/signup` creates the account,
answers `{ "status": "verification_pending" }` and mints a single-use
activation link; only after that link is opened does `login()` let the account
sign in — when `REQUIRE_EMAIL_VERIFICATION` is on (always in production, see
`computeRequireEmailVerification` in `config.ts`).

### The token

- **32 random bytes** from `crypto.randomBytes` — unguessable.
- **Only the SHA-256 digest is stored**, exactly like session tokens: a dump of
  the datastore yields no usable link.
- **Single use** — `usedAt` is set in the same mutation that validates it, so a
  replay is rejected.
- **24 hours**, enforced in code *and* indexed with `expireAfterSeconds: 0`, so
  expired rows clean themselves up.
- **Resending supersedes** — prior unused tokens are deleted when a new one
  mints: exactly one live link per account, and asking for a fresh link kills a
  stolen old one.

### What the endpoints answer (no enumeration)

| Endpoint | Failure | Success |
|---|---|---|
| `POST /api/auth/verify-email` | one generic message — unknown, expired and already-used links are byte-for-byte identical (`"This verification link is invalid or has expired."`) | `{ "status": "verified" }` and **no session**; the user then signs in normally |
| `POST /api/auth/resend-verification` | never a different answer | `{ "status": "accepted" }` — identical for pending, verified and **nonexistent** addresses |

The login refusal for an unverified account ("Your email address has not been
verified yet…") fires **after** the password check, so without the password
every failure is the same "Invalid email or password." — the message cannot be
used to test which addresses exist.

### The mailer seam — read this before deploying

This repository ships with no SMTP credentials, so the default mailer
(`email/mailer.ts`) prints the activation link to the **backend console**.
That is useful in development and deliberately loud in production: because
production forces `REQUIRE_EMAIL_VERIFICATION=true`, deploying before a real
provider is wired through `setMailer()` means **nobody can complete
sign-in** — including accounts that existed before this feature, whose only
recovery path is the same resend endpoint (which today prints the link to the
console).

Accepted residual risks from the security review (a timing side channel on
resend, the activation token travelling in the URL query, `409` on duplicate
signup, per-process rate-limit counters) live in
`docs/plans/secure-signup-onboarding-plan.md` §14.

---

## 5. Rate limiting, security headers and input caps

### Rate limiting

Every route that guesses at a secret is limited, using a sliding window. All
rules live in one place — `backend/src/http/rateLimit.ts` (`RULES`) — so the
security posture reads at a glance instead of being scattered across routes.

| Endpoint | Limit | Window | Keyed by |
|---|---|---|---|
| `POST /auth/login` | 5 | 2 min | IP **and** account |
| `POST /auth/signup` | 3 | 5 min | IP (no account exists yet) |
| `POST /auth/verify-email` | 10 | 5 min | IP (the token itself would defeat the limit) |
| `POST /auth/resend-verification` | 3 | 15 min | IP **and** requested email |
| `POST /auth/mfa/verify` | 5 | 5 min | IP |
| `POST /auth/change-password` | 3 | 10 min | user, else IP |
| `POST /security/mfa/confirm` | 5 | 10 min | user, else IP |
| `POST /security/mfa/disable` | 5 | 10 min | user, else IP |
| Everything else under `/api` | 300 | 1 min | IP |
| `GET /api/health` | exempt | — | — |

Why login is keyed on **both** IP and account: an IP-only limit lets a botnet
spread one guess per request across many IPs against a single account, while an
account-only limit lets one attacker lock a real member out by burning their
budget.

Every request counts, whether or not it succeeds. Making a *failed* attempt free
would defeat the purpose — an attacker is precisely the party whose attempts
fail. A refusal is a `429` carrying `Retry-After` and the usual `{ error, code }`
body (`code: "rate_limited"`), so the frontend needed no change.

`/api/health` is mounted **before** the backstop, because orchestrators poll it
constantly and a health check must never throttle itself.

Limits are configuration, not constants: each rule reads
`RATE_LIMIT_<NAME>_MAX` and `RATE_LIMIT_<NAME>_WINDOW_MS`, where `<NAME>` is one
of `LOGIN`, `SIGNUP`, `VERIFY`, `RESEND`, `MFA_VERIFY`, `CHANGE_PASSWORD`,
`MFA_CONFIRM`, `API_BACKSTOP`.

`RATE_LIMITS_ENABLED=0` disables them entirely and is **local tooling only** —
the smoke suites drive these routes many times in a few seconds and would
otherwise be throttled. Production forces limiting **on** regardless, mirroring
the way it forces `ALLOW_DEV_LOGIN` **off**. The two guards have opposite
polarity on purpose.

**Known limitation:** counters are in memory, so with more than one API instance
the effective limit multiplies by the instance count. Correct for a single
instance; revisit with a shared store if the deployment scales out.

### Security headers

Set by `helmet` plus two explicit headers in `app.ts`: `Content-Security-Policy`,
`X-Content-Type-Options: nosniff`, `X-Frame-Options`, `Referrer-Policy`,
`Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`.

- The CSP is **environment-aware**: strict (`default-src 'none'`) in production;
  relaxed for `'unsafe-eval'`/`'unsafe-inline'` and `ws:` under development,
  which Next's HMR requires. `frame-ancestors 'none'` and `object-src 'none'`
  apply everywhere.
- HSTS is production-only. Over plain HTTP it would break local development by
  telling the browser to stop talking to localhost.
- `Permissions-Policy` is set directly because helmet v8 dropped it from its
  defaults.
- These govern the **API's** responses. Headers for the Next.js documents
  themselves belong in `next.config`.

### Input length caps

`requireString` / `optionalString` / `nullableString` accept an optional
`{ max }` and **default to a real ceiling** (`LIMITS.text`, 50,000). Defaulting
to a bound rather than to "unbounded" means a new route cannot accept an
unlimited string by forgetting an option — a call site tightens the limit, it
never has to opt in to safety.

| Tier | Ceiling | Used for |
|---|---|---|
| `LIMITS.short` | 200 | names, keys, titles, emails, codes, tokens |
| `LIMITS.medium` | 500 | short summaries |
| `LIMITS.long` | 5,000 | descriptions |
| `LIMITS.text` | 50,000 | comments, announcements, notes |
| `LIMITS.blob` | 500,000 | vault values and code |

Over-long input is rejected with a `400` that **names the field and the limit**,
never a silent truncation — silent truncation hides bugs and stores content the
author never wrote.

### Pagination bounds

`?limit=0` means **"give me the maximum"** (200), not "no limit". It used to mean
unlimited, which silently defeated the cap every other value is subject to — and
it was reachable in production, not just from tests: `projectService.listActivity`
defaulted to `0`, so opening a project Overview fetched the entire activity
history. `0` is still accepted, so a cached frontend is never broken.

## 6. What is deliberately still not done

Being explicit so nobody mistakes this for more than it is:

| Area | State | Why |
|---|---|---|
| KMS integration | Not done | `masterKey.ts` is the single seam; env var stands in for it |
| QR code rendering | Not done | Needs a dependency or a third-party image service that would leak the secret. Manual entry works everywhere |
| SSO | **Enforced** as a policy, not implemented | `ssoStatus: "enforced"` correctly *refuses* password login. The provider handshake itself is Phase 24 |
| MFA for dev-session | Bypassed | Dev bootstrap grants a session directly; it is refused in production |
| Session cookie hardening | Not done | Token is in `sessionStorage` (XSS-readable). httpOnly cookie is Phase 24 |
| Password reset tokens | Not done | UI is still a stub — there is no `/auth/forgot-password` endpoint. (`/auth/signup` *does* exist and is rate-limited — see §4 and §5.) |
| SMTP delivery for activation links | Not done | The console mailer prints links server-side; production forces verification on, so wire a provider through `setMailer()` before cutover (§4) |
| Argon2id password hashing | Not done | scrypt with OWASP parameters is used and correct; migrating is Phase 5 of the MongoDB plan |
| Shared rate-limit store | Not done | Counters are per-process. Correct for one instance; a second replica multiplies the effective limit |
| CSP on the Next.js documents | Not done | The API sets its own CSP; document headers belong in `next.config` |

---

## 7. Verifying it yourself

```bash
cd backend
npm run smoke:security    # 34 assertions: encryption at rest + MFA + SSO policy
npm run smoke             # 41 assertions: the general API contract
```

`smoke:security` proves that:

- a seeded secret still decrypts correctly
- **no plaintext survives anywhere in the payload file**
- a secret cannot be read through the wrong project
- an unconfirmed secret enforces nothing
- a password alone never yields a session once MFA applies
- challenges cannot be replayed, and wrong codes are rejected
- recovery codes work once each
- an unenrolled member is blocked under `required`
- enforced SSO refuses password login

It restores the policy it changes, so it is safe to run repeatedly.

To see the ciphertext yourself:

```bash
cat backend/.data/vault-payloads.json | head -20
# → { "v": 1, "alg": "aes-256-gcm", "keyId": "kek-1", "wrappedDek": "...", "ct": "..." }
```

---

## 8. Upgrading an existing install

No migration script. On first boot the store notices payload entries that predate
Phase 22 — legacy keys and plaintext values — re-keys and encrypts them in one
pass, then rewrites the file. The main datastore is upgraded the same way through
the migration table in `store/store.ts` (schema v1 → v2).

Nothing is thrown away, and no downtime is required.