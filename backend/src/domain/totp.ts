import { createHmac, randomBytes } from "node:crypto";

import { safeEqual } from "./crypto";
import { config } from "../config";

/**
 * TOTP (RFC 6238) — the algorithm behind every "authenticator app".
 *
 * ## What actually happens
 * Your phone and the server share one secret. Both then agree on a shared secret
 * and repeatedly derive a 6-digit number:
 *
 * ```
 *   time ──► floor(now / 30s) ──► counter   (a big number, changes every 30s)
 *   secret ─┐
 *           ├─► HMAC-SHA1 ──► truncate & mod 1e6 ──► "123456"
 *   counter ─┘
 * ```
 *
 * Because both sides use the same secret and (roughly) the same clock, the
 * numbers match for the life of that 30-second window.
 *
 * The counter is the part people find surprising: it means the number is derived
 * from *time*, so both devices only need to agree on the clock — no network call.
 *
 * ## Clock drift
 * Phones are not perfect clocks, so `verifyTotp` accepts codes from the
 * neighbouring windows too. That is what `TOTP_DRIFT_STEPS` controls.
 *
 * Base32 (not hex/base64) is used for the shared secret because it is
 * case-insensitive and survives being read aloud or retyped — the encoding every
 * authenticator app expects.
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
const DIGITS = 6;
const SECRET_BYTES = 20; // 160 bits, per RFC 4226 guidance
const ALGORITHM = "sha1"; // RFC 6238 defines sha1; it is a MAC, not a hash choice

/* ------------------------------------------------------------- base32 -- */

/** Encodes bytes as unpadded base32 (what authenticator apps expect). */
export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/** Reverse of `base32Encode`. Tolerates spaces and lowercase from manual entry. */
export function base32Decode(encoded: string): Buffer {
  const clean = encoded.toUpperCase().replace(/[\s-]/g, "");
  const bytes: number[] = [];

  let bits = 0;
  let value = 0;

  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) {
      throw new Error("Secret contains characters outside the base32 alphabet.");
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/* --------------------------------------------------------------- TOTP -- */

/** Creates a new shared secret for a member to store in their app. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(SECRET_BYTES));
}

/** The number of 30-second windows since the Unix epoch. */
export function totpCounter(at: number): number {
  return Math.floor(at / 1000 / STEP_SECONDS);
}

/** Derives the 6-digit code for one specific counter value. */
export function totpCodeForCounter(secret: string, counter: number): string {
  // 8-byte big-endian counter, per RFC 4226.
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));

  const digest = createHmac(ALGORITHM, base32Decode(secret))
    .update(counterBuffer)
    .digest();

  // "Dynamic truncation": the low nibble of the last byte says which 4-byte
  // window of the digest to use.
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

/** The code valid right now. Used by tests and the smoke script. */
export function currentTotpCode(secret: string, at = Date.now()): string {
  return totpCodeForCounter(secret, totpCounter(at));
}

/**
 * Checks a submitted code against a small window of neighbouring counters.
 *
 * Window of 1 means "now, 30s ago, 30s ahead" — enough for ordinary clock skew
 * without meaningfully widening the attack surface.
 */
export function verifyTotp(
  secret: string,
  code: string,
  at = Date.now(),
  driftSteps = config.totpDriftSteps,
): boolean {
  const submitted = code.trim();
  if (!/^\d{6}$/.test(submitted)) return false;

  const center = totpCounter(at);
  for (let step = -driftSteps; step <= driftSteps; step += 1) {
    if (safeEqual(submitted, totpCodeForCounter(secret, center + step))) {
      return true;
    }
  }
  return false;
}

/**
 * The `otpauth://` URL an authenticator app consumes.
 *
 * This is what a QR code would encode. We return the URL rather than an image so
 * the app needs no QR dependency — a member can paste it or type the secret.
 */
export function totpProvisioningUrl(secret: string, account: string, issuer = "WorkSphere"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}