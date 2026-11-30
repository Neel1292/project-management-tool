import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

import type { OrgSecuritySettings } from "@frontend/lib/types";

/**
 * scrypt work factors.
 *
 * scrypt is deliberately slow — that is what makes a stolen hash expensive to
 * attack. But it also means a unit test that hashes a dozen passwords takes tens
 * of seconds, which is a poor trade for tests that are really checking *logic*.
 *
 * So the cost lives in one place, and tests may lower it through
 * `setScryptCostForTesting`. Production never can: the override refuses to
 * activate when `NODE_ENV=production`, and the default is asserted by
 * `recoveryCodes.test.ts` so nobody can quietly ship weak parameters.
 */
export interface ScryptCost {
  N: number;
  r: number;
  p: number;
  keyLength: number;
}

/** OWASP-recommended interactive-login parameters (N=2^14, r=8, p=1). */
export const PRODUCTION_SCRYPT_COST: ScryptCost = {
  N: 16384,
  r: 8,
  p: 1,
  keyLength: 64,
};

let cost: ScryptCost = PRODUCTION_SCRYPT_COST;

/**
 * Test-only. Lowers the scrypt work factor so a suite runs in seconds.
 *
 * Pass `null` to restore the production cost. Refuses in production — a guard
 * rail against a stray override reaching a deployed environment.
 */
export function setScryptCostForTesting(override: Partial<ScryptCost> | null): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("setScryptCostForTesting must never run in production.");
  }
  cost = override ? { ...PRODUCTION_SCRYPT_COST, ...override } : PRODUCTION_SCRYPT_COST;
}

/** The cost currently in force. Exposed so tests can assert the default. */
export function scryptCostInUse(): ScryptCost {
  return { ...cost };
}

/** `scrypt$<saltHex>$<hashHex>` — the plaintext never leaves this module. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, cost.keyLength, {
    N: cost.N,
    r: cost.r,
    p: cost.p,
  });
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;

  const expected = Buffer.from(hashHex, "hex");
  if (expected.length !== cost.keyLength) return false;

  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), cost.keyLength, {
    N: cost.N,
    r: cost.r,
    p: cost.p,
  });
  return timingSafeEqual(expected, actual);
}

export interface PasswordPolicyResult {
  ok: boolean;
  message?: string;
}

/** Applies the organization password policy from `/settings/security`. */
export function checkPasswordPolicy(
  password: string,
  settings: OrgSecuritySettings,
): PasswordPolicyResult {
  if (password.length < settings.passwordMinLength) {
    return {
      ok: false,
      message: `Password must be at least ${settings.passwordMinLength} characters.`,
    };
  }
  if (password.length > 128) {
    return { ok: false, message: "Password must be at most 128 characters." };
  }
  if (settings.passwordRequireUppercase && !/[A-Z]/.test(password)) {
    return { ok: false, message: "Password must include an uppercase letter." };
  }
  if (settings.passwordRequireNumber && !/\d/.test(password)) {
    return { ok: false, message: "Password must include a number." };
  }
  if (settings.passwordRequireSymbol && !/[^A-Za-z0-9]/.test(password)) {
    return { ok: false, message: "Password must include a symbol." };
  }
  return { ok: true };
}