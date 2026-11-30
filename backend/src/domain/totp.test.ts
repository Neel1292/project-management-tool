import "../test/isolate";
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  base32Decode,
  base32Encode,
  currentTotpCode,
  generateTotpSecret,
  totpCounter,
  totpProvisioningUrl,
  verifyTotp,
} from "./totp";

/**
 * TOTP — RFC 6238.
 *
 * The most important tests here are the **published test vectors** from the RFC.
 * They pin our implementation to the standard rather than to itself, which is the
 * only way to be confident a member's real authenticator app will agree with us.
 */

/**
 * RFC 6238 Appendix B uses the ASCII secret "12345678901234567890".
 * The RFC prints 8-digit codes; TOTP is defined as those digits truncated to the
 * requested length, so the 6-digit code is simply the last six.
 */
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890", "ascii"));

describe("base32", () => {
  test("encodes the RFC 4226 examples", () => {
    assert.equal(base32Encode(Buffer.from("")), "");
    assert.equal(base32Encode(Buffer.from("f")), "MY");
    assert.equal(base32Encode(Buffer.from("fo")), "MZXQ");
    assert.equal(base32Encode(Buffer.from("foo")), "MZXW6");
    assert.equal(base32Encode(Buffer.from("foob")), "MZXW6YQ");
    assert.equal(base32Encode(Buffer.from("fooba")), "MZXW6YTB");
    assert.equal(base32Encode(Buffer.from("foobar")), "MZXW6YTBOI");
  });

  test("round-trips arbitrary bytes", () => {
    for (let length = 0; length < 40; length += 1) {
      const bytes = Buffer.from(
        Array.from({ length }, (_, i) => (i * 37 + length) % 256),
      );
      assert.deepEqual(base32Decode(base32Encode(bytes)), bytes);
    }
  });

  test("decoding tolerates how humans retype a secret", () => {
    // Authenticator apps display secrets in space-separated groups, and a
    // member typing one by hand will lowercase it or drop the spaces.
    const encoded = base32Encode(Buffer.from("foobarbaz"));
    assert.deepEqual(
      base32Decode(encoded.toLowerCase()),
      base32Decode(encoded.split("").join(" ")),
    );
  });

  test("rejects characters outside the alphabet", () => {
    assert.throws(() => base32Decode("NOT*BASE32"), /outside the base32 alphabet/);
  });
});

describe("TOTP published test vectors (RFC 6238, SHA-1)", () => {
  // [unix seconds, expected 6-digit code]
  const vectors: Array<[number, string]> = [
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
    [20000000000, "353130"],
  ];

  for (const [unixSeconds, expected] of vectors) {
    test(`T=${unixSeconds} → ${expected}`, () => {
      const at = unixSeconds * 1000;
      assert.equal(currentTotpCode(RFC_SECRET, at), expected);
    });
  }

  test("the counter is the number of 30-second windows since the epoch", () => {
    assert.equal(totpCounter(0), 0);
    assert.equal(totpCounter(29_999), 0);
    assert.equal(totpCounter(30_000), 1);
    assert.equal(totpCounter(59_999), 1);
    assert.equal(totpCounter(60_000), 2);
  });
});

describe("verifyTotp", () => {
  const secret = generateTotpSecret();
  const now = 1_700_000_000_000;

  test("accepts the current code", () => {
    assert.equal(verifyTotp(secret, currentTotpCode(secret, now), now), true);
  });

  test("accepts a code from an adjacent window, to absorb clock drift", () => {
    // A phone 30 seconds behind is normal; without this, real users get locked out.
    assert.equal(verifyTotp(secret, currentTotpCode(secret, now - 30_000), now), true);
    assert.equal(verifyTotp(secret, currentTotpCode(secret, now + 30_000), now), true);
  });

  test("rejects a code from beyond the allowed drift", () => {
    assert.equal(verifyTotp(secret, currentTotpCode(secret, now - 300_000), now), false);
  });

  test("rejects the wrong code", () => {
    const correct = currentTotpCode(secret, now);
    const wrong = correct === "000000" ? "111111" : "000000";
    assert.equal(verifyTotp(secret, wrong, now), false);
  });

  test("rejects anything that is not six digits", () => {
    for (const input of ["", "12345", "1234567", "abcdef", "12 34 56x", "  "]) {
      assert.equal(verifyTotp(secret, input, now), false, `should reject ${JSON.stringify(input)}`);
    }
  });

  test("tolerates surrounding whitespace from a paste", () => {
    const code = currentTotpCode(secret, now);
    assert.equal(verifyTotp(secret, `  ${code}\n`, now), true);
  });
});

describe("enrolment secret", () => {
  test("is 160 bits of base32, as authenticator apps expect", () => {
    const secret = generateTotpSecret();
    assert.equal(base32Decode(secret).length, 20);
    assert.match(secret, /^[A-Z2-7]+$/);
  });

  test("is different every time", () => {
    const secrets = new Set(Array.from({ length: 50 }, () => generateTotpSecret()));
    assert.equal(secrets.size, 50);
  });
});

describe("provisioning URL", () => {
  test("carries everything an authenticator app needs", () => {
    const secret = generateTotpSecret();
    const url = new URL(totpProvisioningUrl(secret, "alex@worksphere.io"));

    assert.equal(url.protocol, "otpauth:");
    assert.equal(url.host, "totp");
    // The label is `issuer:account` and is percent-encoded, per the Google
    // Authenticator key-uri format. Decoding must give back the plain label.
    assert.equal(decodeURIComponent(url.pathname), "/WorkSphere:alex@worksphere.io");
    assert.equal(url.searchParams.get("secret"), secret);
    assert.equal(url.searchParams.get("issuer"), "WorkSphere");
    assert.equal(url.searchParams.get("algorithm"), "SHA1");
    assert.equal(url.searchParams.get("digits"), "6");
    assert.equal(url.searchParams.get("period"), "30");
  });
});