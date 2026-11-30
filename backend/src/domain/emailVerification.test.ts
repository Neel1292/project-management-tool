import "../test/isolate";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  generateVerificationToken,
  hashVerificationToken,
  isVerificationTokenUsable,
  VERIFICATION_TOKEN_TTL_MS,
  verificationTokenExpiry,
} from "./emailVerification";

/**
 * Email-activation tokens (signup plan §5.3/§7/§11 case 10).
 *
 * The properties that make the token safe — unguessable, hash-only,
 * single-use, time-boxed — are asserted here as pure behaviour. Storing,
 * looking up and responding belong to the service and are tested there.
 */

const NOW = new Date("2026-01-01T00:00:00.000Z");

describe("token generation", () => {
  it("mints 32 random bytes as 64 hex characters", () => {
    assert.match(generateVerificationToken(), /^[0-9a-f]{64}$/);
  });

  it("mints a different token every time", () => {
    assert.notEqual(generateVerificationToken(), generateVerificationToken());
  });
});

describe("token hashing", () => {
  it("stores a sha256, never the token itself", () => {
    const token = generateVerificationToken();
    const hash = hashVerificationToken(token);

    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.notEqual(hash, token);
    assert.equal(hash.includes(token), false);
  });

  it("is deterministic — the same token hashes to the same value", () => {
    const token = generateVerificationToken();
    assert.equal(hashVerificationToken(token), hashVerificationToken(token));
  });

  it("produces a different hash for a different token", () => {
    assert.notEqual(
      hashVerificationToken(generateVerificationToken()),
      hashVerificationToken(generateVerificationToken()),
    );
  });
});

describe("expiry", () => {
  it("valid for 24 hours after minting", () => {
    assert.equal(VERIFICATION_TOKEN_TTL_MS, 24 * 60 * 60 * 1000);
    assert.equal(
      verificationTokenExpiry(NOW).toISOString(),
      "2026-01-02T00:00:00.000Z",
    );
  });
});

describe("isVerificationTokenUsable", () => {
  it("accepts a fresh, unexpired token", () => {
    assert.equal(
      isVerificationTokenUsable(
        { expiresAt: verificationTokenExpiry(NOW).toISOString() },
        NOW,
      ),
      true,
    );
  });

  it("rejects an expired token — expiry itself is not usable", () => {
    assert.equal(
      isVerificationTokenUsable({ expiresAt: NOW.toISOString() }, NOW),
      false,
      "a token that expires exactly now must already be spent",
    );
    assert.equal(
      isVerificationTokenUsable(
        { expiresAt: new Date(NOW.getTime() - 1).toISOString() },
        NOW,
      ),
      false,
    );
  });

  it("rejects a spent token even while unexpired", () => {
    assert.equal(
      isVerificationTokenUsable(
        {
          expiresAt: verificationTokenExpiry(NOW).toISOString(),
          usedAt: NOW.toISOString(),
        },
        NOW,
      ),
      false,
    );
  });

  it("reads Date objects too — the shape a Mongo read produces", () => {
    assert.equal(
      isVerificationTokenUsable({ expiresAt: verificationTokenExpiry(NOW) }, NOW),
      true,
    );
    assert.equal(
      isVerificationTokenUsable(
        { expiresAt: verificationTokenExpiry(NOW), usedAt: NOW },
        NOW,
      ),
      false,
    );
  });
});
