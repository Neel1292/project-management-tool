import { createHash } from "node:crypto";

import type {
  MfaPolicy,
  OrgSecuritySettings,
  User,
  UserSecurityProfile,
} from "@frontend/lib/types";
import { newId, newToken, nowIso } from "../domain/ids";
import { badRequest, forbidden, unauthorized } from "../http/errors";
import {
  consumeRecoveryCode,
  generateRecoveryCodes,
  normalizeRecoveryCode,
  remainingRecoveryCodes,
  shouldWarnLowOnCodes,
} from "../domain/recoveryCodes";
import {
  generateTotpSecret,
  totpProvisioningUrl,
  verifyTotp,
} from "../domain/totp";
import { openMfaSecret, sealMfaSecret } from "../database/payloads";
import type { MfaEnrollment } from "../database/types";
import { getOrgSecuritySettings } from "../database/repositories/appConfig";
import * as usersRepo from "../database/repositories/users";
import * as audit from "./audit";

/**
 * Multi-factor authentication (Phase 22).
 *
 * ## The two-step sign-in
 *
 * ```
 *   POST /auth/login
 *        │  password checked
 *        ▼
 *   ┌── MFA required for this member? ─── no ──► issue session, done
 *   │ yes
 *   ▼
 *   return a short-lived challenge token   (NOT a session)
 *        │
 *        ▼
 *   POST /auth/mfa/verify   { challengeToken, code }
 *        │  code is a TOTP digit OR a recovery code
 *        ▼
 *   issue the real session
 * ```
 *
 * The password step never returns a usable session on its own, so an attacker who
 * only steals the password still cannot get in.
 *
 * ## Three policy values, three behaviours
 *
 * | `mfaPolicy` | Behaviour |
 * |---|---|
 * | `off`       | Second factor never demanded. Enrolment still allowed. |
 * | `optional`  | Enrolled members are challenged; others sign in normally. |
 * | `required`  | Everyone must enrol and be challenged. |
 *
 * ## Why challenges are in memory
 * A challenge is worth a password for about five minutes. Keeping it in a
 * process-level `Map` means it is never written to disk and disappears on
 * restart — which is exactly the behaviour we want. Only the *enrolment*
 * (the encrypted TOTP secret and the recovery codes) is persisted — it lives
 * on the user document, so every function that reads or writes it is `async`.
 */

/** How long a password-verified challenge stays usable. */
const CHALLENGE_TTL_MINUTES = 5;
/** Wrong codes allowed before the challenge is burned. */
const MAX_CHALLENGE_ATTEMPTS = 5;

interface MfaChallenge {
  id: string;
  userId: string;
  /** SHA-256 of the challenge token — the token itself is never stored. */
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  attempts: number;
  userAgent?: string;
  ipMasked?: string;
}

/** In-memory and intentionally ephemeral. See the note above. */
const challenges = new Map<string, MfaChallenge>();

/* ----------------------------------------------------------- challenges -- */

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const sha256 = hashToken;

/**
 * Creates a challenge after a correct password.
 *
 * Returns the token the client must echo back in the second step.
 */
export function createChallenge(
  user: User,
  meta: { userAgent?: string; ip?: string },
): { challengeToken: string; expiresAt: string } {
  const token = newToken();
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + CHALLENGE_TTL_MINUTES * 60_000,
  ).toISOString();

  // Opportunistically drop anything that has already expired.
  const nowMs = now.getTime();
  for (const [key, entry] of challenges) {
    if (new Date(entry.expiresAt).getTime() <= nowMs) challenges.delete(key);
  }

  challenges.set(sha256(token), {
    id: newId("mfa"),
    userId: user.id,
    tokenHash: sha256(token),
    createdAt: now.toISOString(),
    expiresAt,
    attempts: 0,
    userAgent: meta.userAgent?.slice(0, 200),
    ipMasked: meta.ip,
  });

  return { challengeToken: token, expiresAt };
}

function takeChallenge(token: string): MfaChallenge {
  const key = sha256(token);
  const challenge = challenges.get(key);
  if (!challenge) {
    throw unauthorized("This sign-in step has expired. Start again.");
  }
  if (new Date(challenge.expiresAt).getTime() <= Date.now()) {
    challenges.delete(key);
    throw unauthorized("This sign-in step has expired. Start again.");
  }
  return challenge;
}

function burnChallenge(token: string): void {
  challenges.delete(sha256(token));
}

/* ------------------------------------------------------------- enrolment -- */

/** The encrypted TOTP secret for a member, or null if not enrolled. */
async function enrollmentFor(userId: string): Promise<MfaEnrollment | null> {
  return usersRepo.getMfa(userId);
}

/** Decrypts the stored TOTP secret. The only place it is ever read back. */
function totpSecretFor(enrollment: MfaEnrollment): string {
  return openMfaSecret(enrollment.secret, enrollment.userId);
}

/**
 * Starts enrolment.
 *
 * The secret is generated and stored immediately (encrypted), but `active` stays
 * false until the member proves the app works. That makes this safe to abandon
 * half-way: an unconfirmed secret enforces nothing.
 */
export async function beginEnrollment(user: User): Promise<{
  secret: string;
  provisioningUrl: string;
}> {
  const secret = generateTotpSecret();

  await usersRepo.setMfa(user.id, {
    userId: user.id,
    secret: sealMfaSecret(user.id, secret),
    active: false,
    recoveryCodes: [],
  });

  return {
    secret,
    provisioningUrl: totpProvisioningUrl(secret, user.email),
  };
}

/**
 * Confirms enrolment with a live code and issues fresh recovery codes.
 *
 * @returns the recovery codes in plaintext — shown once, never stored.
 */
export async function confirmEnrollment(
  user: User,
  code: string,
): Promise<{ recoveryCodes: string[] }> {
  const enrollment = await enrollmentFor(user.id);
  if (!enrollment) {
    throw badRequest("Start setting up your authenticator first.");
  }

  const secret = totpSecretFor(enrollment);
  if (!verifyTotp(secret, code)) {
    throw badRequest("That code is not valid. Check your authenticator and try again.");
  }

  const { codes, stored } = generateRecoveryCodes();

  await usersRepo.setMfa(user.id, {
    ...enrollment,
    active: true,
    enrolledAt: nowIso(),
    lastUsedAt: nowIso(),
    recoveryCodes: stored,
  });

  await audit.record({
    userId: user.id,
    action: "settings.updated",
    summary: `${user.name} enabled multi-factor authentication`,
    resourceType: "user",
    resourceId: user.id,
    resourceLabel: user.email,
  });

  return { recoveryCodes: codes };
}

/** Turns MFA off. Requires a current code so a hijacked session cannot do it. */
export async function disable(user: User, code: string): Promise<void> {
  const enrollment = await enrollmentFor(user.id);
  if (!enrollment?.active) return;

  const checked = await verifySecondFactor(enrollment, code);
  if (!checked) {
    throw forbidden("Enter a valid code to turn off multi-factor authentication.");
  }

  // `null` removes the embedded enrolment from the user document.
  await usersRepo.setMfa(user.id, null);

  await audit.record({
    userId: user.id,
    action: "settings.updated",
    summary: `${user.name} disabled multi-factor authentication`,
    resourceType: "user",
    resourceId: user.id,
    resourceLabel: user.email,
  });
}

/** Issues a new set of recovery codes, invalidating the old ones. */
export async function regenerateRecoveryCodes(
  user: User,
  code: string,
): Promise<{ recoveryCodes: string[] }> {
  const enrollment = await enrollmentFor(user.id);
  if (!enrollment?.active) {
    throw badRequest("Multi-factor authentication is not enabled.");
  }
  const checked = await verifySecondFactor(enrollment, code);
  if (!checked) {
    throw forbidden("Enter a valid code to generate new recovery codes.");
  }

  const { codes, stored } = generateRecoveryCodes();
  await usersRepo.setMfa(user.id, { ...checked, recoveryCodes: stored });

  return { recoveryCodes: codes };
}

/* ---------------------------------------------------------- verification -- */

/**
 * Checks a submitted second factor against an enrolment.
 *
 * A 6-digit string is treated as a TOTP code; anything else is treated as a
 * recovery code. That keeps the sign-in form to a single field.
 *
 * Returns the enrolment the caller must persist (a recovery code that was
 * spent comes back with `recoveryCodes` already rotated), or `null` when the
 * code was wrong. Returning the new value rather than writing it here keeps
 * every caller's single write authoritative — two separate writes could not
 * both win.
 */
async function verifySecondFactor(
  enrollment: MfaEnrollment,
  code: string,
): Promise<MfaEnrollment | null> {
  const submitted = code.trim();
  if (/^\d{6}$/.test(submitted)) {
    return verifyTotp(totpSecretFor(enrollment), submitted) ? enrollment : null;
  }

  const next = consumeRecoveryCode(submitted, enrollment.recoveryCodes, nowIso());
  if (!next) return null;

  return { ...enrollment, recoveryCodes: next };
}

export interface MfaVerification {
  user: User;
  /** Which factor was used — recorded so the audit trail can show it. */
  method: "totp" | "recovery";
}

/**
 * Completes the second step of sign-in.
 *
 * Consumes the challenge either way, and burns it after too many wrong guesses so
 * a leaked challenge cannot be brute-forced.
 */
export async function verifyChallenge(
  challengeToken: string,
  code: string,
): Promise<MfaVerification> {
  const challenge = takeChallenge(challengeToken);
  const user = await usersRepo.getUserById(challenge.userId);
  if (!user) {
    burnChallenge(challengeToken);
    throw unauthorized("This sign-in step has expired. Start again.");
  }

  const enrollment = await enrollmentFor(user.id);
  if (!enrollment?.active) {
    // Enrolment was revoked between the two steps.
    burnChallenge(challengeToken);
    throw unauthorized("This sign-in step has expired. Start again.");
  }

  const isTotp = /^\d{6}$/.test(code.trim());
  const checked = await verifySecondFactor(enrollment, code);

  if (!checked) {
    challenge.attempts += 1;
    if (challenge.attempts >= MAX_CHALLENGE_ATTEMPTS) {
      burnChallenge(challengeToken);
      throw unauthorized("Too many incorrect codes. Sign in again.");
    }
    throw unauthorized("That code is not valid.");
  }

  burnChallenge(challengeToken);

  // One write carrying both facts: a spent recovery code (if that is what was
  // used) *and* the new `lastUsedAt`.
  await usersRepo.setMfa(user.id, { ...checked, lastUsedAt: nowIso() });

  await audit.record({
    userId: user.id,
    action: "login.success",
    summary: `${user.name} completed two-factor sign-in`,
    resourceType: "session",
    resourceId: challenge.id,
    resourceLabel: user.email,
    metadata: { factor: isTotp ? "totp" : "recovery_code" },
  });

  return { user, method: isTotp ? "totp" : "recovery" };
}

/* ---------------------------------------------------------------- policy -- */

/**
 * Does this member have to pass a second factor right now?
 *
 * Reads the enrolment from the user document, so a member who just enrolled
 * (or just turned MFA off) is judged on the live state rather than a copy.
 */
export async function secondFactorRequired(
  user: User,
  settings: OrgSecuritySettings,
): Promise<boolean> {
  if (settings.mfaPolicy !== "optional") {
    // `required` and `off` do not depend on enrolment.
    return settings.mfaPolicy === "required";
  }
  const enrollment = await enrollmentFor(user.id);
  return enrollment?.active === true;
}

/**
 * Explains why sign-in stopped, so the UI can say something useful.
 *
 * `required` + not enrolled is the awkward case: we must not let them in, but we
 * must also not strand them. The answer is that they enrol before they can use
 * the product.
 */
export async function unmetPolicyReason(
  user: User,
  settings: OrgSecuritySettings,
): Promise<"not-enrolled" | null> {
  if (settings.mfaPolicy !== "required") return null;
  const enrollment = await enrollmentFor(user.id);
  return enrollment?.active ? null : "not-enrolled";
}

/* --------------------------------------------------------------- profile -- */

/** The shape `/settings/profile` renders. */
export interface MfaStatus {
  enabled: boolean;
  enrolledAt?: string;
  lastUsedAt?: string;
  recoveryCodesRemaining: number;
  lowOnCodes: boolean;
  policy: MfaPolicy;
}

export async function statusFor(user: User): Promise<MfaStatus> {
  const [enrollment, storedProfile, settings] = await Promise.all([
    enrollmentFor(user.id),
    usersRepo.getSecurityProfile(user.id),
    getOrgSecuritySettings(),
  ]);
  const active = enrollment?.active === true;

  const profile: UserSecurityProfile = (storedProfile as unknown as UserSecurityProfile) ?? {
    userId: user.id,
    mfaEnabled: false,
    passwordLastChangedAt: nowIso(),
    recoveryCodesRemaining: 0,
  };

  return {
    enabled: active,
    enrolledAt: enrollment?.enrolledAt,
    lastUsedAt: enrollment?.lastUsedAt,
    recoveryCodesRemaining: active
      ? remainingRecoveryCodes(enrollment.recoveryCodes)
      : profile.recoveryCodesRemaining,
    lowOnCodes: active && shouldWarnLowOnCodes(enrollment.recoveryCodes),
    policy: settings.mfaPolicy,
  };
}

export { normalizeRecoveryCode };
