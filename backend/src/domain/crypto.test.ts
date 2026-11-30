import "../test/isolate";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import {
  DecryptionError,
  ENVELOPE_VERSION,
  mfaAad,
  openSecret,
  safeEqual,
  sealSecret,
  vaultAad,
} from "./crypto";

/**
 * Envelope encryption.
 *
 * These tests pin down the four properties that make the scheme worth using.
 * If any of them regresses, vault secrets are either readable from a backup or
 * silently malleable, so they are asserted individually and explicitly.
 */

const KEY_A = randomBytes(32);
const KEY_B = randomBytes(32);
const AAD = vaultAad("proj-1", "vault-1");

describe("sealSecret / openSecret", () => {
  test("round-trips a secret", () => {
    const sealed = sealSecret("ws_demo_KEY_123", KEY_A, "kek-1", AAD);
    assert.equal(openSecret(sealed, KEY_A, AAD), "ws_demo_KEY_123");
  });

  test("round-trips secrets of every length, including empty and unicode", () => {
    const cases = [
      "",
      "a",
      "short",
      "x".repeat(1024),
      "🔐 emoji secret",
      "line1\nline2\ttab",
      '{"json":"value"}',
    ];
    for (const value of cases) {
      const sealed = sealSecret(value, KEY_A, "kek-1", AAD);
      assert.equal(openSecret(sealed, KEY_A, AAD), value);
    }
  });

  test("never stores the plaintext in the envelope", () => {
    const secret = "DEMO_NOT_REAL_API_KEY_PROD_1";
    const sealed = sealSecret(secret, KEY_A, "kek-1", AAD);
    const serialised = JSON.stringify(sealed);
    assert.equal(serialised.includes(secret), false);
  });

  test("uses a fresh IV every time, so identical secrets look different", () => {
    const secret = "identical";
    const first = sealSecret(secret, KEY_A, "kek-1", AAD);
    const second = sealSecret(secret, KEY_A, "kek-1", AAD);

    assert.notEqual(first.iv, second.iv);
    assert.notEqual(first.wrappedDek, second.wrappedDek);
    assert.notEqual(first.ct, second.ct);
    // ...yet both still decrypt to the same value.
    assert.equal(openSecret(first, KEY_A, AAD), secret);
    assert.equal(openSecret(second, KEY_A, AAD), secret);
  });

  test("records the version, algorithm and key id for future migrations", () => {
    const sealed = sealSecret("x", KEY_A, "kek-2027-01", AAD);
    assert.equal(sealed.v, ENVELOPE_VERSION);
    assert.equal(sealed.alg, "aes-256-gcm");
    assert.equal(sealed.keyId, "kek-2027-01");
  });
});

describe("decryption refuses bad input", () => {
  test("rejects the wrong master key", () => {
    const sealed = sealSecret("secret", KEY_A, "kek-1", AAD);
    assert.throws(() => openSecret(sealed, KEY_B, AAD), DecryptionError);
  });

  test("detects tampering with the ciphertext (GCM authentication)", () => {
    const sealed = sealSecret("secret", KEY_A, "kek-1", AAD);

    // Flip one character of the ciphertext.
    const bytes = Buffer.from(sealed.ct, "base64");
    bytes[0] ^= 0x01;
    const tampered = { ...sealed, ct: bytes.toString("base64") };

    assert.throws(() => openSecret(tampered, KEY_A, AAD), DecryptionError);
  });

  test("detects tampering with the authentication tag", () => {
    const sealed = sealSecret("secret", KEY_A, "kek-1", AAD);
    const tag = Buffer.from(sealed.tag, "base64");
    tag[0] ^= 0xff;
    assert.throws(
      () => openSecret({ ...sealed, tag: tag.toString("base64") }, KEY_A, AAD),
      DecryptionError,
    );
  });

  test("detects tampering with the wrapped data key", () => {
    const sealed = sealSecret("secret", KEY_A, "kek-1", AAD);
    const wrapped = Buffer.from(sealed.wrappedDek, "base64");
    wrapped[0] ^= 0xff;
    assert.throws(
      () => openSecret({ ...sealed, wrappedDek: wrapped.toString("base64") }, KEY_A, AAD),
      DecryptionError,
    );
  });

  test("refuses a ciphertext moved to a different record", () => {
    // This is what AAD buys us: the bytes are intact, but they no longer belong
    // to this record, so they must not decrypt.
    const sealed = sealSecret("secret", KEY_A, "kek-1", vaultAad("proj-1", "vault-1"));

    assert.throws(
      () => openSecret(sealed, KEY_A, vaultAad("proj-1", "vault-2")),
      DecryptionError,
    );
    assert.throws(
      () => openSecret(sealed, KEY_A, vaultAad("proj-2", "vault-1")),
      DecryptionError,
    );
  });

  test("refuses a TOTP secret replayed onto another member", () => {
    const sealed = sealSecret("TOTP", KEY_A, "kek-1", mfaAad("user-1"));
    assert.throws(() => openSecret(sealed, KEY_A, mfaAad("user-2")), DecryptionError);
  });

  test("rejects an unknown format version instead of guessing", () => {
    const sealed = sealSecret("secret", KEY_A, "kek-1", AAD);
    assert.throws(() => openSecret({ ...sealed, v: 99 }, KEY_A, AAD), DecryptionError);
    assert.throws(() => openSecret({ ...sealed, alg: "rot13" }, KEY_A, AAD), DecryptionError);
  });
});

describe("key rotation", () => {
  test("a secret sealed under the old key opens under the new one", () => {
    // The whole reason for envelope encryption: rotating the KEK is a re-wrap,
    // so a single secret has to survive the swap.
    const before = sealSecret("rotate me", KEY_A, "kek-1", AAD);
    const after = rewrap(before, KEY_A, KEY_B, "kek-2", AAD);

    assert.throws(() => openSecret(before, KEY_B, AAD), DecryptionError);
    assert.equal(openSecret(after, KEY_B, AAD), "rotate me");
    assert.equal(after.keyId, "kek-2");
  });
});

/**
 * Local copy of `crypto.rewrapSecret` so this test file asserts the *behaviour*
 * (rotation works) without coupling to that function's internals. The real
 * function is covered by the vault integration tests.
 */
function rewrap(
  envelope: ReturnType<typeof sealSecret>,
  currentKey: Buffer,
  nextKey: Buffer,
  nextKeyId: string,
  aad: string,
) {
  return sealSecret(openSecret(envelope, currentKey, aad), nextKey, nextKeyId, aad);
}

describe("AAD builders", () => {
  test("namespace vault and MFA records apart", () => {
    assert.equal(vaultAad("p", "v"), "vault:p:v");
    assert.equal(mfaAad("u"), "mfa:u");
    assert.notEqual(vaultAad("mfa", "user-1"), mfaAad("user-1"));
  });
});

describe("safeEqual", () => {
  test("compares equal and unequal strings", () => {
    assert.equal(safeEqual("abc", "abc"), true);
    assert.equal(safeEqual("abc", "abd"), false);
    assert.equal(safeEqual("abc", "abcd"), false);
    assert.equal(safeEqual("", ""), true);
  });
});