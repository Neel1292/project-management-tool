import path from "node:path";
import { fileURLToPath } from "node:url";

const srcDir = path.dirname(fileURLToPath(import.meta.url));

/** Absolute path to the `backend/` package root. */
export const backendRoot = path.resolve(srcDir, "..");

/** Absolute path to the monorepo root (`backend` + `frontend` + `docs`). */
export const repoRoot = path.resolve(backendRoot, "..");

function loadEnvFile() {
  try {
    process.loadEnvFile(path.join(backendRoot, ".env"));
  } catch {
    // No `.env` present — fall back to the ambient process environment.
  }
}

loadEnvFile();

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function list(value: string | undefined, fallback: string[]): string[] {
  const raw = value?.trim();
  if (!raw) return fallback;
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Rate-limit overrides, read as `RATE_LIMIT_<NAME>_MAX` / `_WINDOW_MS`.
 *
 * Every rule is overridable, not just login. That consistency matters: the smoke
 * suites drive all of these routes, so a half-configurable limiter would mean a
 * developer could never fully step out of the way locally.
 */
const rateMax = (name: string, fallback: number) =>
  positiveInt(process.env[`RATE_LIMIT_${name}_MAX`], fallback);
const rateWindow = (name: string, fallback: number) =>
  positiveInt(process.env[`RATE_LIMIT_${name}_WINDOW_MS`], fallback);

const nodeEnv = process.env.NODE_ENV?.trim() || "development";

/**
 * Whether the dev-session bootstrap may run.
 *
 * Two rules in one place, so the production floor cannot drift away from the
 * test that guards it: the `ALLOW_DEV_LOGIN` flag decides everywhere *except*
 * production, and production decides for itself — applied last, so no
 * environment variable can switch the bootstrap back on where it matters most.
 *
 * Kept as a pure function on purpose: `security-baseline.test.ts` asserts this
 * exact code rather than a copy of its logic, which is what makes a polarity
 * flip a test failure instead of a silent hole.
 */
export function computeAllowDevLogin(flagRequested: boolean, nodeEnv: string): boolean {
  return flagRequested && nodeEnv !== "production";
}

/**
 * Whether login refuses accounts that have not opened their activation link.
 *
 * Same shape as `computeAllowDevLogin` above, **opposite polarity** — and the
 * polarity is the whole point. `ALLOW_DEV_LOGIN` may switch a control *off*
 * only outside production; `REQUIRE_EMAIL_VERIFICATION` may switch a control
 * *on* anywhere, and production forces it on regardless of the flag. Whichever
 * direction a security control leans, an environment variable must never be
 * able to point it the wrong way in production.
 *
 * Pure for the same reason: `email-verification.test.ts` asserts this exact
 * function, so flipping the polarity fails a test instead of quietly opening
 * login to unverified accounts.
 */
export function computeRequireEmailVerification(
  flagRequested: boolean,
  nodeEnv: string,
): boolean {
  return flagRequested || nodeEnv === "production";
}

export const config = {
  nodeEnv,
  isProduction: nodeEnv === "production",
  port: positiveInt(process.env.PORT, 4000),
  dataDir: path.resolve(
    backendRoot,
    process.env.DATA_DIR?.trim() || path.join(".data"),
  ),
  corsOrigins: list(process.env.CORS_ORIGINS, [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3001",
    "http://127.0.0.1:3001",
  ]),
  /**
   * Dev-only session bootstrap so the Phase 1–20 UI can talk to the API before a
   * real identity provider exists. Refuses to enable itself in production.
   */
  allowDevLogin: computeAllowDevLogin(
    bool(process.env.ALLOW_DEV_LOGIN, nodeEnv !== "production"),
    nodeEnv,
  ),
  devLoginUserId: process.env.DEV_LOGIN_USER_ID?.trim() || "user-5",
  /**
   * Public origin of the browser UI — the base of activation links
   * (`APP_URL/verify-email?token=…`). It points at the *frontend*, not at this
   * API: the token is consumed by a page the user opens, not by a JSON
   * endpoint. Trailing slashes trimmed so string building cannot produce `//`.
   */
  appUrl: (process.env.APP_URL?.trim() || "http://localhost:3000").replace(/\/+$/, ""),
  /**
   * Phase 5 — activation policy (signup plan §7).
   *
   * `false` (dev default): pending accounts may still log in, so the app is
   * usable with no SMTP — the unverified state is recorded and surfaced, never
   * silently cleared.
   * `true` (and *always* in production): `login()` refuses an account whose
   * `emailVerifiedAt` is still absent, with a message pointing at the
   * activation link. Enforced backend-side; the UI never decides.
   */
  requireEmailVerification: computeRequireEmailVerification(
    bool(process.env.REQUIRE_EMAIL_VERIFICATION, false),
    nodeEnv,
  ),
  /** Password given to every seeded demo account. Empty disables password login. */
  seedPassword: process.env.SEED_PASSWORD?.trim() || "",
  /** Production requires both values; activation links must never go to logs. */
  resendApiKey: process.env.RESEND_API_KEY?.trim() || "",
  resendFromEmail: process.env.RESEND_FROM_EMAIL?.trim() || "",
  /** Hard cap so a long-running demo cannot grow the audit log without bound. */
  auditLogLimit: positiveInt(process.env.AUDIT_LOG_LIMIT, 2000),
  /**
   * Phase 22 — envelope encryption for vault payloads.
   *
   * `VAULT_MASTER_KEY` is the **key-encryption key (KEK)**: the one secret that
   * never touches the datastore. It should be 32 bytes, supplied as base64 or 64
   * hex characters, and injected by the environment (in production, by a KMS).
   *
   * When it is absent outside production we generate one into `DATA_DIR` so a
   * developer is never blocked. In production a missing key is fatal — see
   * `domain/masterKey.ts`.
   */
  vaultMasterKey: process.env.VAULT_MASTER_KEY?.trim() || "",
  /** How many 30-second steps of clock drift a TOTP code may have. */
  totpDriftSteps: positiveInt(process.env.TOTP_DRIFT_STEPS, 1),

  /**
   * Phase 0.5 — rate limiting.
   *
   * Limits are configuration, not constants: a deployment under different load
   * needs to tune them, and a hardcoded ceiling is either too tight in
   * production or too loose for a security suite. The defaults are the secure
   * values; the overrides exist so an environment can widen them deliberately.
   */
  rateLimits: {
    /**
     * Master switch.
     *
     * `RATE_LIMITS_ENABLED=0` is for **local tooling only** — the smoke suites
     * sign in repeatedly and would otherwise trip the limiters.
     *
     * Note the polarity is the *opposite* of `allowDevLogin`: production is
     * forced **on** here, and forced off there. An environment variable must
     * never be able to switch off a security control in production, whichever
     * direction that control leans.
     */
    enabled:
      bool(process.env.RATE_LIMITS_ENABLED, true) || nodeEnv === "production",

    /** 5 attempts per 2 minutes, keyed on IP *and* the account being tried. */
    login: {
      max: rateMax("LOGIN", 5),
      windowMs: rateWindow("LOGIN", 2 * 60_000),
    },

    /**
     * 3 per 5 minutes, keyed on IP — signup is the mass-account-creation
     * surface. Unlike login there is no account to key on until the signup
     * succeeds, so the origin is the only stable identity available (signup
     * plan §5.5).
     */
    signup: {
      max: rateMax("SIGNUP", 3),
      windowMs: rateWindow("SIGNUP", 5 * 60_000),
    },

    /**
     * 10 per 5 minutes, keyed on IP — `POST /auth/verify-email` guesses at a
     * 64-hex secret, so it gets its own budget rather than leaning on the
     * 300/min backstop alone. IP-only on purpose: the token itself would make
     * every guess a fresh composite key (defeating the limit), while a shared
     * office NAT legitimately verifying a handful of signups stays well
     * inside 10. The link lives 24 hours, so a blocked retry is an
     * inconvenience measured in minutes, not a lockout.
     */
    verify: {
      max: rateMax("VERIFY", 10),
      windowMs: rateWindow("VERIFY", 5 * 60_000),
    },

    /**
     * 3 per 15 minutes, keyed on IP **and** the requested email (the same
     * composite key login uses) — resending mints a token and prints a link,
     * so it is a spam/abuse surface. Pairing the keys bounds repeated
     * resends for one address from one origin (the direct abuse) without
     * letting anyone exhaust a colleague's bucket: an attacker's attempts
     * count against the attacker's own IP. Requests for *many* addresses from
     * one origin are bounded by the global backstop (300/min), exactly as
     * they are for login.
     */
    resend: {
      max: rateMax("RESEND", 3),
      windowMs: rateWindow("RESEND", 15 * 60_000),
    },

    /**
     * The tightest limit in the app, and deliberately so: a TOTP code is six
     * digits, so an unlimited guess loop reaches a valid code quickly.
     */
    mfaVerify: {
      max: rateMax("MFA_VERIFY", 5),
      windowMs: rateWindow("MFA_VERIFY", 5 * 60_000),
    },

    /** 3 per 10 minutes — a hijacked session must not re-lock the owner out. */
    changePassword: {
      max: rateMax("CHANGE_PASSWORD", 3),
      windowMs: rateWindow("CHANGE_PASSWORD", 10 * 60_000),
    },

    /** 5 per 10 minutes — the enrolment code, and MFA disable. */
    mfaConfirm: {
      max: rateMax("MFA_CONFIRM", 5),
      windowMs: rateWindow("MFA_CONFIRM", 10 * 60_000),
    },

    /** Broad safety net for everything else. */
    apiBackstop: {
      max: rateMax("API_BACKSTOP", 300),
      windowMs: rateWindow("API_BACKSTOP", 60_000),
    },
  },

  /**
   * MongoDB (Phase 1–2 of the migration).
   *
   * The store is **dual-backend**. When `mongodbUri` is set the app hydrates the
   * in-memory document from MongoDB on boot and writes changes back to it. When
   * it is empty the app keeps using the JSON file store exactly as before.
   *
   * That switch is the entire rollback story: unset `MONGODB_URI` and the app is
   * back on JSON with the original files untouched (the importer only ever reads
   * them). It also keeps the existing test suite hermetic — `test/isolate.ts`
   * never sets `MONGODB_URI`, so tests keep exercising the file store.
   */
  mongo: {
    /** Connection string. Empty string ⇒ file-backed store (no Mongo). */
    uri: process.env.MONGODB_URI?.trim() || "",
    /**
     * Database name. Derived from the URI path when the URI carries one, else
     * `worksphere`. Kept separate so a shared cluster can namespace environments
     * without editing the URI.
     */
    dbName: process.env.MONGO_DB_NAME?.trim() || "",
    /** Connection pool size — matches the default `maxPoolSize` of the driver. */
    maxPoolSize: positiveInt(process.env.MONGO_MAX_POOL_SIZE, 10),
    /** Server-selection timeout; a Mongo that can't be reached fails boot fast. */
    serverSelectionTimeoutMs: positiveInt(
      process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS,
      5000,
    ),
  },
} as const;

export type Config = typeof config;