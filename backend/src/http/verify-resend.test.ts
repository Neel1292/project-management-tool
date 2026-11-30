import "../test/isolate";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { startServer, type TestServer } from "../test/harness";
import { config } from "../config";
import { generateVerificationToken } from "../domain/emailVerification";
import { resetRateLimits, RULES, setRateLimitsEnabled } from "./rateLimit";
import { testSnapshot } from "../test/mongoAssertions";
import * as auth from "../services/auth";

/**
 * `POST /auth/verify-email` and `POST /auth/resend-verification` — plan §5.5/§7.
 *
 * The promises:
 *
 *   a link activates the account    → then, and only then, login opens
 *   one failure message             → unknown, expired and replayed look alike
 *   resend answers one constant     → the endpoint is no address oracle
 *   resend supersedes               → exactly one live link per account
 *   guessing is bounded             → 10/5min on verify, 3/15min IP+email on resend
 *
 * The pages that drive these routes (`/signup/verify`, `/verify-email`) ship
 * with the frontend half of this phase; the routes are tested here first
 * because the security properties live server-side.
 */

let server: TestServer;

before(async () => {
  server = await startServer();
});

after(async () => {
  await server.close();
});

beforeEach(async () => {
  setRateLimitsEnabled(false);
  resetRateLimits();
  await server.reset();
});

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

/** Run `run` capturing everything printed via `console.info`. */
async function capturingConsole(run: () => Promise<void>): Promise<string> {
  const printed: string[] = [];
  const originalInfo = console.info;
  console.info = (...args: unknown[]) => {
    printed.push(args.map(String).join(" "));
  };
  try {
    await run();
  } finally {
    console.info = originalInfo;
  }
  return printed.join("\n");
}

function extractToken(printedText: string): string | undefined {
  return printedText.match(/verify-email\?token=([0-9a-f]{64})/)?.[1];
}

/** Sign up and lift the raw activation token out of the printed link. */
async function signUpWithLink(overrides: Record<string, unknown> = {}) {
  const body = individual(overrides);
  const printedText = await capturingConsole(async () => {
    const response = await server.anonymous().raw("POST", "/auth/signup", body);
    assert.equal(response.status, 201, "setup: the signup itself must succeed");
  });
  const token = extractToken(printedText);
  assert.ok(token, "setup: signup must print an activation link");
  return { body, token, printedText };
}

/** POST /auth/resend-verification for `email`, capturing any printed link. */
async function resendCapturing(email: string) {
  const printedText = await capturingConsole(async () => {
    const response = await server
      .anonymous()
      .raw("POST", "/auth/resend-verification", { email });
    assert.equal(response.status, 200, "setup: resend must be accepted");
  });
  return { token: extractToken(printedText), printedText };
}

/** Run `run` with the activation policy flipped to `value`, then restore it. */
async function withRequireVerification(
  value: boolean,
  run: () => Promise<void>,
) {
  const mutableConfig = config as { requireEmailVerification: boolean };
  const previous = mutableConfig.requireEmailVerification;
  mutableConfig.requireEmailVerification = value;
  try {
    await run();
  } finally {
    mutableConfig.requireEmailVerification = previous;
  }
}

/* ---------------------------------------------- POST /auth/verify-email -- */

describe("POST /auth/verify-email", () => {
  it("activates the account, which login then admits", async () => {
    await withRequireVerification(true, async () => {
      const { body, token } = await signUpWithLink();

      const blocked = await server.anonymous().raw("POST", "/auth/login", {
        email: body.email,
        password: STRONG,
      });
      assert.equal(blocked.status, 401, "pending: login must be refused");

      const verified = await server
        .anonymous()
        .raw("POST", "/auth/verify-email", { token });
      assert.equal(verified.status, 200);
      // Exact-shape equality: `verified` is *only* the status — no token, no
      // user. Activation issues no session (plan §8). The whole product
      // promise, end to end over HTTP: activate → sign in.
      assert.deepEqual(verified.data, { status: "verified" });

      const allowed = await server.anonymous().raw("POST", "/auth/login", {
        email: body.email,
        password: STRONG,
      });
      assert.equal(allowed.status, 200);
      assert.ok(allowed.data.token);
    });
  });

  it("gives unknown and replayed links the identical generic failure", async () => {
    const { token } = await signUpWithLink();

    const first = await server.anonymous().raw("POST", "/auth/verify-email", { token });
    assert.equal(first.status, 200);

    const replayed = await server
      .anonymous()
      .raw("POST", "/auth/verify-email", { token });
    assert.equal(replayed.status, 400);

    const unknown = await server
      .anonymous()
      .raw("POST", "/auth/verify-email", { token: generateVerificationToken() });
    assert.equal(unknown.status, 400);

    // Byte-for-byte one message: the endpoint cannot be probed for which
    // links exist, which accounts exist, or how close a link is to expiry.
    assert.equal(replayed.data.error, unknown.data.error);
    assert.match(replayed.data.error, /invalid or has expired/i);
  });

  it("rejects a malformed or missing token without touching the store", async () => {
    const rowsBefore = (await testSnapshot()).emailVerificationTokens.length;
    const anonymous = server.anonymous();

    const missing = await anonymous.raw("POST", "/auth/verify-email", {});
    assert.equal(missing.status, 400);
    assert.match(missing.data.error, /token/);

    // NoSQL-injection shaped payloads (plan test 16) never reach a query:
    // `requireString` reports any non-string value as missing, and the
    // response still names the offending field.
    const injected = await anonymous.raw("POST", "/auth/verify-email", {
      token: { $gt: "" },
    });
    assert.equal(injected.status, 400);
    assert.match(injected.data.error, /token/);

    assert.equal((await testSnapshot()).emailVerificationTokens.length, rowsBefore);
  });

  it("bounds guessing at 10 attempts per 5 minutes per IP", async () => {
    assert.equal(RULES.verify.max, 10);
    assert.equal(RULES.verify.windowMs, 5 * 60_000);

    setRateLimitsEnabled(true);
    resetRateLimits();
    try {
      const anonymous = server.anonymous();

      for (let attempt = 1; attempt <= RULES.verify.max; attempt += 1) {
        const response = await anonymous.raw("POST", "/auth/verify-email", {
          token: generateVerificationToken(),
        });
        // Unknown tokens are 400s — they still *count* as guesses.
        assert.equal(response.status, 400, `attempt ${attempt} should reach the service`);
      }

      const blocked = await anonymous.raw("POST", "/auth/verify-email", {
        token: generateVerificationToken(),
      });
      assert.equal(blocked.status, 429);
      assert.equal(blocked.data.code, "rate_limited");

      const response = await fetch(`${server.url}/api/auth/verify-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: generateVerificationToken() }),
      });
      assert.equal(response.status, 429);
      const retryAfter = Number(response.headers.get("Retry-After"));
      assert.ok(Number.isFinite(retryAfter) && retryAfter > 0);
      assert.ok(retryAfter <= RULES.verify.windowMs / 1000);
    } finally {
      setRateLimitsEnabled(false);
      resetRateLimits();
    }
  });
});

/* --------------------------------------- POST /auth/resend-verification -- */

describe("POST /auth/resend-verification", () => {
  it("answers identically whether the account is pending, verified or absent", async () => {
    const pending = await signUpWithLink();
    const about = await signUpWithLink();
    await auth.verifyEmail(about.token); // setup: this one is already verified

    const anonymous = server.anonymous();
    const toPending = await anonymous.raw("POST", "/auth/resend-verification", {
      email: pending.body.email,
    });
    const toUnknown = await anonymous.raw("POST", "/auth/resend-verification", {
      email: "nobody-registered@example.com",
    });
    const toVerified = await anonymous.raw("POST", "/auth/resend-verification", {
      email: about.body.email,
    });

    assert.equal(toPending.status, 200);
    assert.equal(toUnknown.status, 200);
    assert.equal(toVerified.status, 200);
    // One constant body — the endpoint can never distinguish registered
    // addresses from invented ones (plan §5.5, no enumeration).
    assert.deepEqual(toPending.data, { status: "accepted" });
    assert.deepEqual(toUnknown.data, toPending.data);
    assert.deepEqual(toVerified.data, toPending.data);
  });

  it("supersedes the old link so only the newest token works", async () => {
    const { body, token: staleToken } = await signUpWithLink();

    const { token: freshToken } = await resendCapturing(body.email);
    assert.ok(freshToken, "resend must print a fresh link");
    assert.notEqual(freshToken, staleToken);

    // Exactly one live row for the account — the old link was superseded.
    const user = (await testSnapshot()).users.find((entry) => entry.email === body.email)!;
    const rows = (await testSnapshot()).emailVerificationTokens.filter(
      (entry) => entry.userId === user.id,
    );
    assert.equal(rows.length, 1);

    const stale = await server
      .anonymous()
      .raw("POST", "/auth/verify-email", { token: staleToken });
    assert.equal(stale.status, 400);
    assert.match(stale.data.error, /invalid or has expired/i);

    const fresh = await server
      .anonymous()
      .raw("POST", "/auth/verify-email", { token: freshToken });
    assert.equal(fresh.status, 200);
    assert.deepEqual(fresh.data, { status: "verified" });
  });

  it("does no work for an unknown or already-verified address", async () => {
    const rowsBefore = (await testSnapshot()).emailVerificationTokens.length;

    const unknown = await resendCapturing("no-such-user@example.com");
    assert.equal(unknown.token, undefined, "no link may be minted");
    assert.equal(unknown.printedText, "", "the mailer must not fire at all");
    assert.equal((await testSnapshot()).emailVerificationTokens.length, rowsBefore);

    // Setup: a real account, activated. Its spent token row is expected to
    // exist — what must not change is the count *around the resend*.
    const verifiedSignup = await signUpWithLink();
    await auth.verifyEmail(verifiedSignup.token);
    const rowsAfterSetup = (await testSnapshot()).emailVerificationTokens.length;
    assert.ok(rowsAfterSetup > rowsBefore, "setup: the signup minted a row");

    const verified = await resendCapturing(verifiedSignup.body.email);
    assert.equal(verified.token, undefined, "a verified account gets no link");
    assert.equal(verified.printedText, "", "the mailer must not fire at all");
    assert.equal((await testSnapshot()).emailVerificationTokens.length, rowsAfterSetup);
  });

  it("rejects a non-string email before any lookup happens", async () => {
    const anonymous = server.anonymous();

    const injected = await anonymous.raw("POST", "/auth/resend-verification", {
      email: { $ne: "someone@example.com" },
    });
    assert.equal(injected.status, 400);
    assert.match(injected.data.error, /email/);

    const missing = await anonymous.raw("POST", "/auth/resend-verification", {});
    assert.equal(missing.status, 400);
    assert.match(missing.data.error, /email/);
  });

  it("bounds one address at 3 per 15 minutes without locking out another", async () => {
    assert.equal(RULES.resend.max, 3);
    assert.equal(RULES.resend.windowMs, 15 * 60_000);

    setRateLimitsEnabled(true);
    resetRateLimits();
    try {
      const anonymous = server.anonymous();
      const email = "flooded@example.com";

      for (let attempt = 1; attempt <= RULES.resend.max; attempt += 1) {
        const response = await anonymous.raw("POST", "/auth/resend-verification", {
          email,
        });
        assert.equal(response.status, 200, `attempt ${attempt} should be accepted`);
      }

      const blocked = await anonymous.raw("POST", "/auth/resend-verification", {
        email,
      });
      assert.equal(blocked.status, 429);
      assert.equal(blocked.data.code, "rate_limited");

      // The key is IP *and* email: the budget belongs to that pair, so a
      // different address from the same origin is untouched — nobody's
      // resend can be exhausted on their behalf by someone else's traffic.
      const other = await anonymous.raw("POST", "/auth/resend-verification", {
        email: "someone-else@example.com",
      });
      assert.equal(other.status, 200);

      const response = await fetch(`${server.url}/api/auth/resend-verification`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      assert.equal(response.status, 429);
      const retryAfter = Number(response.headers.get("Retry-After"));
      assert.ok(Number.isFinite(retryAfter) && retryAfter > 0);
      assert.ok(retryAfter <= RULES.resend.windowMs / 1000);
    } finally {
      setRateLimitsEnabled(false);
      resetRateLimits();
    }
  });
});
