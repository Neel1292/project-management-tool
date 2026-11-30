import "../test/isolate";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { rawStorageText } from "../test/isolate";
import { startServer, type TestServer } from "../test/harness";
import { computeRequireEmailVerification, config } from "../config";
import {
  generateVerificationToken,
  hashVerificationToken,
  VERIFICATION_TOKEN_TTL_MS,
} from "../domain/emailVerification";
import { ApiError } from "../http/errors";
import { testSnapshot, expireTestVerificationToken, insertTestVerificationToken } from "../test/mongoAssertions";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import * as auth from "../services/auth";

/**
 * Email verification — signup plan §7.
 *
 * The promise under test: signup produces a **hashed, single-use, time-boxed**
 * activation link delivered through the console mailer; the raw token exists
 * only in that link; and the `REQUIRE_EMAIL_VERIFICATION` policy — decided in
 * config, enforced in `login()` — is what stands between an unverified account
 * and a session.
 *
 * The HTTP routes (`/verify-email`, `/resend-verification`) ship in Phase 7;
 * the service here is the enforcement point those routes will call, so the
 * token rules are proven now rather than at the end.
 */

let server: TestServer;

before(async () => {
  server = await startServer();
});

after(async () => {
  await server.close();
});

beforeEach(async () => {
  await server.reset();
});

/** Passphrase that satisfies the default policy (12+, upper, number, symbol). */
const STRONG = "Str0ng!Passw0rd";

function individual(overrides: Record<string, unknown> = {}) {
  return {
    accountType: "individual",
    name: "Ada Lovelace",
    email: `ada-${Math.random().toString(36).slice(2, 10)}@example.com`,
    password: STRONG,
    confirmPassword: STRONG,
    acceptTerms: true,
    ...overrides,
  };
}

/**
 * Sign up while capturing the default mailer's console output, and return the
 * raw activation token lifted out of the printed link.
 *
 * Capturing `console.info` around the request is deliberate: the phase gate is
 * that the *default* implementation prints a usable link in dev — a test-only
 * mailer would prove something else entirely.
 */
async function signUpAndGetLink(overrides: Record<string, unknown> = {}) {
  const body = individual(overrides);
  const printed: string[] = [];
  const originalInfo = console.info;
  console.info = (...args: unknown[]) => {
    printed.push(args.map(String).join(" "));
  };
  try {
    const response = await server.anonymous().raw("POST", "/auth/signup", body);
    assert.equal(response.status, 201, "setup: the signup itself must succeed");
  } finally {
    console.info = originalInfo;
  }

  const printedText = printed.join("\n");
  const match = printedText.match(/verify-email\?token=([0-9a-f]{64})/);
  assert.ok(
    match,
    `the default mailer must print an activation link to the console; got:\n${printedText || "(no console output)"}`,
  );
  return { body, token: match[1], printedText };
}

/** Run `run` with the activation policy flipped to `value`, then restore it. */
async function withRequireVerification(
  value: boolean,
  run: () => Promise<void>,
) {
  // `config` is `as const` — the cast is deliberate, scoped to this helper,
  // and the previous value is restored in `finally` (same pattern as the
  // dev-session floor test in security-baseline.test.ts).
  const mutableConfig = config as { requireEmailVerification: boolean };
  const previous = mutableConfig.requireEmailVerification;
  mutableConfig.requireEmailVerification = value;
  try {
    await run();
  } finally {
    mutableConfig.requireEmailVerification = previous;
  }
}

/** Call `fn` and return the `ApiError` it must throw; fail if it does not. */
async function refusal(fn: () => Promise<unknown>): Promise<ApiError> {
  try {
    await fn();
  } catch (err) {
    assert.ok(err instanceof ApiError, `expected an ApiError, got ${String(err)}`);
    return err;
  }
  assert.fail("expected the call to be refused");
}

/** The stored row for a raw token, or `undefined`. */
async function tokenRow(rawToken: string) {
  const hash = createHash("sha256").update(rawToken).digest("hex");
  return (await testSnapshot()).emailVerificationTokens.find((entry) => entry.tokenHash === hash);
}

/* ------------------------------------------------- the activation link -- */

describe("the activation link", () => {
  it("prints a usable link to the backend console — the dev delivery path", async () => {
    const { body, printedText } = await signUpAndGetLink();

    // The phase gate (plan §7): no SMTP exists, so in dev the link must be
    // visible where an operator can open it.
    assert.ok(printedText.includes("[mailer]"), "the mailer's own prefix");
    assert.ok(printedText.includes(body.email), "addressed to the signer-up");
    // Built on APP_URL so the link lands on the frontend page, not the API.
    assert.ok(
      printedText.includes(`${config.appUrl}/verify-email?token=`),
      `link must be built on APP_URL; got:\n${printedText}`,
    );
  });

  it("stores only the SHA-256 — the raw token is nowhere in the datastore", async () => {
    const { token } = await signUpAndGetLink();

    const raw = await rawStorageText();
    assert.ok(
      !raw.includes(token),
      "the raw activation token must never be written to the datastore",
    );

    // What *is* stored: the digest (recomputed here independently of the
    // domain module), attached to the right account.
    const expectedHash = createHash("sha256").update(token).digest("hex");
    assert.ok(raw.includes(expectedHash), "the token's hash must be stored");
    const row = (await tokenRow(token))!;
    const storedUser = (await testSnapshot()).users.find((entry) => entry.id === row.userId);
    assert.ok(storedUser, "the token must belong to the new account");
    assert.equal(row.usedAt, undefined, "a fresh token is unspent");
  });

  it("mints a fresh token per signup, valid for exactly 24 hours", async () => {
    const first = await signUpAndGetLink();
    const second = await signUpAndGetLink();

    assert.notEqual(first.token, second.token, "each signup gets its own link");
    const row = (await tokenRow(first.token))!;
    const lifetimeMs =
      new Date(row.expiresAt).getTime() - new Date(row.createdAt).getTime();
    assert.equal(lifetimeMs, VERIFICATION_TOKEN_TTL_MS);
    assert.equal(VERIFICATION_TOKEN_TTL_MS, 24 * 60 * 60 * 1000);
  });
});

/* ------------------------------------------ the policy gates login -- */

describe("the activation policy gates login", () => {
  it("lets an unverified account sign in while verification is not required", async () => {
    await withRequireVerification(false, async () => {
      const body = individual();
      await server.anonymous().raw("POST", "/auth/signup", body);

      const response = await server.anonymous().raw("POST", "/auth/login", {
        email: body.email,
        password: STRONG,
      });

      // The dev default: usable with no SMTP. The account stays *pending* —
      // the flag only moves login, it never marks anyone verified.
      assert.equal(response.status, 200);
      const user = (await testSnapshot()).users.find((entry) => entry.email === body.email)!;
      assert.equal(user.emailVerifiedAt, undefined);
    });
  });

  it("refuses an unverified account once verification is required", async () => {
    await withRequireVerification(true, async () => {
      const body = individual();
      await server.anonymous().raw("POST", "/auth/signup", body);

      const response = await server.anonymous().raw("POST", "/auth/login", {
        email: body.email,
        password: STRONG,
      });

      assert.equal(response.status, 401);
      assert.match(response.data.error, /not been verified/i);
      // No session of any shape leaks out of the refusal.
      assert.equal(response.data.token, undefined);
      assert.equal(response.data.mfaRequired, undefined);
    });
  });

  it("answers a wrong password first, so the refusal cannot enumerate addresses", async () => {
    await withRequireVerification(true, async () => {
      const body = individual();
      await server.anonymous().raw("POST", "/auth/signup", body);

      const response = await server.anonymous().raw("POST", "/auth/login", {
        email: body.email,
        password: "Wr0ng!Passw0rd",
      });

      // The verification refusal sits *after* the password check: without the
      // password the answer is the same uniform failure every account gets.
      assert.equal(response.status, 401);
      assert.match(response.data.error, /invalid email or password/i);
      assert.doesNotMatch(response.data.error, /verif/i);
    });
  });

  it("admits the account once its link has been opened", async () => {
    await withRequireVerification(true, async () => {
      const { body, token } = await signUpAndGetLink();

      const blocked = await server.anonymous().raw("POST", "/auth/login", {
        email: body.email,
        password: STRONG,
      });
      assert.equal(blocked.status, 401);

      // The HTTP route ships in Phase 7; the service is the enforcement point
      // it will call, so spending the token here proves the whole chain.
      assert.deepEqual(await auth.verifyEmail(token), { status: "verified" });

      const allowed = await server.anonymous().raw("POST", "/auth/login", {
        email: body.email,
        password: STRONG,
      });
      assert.equal(allowed.status, 200);
      assert.ok(allowed.data.token, "a real session, issued by login alone");
    });
  });
});

/* -------------------------------------------------- spending a token -- */

describe("spending a token", () => {
  it("marks the account verified with a timestamp and spends the token", async () => {
    const { body, token } = await signUpAndGetLink();

    assert.deepEqual(await auth.verifyEmail(token), { status: "verified" });

    const user = (await testSnapshot()).users.find((entry) => entry.email === body.email)!;
    assert.ok(user.emailVerifiedAt, "verification must be recorded on the user");
    // Parses as a real timestamp — not a boolean in a trench coat.
    assert.ok(Number.isFinite(new Date(user.emailVerifiedAt).getTime()));

    const row = (await tokenRow(token))!;
    assert.ok(row.usedAt, "the token must be spent");
  });

  it("rejects a replay of the same link with the generic failure", async () => {
    const { token } = await signUpAndGetLink();

    await auth.verifyEmail(token);
    const replay = await refusal(() => auth.verifyEmail(token));

    assert.equal(replay.status, 400);
    assert.match(replay.message, /invalid or has expired/i);
  });

  it("answers byte-for-byte the same for unknown, expired and orphaned links", async () => {
    const { token } = await signUpAndGetLink();

    // Expire the real row in place — no clock-waiting in tests.
    await expireTestVerificationToken(hashVerificationToken(token));
    const expired = await refusal(() => auth.verifyEmail(token));

    // Never issued: a syntactically valid token nothing ever minted.
    const unknown = await refusal(() => auth.verifyEmail(generateVerificationToken()));

    // Issued, then the account behind it was deleted.
    const { token: orphanToken } = await signUpAndGetLink();
    const orphanRow = (await tokenRow(orphanToken))!;
    await requireMongoDb().collection<{ _id: string }>(COLLECTIONS.users).deleteOne({ _id: orphanRow.userId });
    const orphan = await refusal(() => auth.verifyEmail(orphanToken));

    // One message for all three — the response cannot be used as an oracle
    // for which addresses exist or which links are close to expiring.
    assert.equal(expired.message, unknown.message);
    assert.equal(unknown.message, orphan.message);
    assert.match(expired.message, /invalid or has expired/i);
    assert.equal(expired.status, 400);
    assert.equal(unknown.status, 400);
    assert.equal(orphan.status, 400);
  });

  it("never lets a later token regress an already-verified account", async () => {
    const { token: first } = await signUpAndGetLink();
    await auth.verifyEmail(first);
    const row = (await tokenRow(first))!;
    const verifiedAt = (await testSnapshot()).users.find(
      (entry) => entry.id === row.userId,
    )!.emailVerifiedAt!;

    // What Phase 7's resend will mint: a second, fresh token for the same
    // (now verified) user.
    const second = generateVerificationToken();
    await insertTestVerificationToken({
      tokenHash: hashVerificationToken(second),
      userId: row.userId,
      expiresAt: new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS).toISOString(),
      createdAt: new Date().toISOString(),
    });

    // Spending it succeeds (a fresh link is a valid link) but the account's
    // verification timestamp keeps its first value — it never moves backwards.
    assert.deepEqual(await auth.verifyEmail(second), { status: "verified" });
    const user = (await testSnapshot()).users.find((entry) => entry.id === row.userId)!;
    assert.equal(user.emailVerifiedAt, verifiedAt);
    assert.notEqual((await tokenRow(second))!.usedAt, undefined, "the fresh token was spent");
  });
});

/* ----------------------------------------- policy polarity (pure) -- */

describe("REQUIRE_EMAIL_VERIFICATION polarity", () => {
  it("forces the check on in production, whatever the flag says", () => {
    // The real function out of config.ts — not a copy of its logic, so a
    // polarity flip fails this test instead of silently opening login to
    // unverified accounts (mirrors the computeAllowDevLogin floor test).
    assert.equal(computeRequireEmailVerification(false, "production"), true);
    assert.equal(computeRequireEmailVerification(true, "production"), true);
    assert.equal(computeRequireEmailVerification(true, "development"), true);
    assert.equal(computeRequireEmailVerification(false, "development"), false);
    assert.equal(computeRequireEmailVerification(false, "test"), false);
  });
});
