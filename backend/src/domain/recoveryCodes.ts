import { randomInt } from "node:crypto";

import { safeEqual } from "./crypto";
import { hashPassword, verifyPassword } from "./passwords";

/**
 * Recovery codes — the "I lost my phone" path.
 *
 * When a member enrols in MFA they get a one-time list of codes. Each works
 * exactly once, which is why they can be stored the same way passwords are.
 *
 * ## What the server stores
 * Only scrypt hashes, never the codes themselves — exactly like a password:
 *
 * ```
 *   shown once to the member:  X7K2M-9QHTB
 *   stored on the server:      scrypt$salt$hash   (no way to read it back)
 * ```
 *
 * ## Verifying one
 * Recovery codes are short and drawn from a small alphabet, so a fast hash would
 * be brute-forceable even with scrypt's cost. Verification therefore walks the
 * stored hashes and checks each one in constant time. The list is short (ten)
 * and consumed once, so this stays fast while staying safe.
 */

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // No I/O/0/1 — misread when transcribed.
const GROUPS = 2;
const GROUP_LENGTH = 5;
const DEFAULT_COUNT = 10;

/** What we persist for one code. */
export interface StoredRecoveryCode {
  /** scrypt hash — the plaintext is shown once and never stored. */
  hash: string;
  /** Cleared when the code is spent, which is how single-use is enforced. */
  usedAt?: string;
}

function randomGroup(): string {
  let out = "";
  for (let i = 0; i < GROUP_LENGTH; i += 1) {
    out += ALPHABET[randomInt(ALPHABET.length)];
  }
  return out;
}

/** Normalises input so `x7k2m 9qhtb` still matches a stored `X7K2M-9QHTB`. */
export function normalizeRecoveryCode(input: string): string {
  const clean = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (clean.length !== GROUPS * GROUP_LENGTH) return "";
  const parts: string[] = [];
  for (let i = 0; i < GROUPS; i += 1) {
    parts.push(clean.slice(i * GROUP_LENGTH, (i + 1) * GROUP_LENGTH));
  }
  return parts.join("-");
}

/** Creates the full set. Returned in plaintext — show it once, then forget it. */
export function generateRecoveryCodes(count = DEFAULT_COUNT): {
  codes: string[];
  stored: StoredRecoveryCode[];
} {
  const codes: string[] = [];
  const stored: StoredRecoveryCode[] = [];

  for (let i = 0; i < count; i += 1) {
    const plain = Array.from({ length: GROUPS }, randomGroup).join("-");
    codes.push(plain);
    stored.push({ hash: hashPassword(plain) });
  }

  return { codes, stored };
}

/**
 * Checks a submitted code against the stored list and marks it used.
 *
 * @returns the updated list, or `undefined` when nothing matched.
 */
export function consumeRecoveryCode(
  submitted: string,
  stored: StoredRecoveryCode[],
  now: string,
): StoredRecoveryCode[] | undefined {
  const candidate = normalizeRecoveryCode(submitted);
  if (!candidate) return undefined;

  for (let i = 0; i < stored.length; i += 1) {
    const entry = stored[i];
    if (entry.usedAt) continue;

    // `verifyPassword` compares in constant time for us.
    if (verifyPassword(candidate, entry.hash)) {
      const next = stored.map((item, index) =>
        index === i ? { ...item, usedAt: now } : { ...item },
      );
      return next;
    }
  }
  return undefined;
}

/** How many unused codes remain — drives the "low on codes" warning. */
export function remainingRecoveryCodes(stored: StoredRecoveryCode[]): number {
  return stored.filter((entry) => !entry.usedAt).length;
}

/** True when the member has burned through most of their codes. */
export function shouldWarnLowOnCodes(stored: StoredRecoveryCode[]): boolean {
  return remainingRecoveryCodes(stored) <= 2;
}

/** Exported for tests: verifies two codes match without spending either. */
export function codesMatch(a: string, b: string): boolean {
  return safeEqual(normalizeRecoveryCode(a), normalizeRecoveryCode(b));
}