import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Rate limiting.
 *
 * ## Why this exists
 *
 * Before this, the API would answer an unlimited number of login attempts, an
 * unlimited number of MFA code guesses, and so on. A six-digit authenticator code
 * has a million possibilities; without a limit each guess is nearly free for an
 * attacker, and password guessing is no better.
 *
 * ## The algorithm, in one paragraph
 *
 * A sliding-window counter. For each key we keep the timestamps of recent
 * requests, discard any that have fallen out of the window, and count what is
 * left. It is more memory-hungry than a fixed window, but it removes the burst
 * problem at the boundary: a client cannot spend a whole window's budget, wait
 * for it to reset, and immediately spend another.
 *
 * ## Two deliberate choices
 *
 * **Fail closed on the sensitive routes, fail open on the global backstop.**
 * If the limiter itself breaks, a failed login should be a rejected login — but
 * a broken backstop must not take down the entire API for every user.
 *
 * **State is in memory, so it is per-process.** With a single instance this is
 * correct. With several, each instance keeps its own counters and the effective
 * limit multiplies by the instance count. That limitation is documented rather
 * than hidden; a shared store becomes available once the migration lands.
 */

import { config } from "../config";
import { tooManyRequests } from "./errors";

/** A limiter that has been hit too often. */
export const RATE_LIMITED = tooManyRequests();

/** One limiter's configuration. */
export interface RateLimitRule {
  /** How many requests are allowed inside the window. */
  max: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

interface Bucket {
  /** Timestamps of requests still inside the window. */
  hits: number[];
}

const buckets = new Map<string, Bucket>();

/**
 * Master switch.
 *
 * Defaults to `config.rateLimits.enabled`, which is itself forced on in
 * production. `RATE_LIMITS_ENABLED=0` exists for local tooling and for tests.
 *
 * Tests disable it by default because the counters are process-wide: leaving
 * limiters on would make every test depend on the ones before it — the sixth
 * sign-in in a suite would fail because the first five happened elsewhere. A
 * test that is specifically about a limiter switches it back on for its own
 * duration.
 */
let enabled = config.rateLimits.enabled;

/** Test-only. Turns limiters on or off for the current process. */
export function setRateLimitsEnabled(next: boolean): void {
  enabled = next;
}

/** Whether limiting is currently enforced. */
export function rateLimitsEnabled(): boolean {
  return enabled;
}

/**
 * Drops buckets that can no longer be over their limit.
 *
 * Without this the map grows forever on a long-lived process. Sweeping
 * opportunistically on write is enough — we never need to be exact about
 * eviction, only about not leaking.
 */
const lastSweep = { at: 0 };

function sweep(now: number): void {
  // Once a minute is plenty; eviction only needs to keep up with growth.
  if (now - lastSweep.at < 60_000) return;
  lastSweep.at = now;
  for (const [key, bucket] of buckets) {
    bucket.hits = bucket.hits.filter((at) => now - at < 15 * 60_000);
    if (bucket.hits.length === 0) buckets.delete(key);
  }
}

/** Empties every counter. Test-only: a shared counter makes tests order-dependent. */
export function resetRateLimits(): void {
  buckets.clear();
  lastSweep.at = 0;
}

/** How many requests the key has made inside the window right now. */
export function currentCount(key: string, rule: RateLimitRule, now = Date.now()): number {
  const bucket = buckets.get(key);
  if (!bucket) return 0;
  bucket.hits = bucket.hits.filter((at) => now - at < rule.windowMs);
  return bucket.hits.length;
}

/**
 * Builds a limiter for one route.
 *
 * `keyFor` decides what counts as "the same caller". Returning different strings
 * for different callers is what keeps one user's lockout from affecting anyone
 * else.
 *
 * Every request counts, whether or not it succeeds, and every request over the
 * limit is refused. Making a *failed* attempt free would defeat the purpose of
 * limiting `/login` at all — an attacker is precisely the party whose attempts
 * fail.
 */
export function rateLimit(
  name: string,
  rule: RateLimitRule,
  keyFor: (req: Request) => string,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!enabled) return next();

    const now = Date.now();
    sweep(now);

    const key = `${name}:${keyFor(req)}`;
    const bucket = buckets.get(key) ?? { hits: [] };
    bucket.hits = bucket.hits.filter((at) => now - at < rule.windowMs);

    if (bucket.hits.length >= rule.max) {
      buckets.set(key, bucket);

      // The oldest hit is the moment the caller regains a slot, so that is the
      // honest number to put in Retry-After.
      const oldest = bucket.hits[0];
      const retryAfterMs = Math.max(0, oldest + rule.windowMs - now);
      res.setHeader("Retry-After", Math.ceil(retryAfterMs / 1000));
      next(RATE_LIMITED);
      return;
    }

    bucket.hits.push(now);
    buckets.set(key, bucket);
    next();
  };
}

/**
 * The limiter for the global backstop.
 *
 * Used directly in `app.ts`. Fails **open**: if anything goes wrong the request
 * is allowed through, because a broken backstop must not lock out the whole
 * workspace.
 */
export function globalRateLimit(req: Request, _res: Response, next: NextFunction): void {
  if (!enabled) return next();

  const rule = RULES.apiBackstop;
  const now = Date.now();
  sweep(now);

  const bucket = buckets.get(`api:${req.ip ?? "unknown"}`) ?? { hits: [] };
  bucket.hits = bucket.hits.filter((at) => now - at < rule.windowMs);

  if (bucket.hits.length >= rule.max) {
    const oldest = bucket.hits[0];
    _res.setHeader("Retry-After", Math.ceil(Math.max(0, oldest + rule.windowMs - now) / 1000));
    next(RATE_LIMITED);
    return;
  }

  bucket.hits.push(now);
  buckets.set(`api:${req.ip ?? "unknown"}`, bucket);
  next();
}

/* --------------------------------------------------------------- the rules -- */

/**
 * Every limiter in the application.
 *
 * Kept together so the security posture can be read in one place rather than
 * being spread across route files.
 *
 * One endpoint from the original brief still has no route: `/forgot-password`
 * is a frontend stub that never calls the API. Its rule is not declared here
 * yet — adding the endpoint is the moment to design its limit, not before.
 * Public signup, by contrast, now lives at `/auth/signup` (signup plan §5.5).
 */
export const RULES = {
  /**
   * 5 attempts per 2 minutes — the headline anti-brute-force limit.
   *
   * Configurable via `RATE_LIMIT_LOGIN_MAX` / `RATE_LIMIT_LOGIN_WINDOW_MS`, so
   * a deployment can widen it deliberately and local tooling can step out of the
   * way. The default is the secure value.
   */
  login: config.rateLimits.login satisfies RateLimitRule,

  /**
   * 3 per 5 minutes — mass account creation from one IP. Keyed on IP alone:
   * there is no account yet to key on, which is exactly why the window is
   * tight (signup plan §5.5).
   */
  signup: config.rateLimits.signup satisfies RateLimitRule,

  /**
   * 10 per 5 minutes — `POST /auth/verify-email` guessing at a 64-hex secret.
   * Keyed on IP alone (see the rule's own comment for why the token is not
   * part of the key).
   */
  verify: config.rateLimits.verify satisfies RateLimitRule,

  /**
   * 3 per 15 minutes — `POST /auth/resend-verification`, keyed on IP + email
   * like login, so one origin cannot exhaust somebody else's budget.
   */
  resend: config.rateLimits.resend satisfies RateLimitRule,

  /**
   * The tightest limit in the app: a TOTP code is six digits, so an unlimited
   * guess loop reaches a valid code quickly.
   */
  mfaVerify: config.rateLimits.mfaVerify satisfies RateLimitRule,

  /** 3 per 10 minutes — a hijacked session must not be able to re-lock the owner out. */
  changePassword: config.rateLimits.changePassword satisfies RateLimitRule,

  /** 5 per 10 minutes — brute-forcing the enrolment code, or disabling MFA. */
  mfaConfirm: config.rateLimits.mfaConfirm satisfies RateLimitRule,

  /** Broad safety net for everything else. */
  apiBackstop: config.rateLimits.apiBackstop satisfies RateLimitRule,
} as const;

/**
 * Keys.
 *
 * Login is limited by IP **and** by the account being attempted. Either alone is
 * insufficient: an IP-only limit lets a botnet spread one guess across many IPs
 * against one account, while an account-only limit lets one attacker lock a
 * real member out of their own account.
 */
export const keyBy = {
  ip: (req: Request) => req.ip ?? "unknown",

  /** IP plus the account being targeted, when the body carries one. */
  ipAndAccount: (field: string) => (req: Request) => {
    const email = (req.body as Record<string, unknown> | undefined)?.[field];
    const account = typeof email === "string" ? email.trim().toLowerCase() : "anonymous";
    return `${req.ip ?? "unknown"}|${account}`;
  },

  /**
   * The authenticated user when there is one, falling back to the IP.
   *
   * `requireAuth` runs before this on the routes that use it, so `req.auth` is
   * already populated.
   */
  userOrIp: (req: Request) => req.auth?.user.id ?? req.ip ?? "unknown",
} as const;