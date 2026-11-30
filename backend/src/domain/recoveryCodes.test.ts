import "../test/isolate";
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  codesMatch,
  consumeRecoveryCode,
  generateRecoveryCodes,
  normalizeRecoveryCode,
  remainingRecoveryCodes,
  shouldWarnLowOnCodes,
} from "./recoveryCodes";
import {
  checkPasswordPolicy,
  hashPassword,
  PRODUCTION_SCRYPT_COST,
  scryptCostInUse,
  setScryptCostForTesting,
  verifyPassword,
} from "./passwords";
import type { OrgSecuritySettings } from "@frontend/lib/types";

// Hashing is what these tests exercise most, and at full cost a dozen hashes
// takes ~30 seconds. The *logic* under test is the same at any cost; the cost
// itself is asserted in the scrypt cost block below.
setScryptCostForTesting({ N: 1024, keyLength: 16 });

describe("scrypt cost", () => {
  test("production defaults are the strong ones", () => {
    // Guards against the test override above leaking into a deployed default.
    assert.deepEqual(PRODUCTION_SCRYPT_COST, { N: 16384, r: 8, p: 1, keyLength: 64 });
    setScryptCostForTesting(null);
    assert.deepEqual(scryptCostInUse(), PRODUCTION_SCRYPT_COST);
    setScryptCostForTesting({ N: 1024, keyLength: 16 });
  });

  test("the test override cannot run in production", () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      assert.throws(() => setScryptCostForTesting({ N: 1024 }), /never run in production/);
    } finally {
      process.env.NODE_ENV = original;
    }
  });
});

describe("recovery codes", () => {
  test("issues ten codes by default", () => {
    const { codes, stored } = generateRecoveryCodes();
    assert.equal(codes.length, 10);
    assert.equal(stored.length, 10);
  });

  test("never stores the plaintext — only a scrypt hash", () => {
    const { codes, stored } = generateRecoveryCodes();
    const serialised = JSON.stringify(stored);

    for (const code of codes) {
      assert.equal(serialised.includes(code), false);
      assert.equal(serialised.includes(code.replace("-", "")), false);
    }
    for (const entry of stored) {
      assert.match(entry.hash, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
      assert.equal(entry.usedAt, undefined);
    }
  });

  test("uses an alphabet without easily-confused characters", () => {
    const { codes } = generateRecoveryCodes(200);
    const joined = codes.join("");
    // I, O, 0 and 1 are omitted so a hand-written code cannot be misread.
    assert.equal(/[IO01]/.test(joined), false);
  });

  test("does not repeat codes within a set", () => {
    const { codes } = generateRecoveryCodes();
    assert.equal(new Set(codes).size, codes.length);
  });

  test("normalises how a member might type a code", () => {
    const expected = "ABCDE-FGHIJ";
    assert.equal(normalizeRecoveryCode("ABCDE-FGHIJ"), expected);
    assert.equal(normalizeRecoveryCode("abcdefghij"), expected);
    assert.equal(normalizeRecoveryCode("abcde fg hij"), expected);
    assert.equal(normalizeRecoveryCode("  ABCDEFGHIJ  "), expected);
  });

  test("rejects input that cannot be a recovery code", () => {
    assert.equal(normalizeRecoveryCode(""), "");
    assert.equal(normalizeRecoveryCode("TOOSHORT"), "");
    assert.equal(normalizeRecoveryCode("WAYTOOLONGACODE"), "");
  });

  test("accepts a code once and spends it", () => {
    const { codes, stored } = generateRecoveryCodes();
    const now = "2026-10-14T00:00:00.000Z";

    const after = consumeRecoveryCode(codes[0], stored, now);
    assert.ok(after);
    assert.equal(remainingRecoveryCodes(after!), 9);
    assert.equal(after![0].usedAt, now);
  });

  test("refuses a code that was already spent", () => {
    const { codes, stored } = generateRecoveryCodes();
    const now = "2026-10-14T00:00:00.000Z";

    const first = consumeRecoveryCode(codes[0], stored, now);
    assert.ok(first);
    assert.equal(consumeRecoveryCode(codes[0], first!, "2026-10-14T00:01:00.000Z"), undefined);
  });

  test("refuses a code that was never issued", () => {
    const { stored } = generateRecoveryCodes();
    assert.equal(consumeRecoveryCode("ZZZZZ-ZZZZZ", stored, "2026-10-14T00:00:00.000Z"), undefined);
  });

  test("accepts a code typed with different casing and spacing", () => {
    const { codes, stored } = generateRecoveryCodes();
    const messy = codes[1].toLowerCase().replace("-", " ");
    const after = consumeRecoveryCode(messy, stored, "2026-10-14T00:00:00.000Z");
    assert.ok(after);
    assert.equal(remainingRecoveryCodes(after!), 9);
  });

  test("warns when only a couple of codes are left", () => {
    const { codes, stored } = generateRecoveryCodes();
    let remaining = stored;
    let now = 0;

    assert.equal(shouldWarnLowOnCodes(remaining), false);

    // Spend nine of them.
    for (let i = 0; i < 9; i += 1) {
      now += 1000;
      const next = consumeRecoveryCode(codes[i], remaining, `2026-10-14T00:00:0${now}.000Z`);
      assert.ok(next);
      remaining = next!;
    }
    assert.equal(shouldWarnLowOnCodes(remaining), true);
  });

  test("codesMatch compares normalised forms", () => {
    assert.equal(codesMatch("ABCDE-FGHIJ", "abcde fghij"), true);
    assert.equal(codesMatch("ABCDE-FGHIJ", "ABCDE-FGHIk"), false);
  });
});

describe("password hashing", () => {
  test("verifies a correct password and rejects a wrong one", () => {
    const hash = hashPassword("WorkSphere#2026dev");
    assert.equal(verifyPassword("WorkSphere#2026dev", hash), true);
    assert.equal(verifyPassword("worksphere#2026dev", hash), false);
    assert.equal(verifyPassword("", hash), false);
  });

  test("never stores the plaintext", () => {
    const hash = hashPassword("WorkSphere#2026dev");
    assert.equal(hash.includes("WorkSphere"), false);

    // Shape is `scrypt$<16-byte salt hex>$<keyLength hex>`.
    const hashHexLength = scryptCostInUse().keyLength * 2;
    assert.match(hash, new RegExp(`^scrypt\\$[0-9a-f]{32}\\$[0-9a-f]{${hashHexLength}}$`));
  });

  test("salts each hash, so identical passwords hash differently", () => {
    assert.notEqual(hashPassword("same"), hashPassword("same"));
  });

  test("rejects a malformed or empty stored hash instead of throwing", () => {
    for (const stored of ["", "nonsense", "scrypt$onlysalt", "bcrypt$a$b", "scrypt$$"]) {
      assert.equal(verifyPassword("anything", stored), false, `should reject ${JSON.stringify(stored)}`);
    }
  });
});

describe("password policy", () => {
  const strict: OrgSecuritySettings = {
    passwordMinLength: 12,
    passwordRequireUppercase: true,
    passwordRequireNumber: true,
    passwordRequireSymbol: true,
  } as OrgSecuritySettings;

  test("accepts a password meeting every rule", () => {
    assert.deepEqual(checkPasswordPolicy("WorkSphere#2026", strict), { ok: true });
  });

  test("enforces length", () => {
    const result = checkPasswordPolicy("Sh0rt#aaa", strict);
    assert.equal(result.ok, false);
    assert.match(result.message ?? "", /at least 12/);
  });

  test("enforces uppercase, number and symbol", () => {
    assert.equal(checkPasswordPolicy("worksphere#2026", strict).ok, false);
    assert.equal(checkPasswordPolicy("WorkSphereDev2026", strict).ok, false);
    assert.equal(checkPasswordPolicy("WorkSpheredevtwenty", strict).ok, false);
  });

  test("caps absurdly long input so scrypt is never handed a huge string", () => {
    const result = checkPasswordPolicy("a".repeat(500), strict);
    assert.equal(result.ok, false);
    assert.match(result.message ?? "", /at most 128/);
  });

  test("respects a relaxed policy", () => {
    const relaxed = { ...strict, passwordMinLength: 8 } as OrgSecuritySettings;
    assert.equal(checkPasswordPolicy("Sh0rt#aa", relaxed).ok, true);
  });
});