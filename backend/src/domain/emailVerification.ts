import { createHash } from "node:crypto";

import { newToken } from "./ids";

/**
 * Email-activation tokens (signup plan §7).
 *
 * Pure functions only — no store, no mail, no clock: every "now" is passed in
 * so expiry is testable without waiting. The service layer does the storing
 * (`email_verification_tokens`), the lookup and the response mapping.
 *
 * The token discipline is deliberately identical to session tokens, because
 * the failure mode is identical: a leaked datastore must not yield a usable
 * credential.
 *
 *  1. **32 random bytes**, hex — unguessable.
 *  2. **Only the SHA-256 is stored** — an activation link works exactly once
 *     from exactly one place (the email), never from a database dump.
 *  3. **Single-use** — `usedAt` is set on success; a replay is rejected.
 *  4. **Time-boxed** — `expiresAt` is enforced in code *and* indexed with a
 *     TTL so expired rows clean themselves up.
 */

/** How long an activation link stays valid. */
export const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/** Mint a fresh activation token: 32 random bytes as hex (64 characters). */
export function generateVerificationToken(): string {
  return newToken();
}

/**
 * The value actually stored — `sha256(token)` in hex.
 *
 * Same primitive as session-token hashing (`services/auth.ts`), so a datastore
 * dump gives an attacker nothing usable for either flow.
 */
export function hashVerificationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** When a token minted at `now` stops working. */
export function verificationTokenExpiry(now: Date): Date {
  return new Date(now.getTime() + VERIFICATION_TOKEN_TTL_MS);
}

/**
 * The stored facts a validity check needs — kept structural so this module
 * never imports the store (domain stays dependency-free, the store keeps
 * depending on it, not the other way round).
 */
export interface VerificationTokenState {
  /** ISO string (file mode) or Date (after a Mongo read) — both parse. */
  expiresAt: string | Date;
  /** Present once the token has been spent. */
  usedAt?: string | Date;
}

/**
 * Is this token still spendable at `now`?
 *
 * Unknown tokens never reach this (the service finds the row by hash first);
 * here we answer only "expired?" and "already used?". Both rejections are
 * silent about *which* check failed — the caller replies with one generic
 * "link invalid or expired" so the response cannot be used as an oracle.
 */
export function isVerificationTokenUsable(
  state: VerificationTokenState,
  now: Date,
): boolean {
  if (state.usedAt !== undefined) return false;
  return new Date(state.expiresAt).getTime() > now.getTime();
}
