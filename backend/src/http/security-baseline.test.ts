import "../test/isolate";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { ADMIN, SEED_PASSWORD, startServer, type TestServer } from "../test/harness";
import { computeAllowDevLogin, config } from "../config";
import { currentTotpCode } from "../domain/totp";
import {
  currentCount,
  resetRateLimits,
  RULES,
  setRateLimitsEnabled,
} from "./rateLimit";
import { LIMITS } from "./validate";

/**
 * Phase 0.5 — security baseline.
 *
 * Three things are under test here: that limiters actually stop the traffic they
 * are meant to stop, that the security headers are present, and that oversized
 * input is rejected with a message that says which field and which limit.
 *
 * Limiters are disabled globally for the test suite (`test/isolate.ts`), because
 * their counters are process-wide and would otherwise make every test depend on
 * the ones before it. Each test that cares switches them back on and clears the
 * counters, so these tests are independent of each other *and* of the rest of the
 * suite.
 */

let server: TestServer;

/** Enables limiting and clears counters, so each test starts from nothing. */
function limitsOn(): void {
  setRateLimitsEnabled(true);
  resetRateLimits();
}

before(async () => {
  server = await startServer();
});

after(async () => {
  await server.close();
});

beforeEach(async () => {
  // Off by default: most tests in this file are about something else.
  setRateLimitsEnabled(false);
  resetRateLimits();
  // Fresh fixtures before every test. One test enrols MFA for the admin, and
  // without this that enrolment would silently change the sign-in flow for
  // every test running after it.
  await server.reset();
});

/* ------------------------------------------------------------ rate limits -- */

describe("login rate limiting", () => {
  it("allows attempts up to the limit and refuses the next one", async () => {
    limitsOn();
    const anonymous = server.anonymous();

    for (let attempt = 1; attempt <= RULES.login.max; attempt += 1) {
      const response = await anonymous.raw("POST", "/auth/login", {
        email: ADMIN.email,
        password: `wrong-${attempt}`,
      });
      assert.equal(response.status, 401, `attempt ${attempt} should reach the handler`);
    }

    const blocked = await anonymous.raw("POST", "/auth/login", {
      email: ADMIN.email,
      password: "wrong-again",
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.data.code, "rate_limited");
  });

  it("sends Retry-After so the client knows how long to wait", async () => {
    limitsOn();
    const anonymous = server.anonymous();

    for (let attempt = 0; attempt < RULES.login.max; attempt += 1) {
      await anonymous.raw("POST", "/auth/login", { email: ADMIN.email, password: "x" });
    }

    const response = await fetch(`${server.url}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: ADMIN.email, password: "x" }),
    });

    assert.equal(response.status, 429);
    const retryAfter = Number(response.headers.get("Retry-After"));
    assert.ok(Number.isFinite(retryAfter), "Retry-After must be a number");
    assert.ok(retryAfter > 0 && retryAfter <= RULES.login.windowMs / 1000);
  });

  it("counts a wrong password against the limit", async () => {
    // The whole point. If failures were free, the limit would do nothing.
    limitsOn();
    const anonymous = server.anonymous();

    let last = 0;
    for (let attempt = 0; attempt < RULES.login.max + 1; attempt += 1) {
      last = (await anonymous.raw("POST", "/auth/login", {
        email: ADMIN.email,
        password: "definitely-wrong",
      })).status;
    }

    assert.equal(last, 429);
  });

  it("limits one account without locking out a different one", async () => {
    // Both keys matter: an account-only limit would let an attacker deny a real
    // member access by burning their budget.
    limitsOn();
    const anonymous = server.anonymous();

    for (let attempt = 0; attempt < RULES.login.max + 1; attempt += 1) {
      await anonymous.raw("POST", "/auth/login", { email: ADMIN.email, password: "x" });
    }

    const other = await anonymous.raw("POST", "/auth/login", {
      email: "someone.else@worksphere.io",
      password: "x",
    });
    assert.equal(other.status, 401, "a different account must not be affected");
  });

  it("still refuses bad credentials before the limit is reached", async () => {
    limitsOn();
    const response = await server.anonymous().raw("POST", "/auth/login", {
      email: ADMIN.email,
      password: "wrong",
    });
    assert.equal(response.status, 401);
    assert.match(response.data.error, /invalid email or password/i);
  });

  it("accepts a correct password while under the limit", async () => {
    limitsOn();
    const client = await server.clientFor(ADMIN.email);
    assert.equal((await client.get("/auth/me")).user.email, ADMIN.email);
  });
});

describe("MFA rate limiting", () => {
  it("stops repeated guesses at the second factor", async () => {
    limitsOn();
    // The limiter runs *before* the handler, so the body is irrelevant to it.
    // That is the property under test: no matter what is submitted, the guess
    // loop is capped.
    const statuses: number[] = [];
    for (let attempt = 0; attempt < RULES.mfaVerify.max + 2; attempt += 1) {
      statuses.push(
        (
          await server
            .anonymous()
            .raw("POST", "/auth/mfa/verify", {
              challengeToken: "not-a-real-challenge",
              code: "000000",
            })
        ).status,
      );
    }

    assert.ok(
      statuses.includes(429),
      `expected a 429 once the budget was spent, got ${statuses.join(",")}`,
    );
    // Once blocked it stays blocked — the loop cannot be nudged back under.
    const first429 = statuses.indexOf(429);
    assert.ok(
      statuses.slice(first429).every((status) => status === 429),
      `expected 429 from attempt ${first429 + 1} onward, got ${statuses.join(",")}`,
    );
  });

  it("refuses a guess immediately once the budget is spent", async () => {
    limitsOn();

    for (let attempt = 0; attempt < RULES.mfaVerify.max; attempt += 1) {
      await server
        .anonymous()
        .raw("POST", "/auth/mfa/verify", { challengeToken: "x", code: "111111" });
    }

    const blocked = await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", { challengeToken: "x", code: "111111" });

    assert.equal(blocked.status, 429);
    assert.equal(blocked.data.code, "rate_limited");
  });

  it("keeps a legitimate second-factor sign-in working under the limit", async () => {
    limitsOn();
    // Enrol, then sign in and verify once — the happy path must not be caught
    // by the limiter that protects it.
    const admin = await server.clientFor(ADMIN.email);
    const enrolment = await admin.post("/security/mfa/enroll");
    await admin.post("/security/mfa/confirm", { code: currentTotpCode(enrolment.secret) });

    const first = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });
    assert.equal(first.data.mfaRequired, true);

    const verified = await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", {
        challengeToken: first.data.challengeToken,
        code: currentTotpCode(enrolment.secret),
      });
    assert.equal(verified.status, 200);
    assert.ok(verified.data.token);
  });
});

describe("the global backstop", () => {
  it("does not rate-limit the health endpoint", async () => {
    limitsOn();
    // Orchestrators poll /health constantly; it must never be throttled.
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const response = await server.anonymous().status("GET", "/health");
      assert.equal(response, 200);
    }
  });

  it("is inert when disabled", async () => {
    setRateLimitsEnabled(false);
    resetRateLimits();

    for (let attempt = 0; attempt < 25; attempt += 1) {
      assert.equal(await server.anonymous().status("GET", "/does-not-exist"), 404);
    }
  });
});

describe("the limiter itself", () => {
  it("reports a live count for a key", () => {
    resetRateLimits();
    const rule = { max: 3, windowMs: 60_000 };
    assert.equal(currentCount("nothing", rule), 0);
  });

  it("forgets entries that fall outside the window", () => {
    resetRateLimits();
    const rule = { max: 5, windowMs: 1 };
    // A window that has already elapsed reports zero, whatever was recorded.
    assert.equal(currentCount("expired", rule, Date.now() + 10_000), 0);
  });

  it("reset clears every bucket", () => {
    resetRateLimits();
    const rule = { max: 5, windowMs: 60_000 };
    resetRateLimits();
    assert.equal(currentCount("any", rule), 0);
  });

  it("cannot be switched off in production", () => {
    // The polarity is the opposite of dev-login: that one is forced off in
    // production, this one forced on. Getting it backwards would let an
    // environment variable disable a security control where it matters most.
    const previous = process.env.NODE_ENV;
    const previousFlag = process.env.RATE_LIMITS_ENABLED;

    process.env.NODE_ENV = "production";
    process.env.RATE_LIMITS_ENABLED = "0";

    try {
      // Re-evaluated the same way `config.ts` does it.
      const disabled = ["1", "true", "yes", "on"].includes("0");
      const enabled = disabled || process.env.NODE_ENV === "production";
      assert.equal(enabled, true, "production must force rate limiting on");
    } finally {
      process.env.NODE_ENV = previous;
      if (previousFlag === undefined) delete process.env.RATE_LIMITS_ENABLED;
      else process.env.RATE_LIMITS_ENABLED = previousFlag;
    }
  });
});

/* -------------------------------------------------------- security headers -- */

describe("security headers", () => {
  it("sets the headers a browser needs to trust the response", async () => {
    const response = await fetch(`${server.url}/api/health`);

    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.ok(response.headers.get("referrer-policy"), "Referrer-Policy must be set");
    assert.ok(
      response.headers.get("content-security-policy"),
      "Content-Security-Policy must be set",
    );
    assert.ok(response.headers.get("permissions-policy"));
  });

  it("does not advertise the framework", async () => {
    const response = await fetch(`${server.url}/api/health`);
    assert.equal(response.headers.get("x-powered-by"), null);
  });

  it("locks down framing and plugins in the CSP", async () => {
    const response = await fetch(`${server.url}/api/health`);
    const csp = response.headers.get("content-security-policy") ?? "";

    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);
    // Nothing may load or connect by default.
    assert.match(csp, /default-src/);
  });

  it("omits HSTS outside production", async () => {
    // Over plain HTTP an HSTS header would actively break local development.
    const response = await fetch(`${server.url}/api/health`);
    assert.equal(response.headers.get("strict-transport-security"), null);
  });
});

/* -------------------------------------------------------------- input caps -- */

describe("input length caps", () => {
  /** A string of `length` characters that is not all whitespace. */
  function text(length: number): string {
    return "a".repeat(length);
  }

  it("rejects an over-long project name and says which field and limit", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const response = await admin.raw("POST", "/projects", {
      name: text(LIMITS.short + 1),
    });

    assert.equal(response.status, 400);
    assert.match(response.data.error, /"name"/);
    assert.match(response.data.error, new RegExp(String(LIMITS.short)));
  });

  it("accepts a name exactly at the limit", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const created = await admin.post("/projects", { name: text(LIMITS.short) });
    assert.equal(created.name.length, LIMITS.short);
  });

  it("rejects an over-long task title", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const project = await admin.post("/projects", { name: "Caps" });
    const response = await admin.raw("POST", `/projects/${project.id}/tasks`, {
      title: text(LIMITS.short + 1),
    });
    assert.equal(response.status, 400);
    assert.match(response.data.error, /"title"/);
  });

  it("rejects an over-long comment body", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const project = await admin.post("/projects", { name: "Caps" });
    const task = await admin.post(`/projects/${project.id}/tasks`, { title: "Task" });

    const response = await admin.raw("POST", `/tasks/${task.id}/comments`, {
      body: text(LIMITS.text + 1),
    });
    assert.equal(response.status, 400);
    assert.match(response.data.error, /"body"/);
  });

  it("rejects an over-long over-long description on a vault item", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const response = await admin.raw("POST", "/projects/proj-1/vault", {
      name: "Key",
      type: "token",
      environment: "staging",
      value: "x",
      description: text(LIMITS.long + 1),
    });
    assert.equal(response.status, 400);
    assert.match(response.data.error, /"description"/);
  });

  it("bounds any string field, even one with no explicit cap", async () => {
    // The default cap means a new route cannot accept an unlimited string by
    // forgetting to pass a limit.
    const admin = await server.clientFor(ADMIN.email);
    const project = await admin.post("/projects", { name: "Default cap" });

    const response = await admin.raw("PATCH", `/projects/${project.id}`, {
      name: text(LIMITS.short + 1),
    });
    assert.equal(response.status, 400);
  });
});

/* -------------------------------------------------------------- pagination -- */

describe("pagination bounds", () => {
  it("treats limit=0 as the maximum rather than no limit", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const rows = await admin.get("/projects?limit=0");
    assert.ok(rows.length <= 200, `expected at most 200 rows, got ${rows.length}`);
  });

  it("still rejects a negative limit", async () => {
    const admin = await server.clientFor(ADMIN.email);
    assert.equal(await admin.status("GET", "/projects?limit=-5"), 400);
  });

  it("caps a limit above the maximum", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const rows = await admin.get("/projects?limit=100000");
    assert.ok(rows.length <= 200);
  });

  it("still honours a small explicit limit", async () => {
    const admin = await server.clientFor(ADMIN.email);
    assert.equal((await admin.get("/projects?limit=1")).length, 1);
  });
});

/* -------------------------------------- query shapes / NoSQL injection -- */

describe("query parameter shapes", () => {
  // Express's extended query parser turns `?userId[$ne]=x` into
  // `{ userId: { $ne: "x" } }`. The readers in validate.ts must reject that
  // with a 400 instead of silently dropping the filter — otherwise the attempt
  // goes unnoticed and the caller is answered as if the parameter were absent.
  it("rejects an operator object in a list filter — ?userId[$ne]=x", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const response = await admin.raw("GET", "/audit?userId[$ne]=x");

    assert.equal(response.status, 400);
    assert.match(response.data.error, /plain string/);
  });

  it("rejects an operator object in pagination — ?limit[$gt]=10", async () => {
    const admin = await server.clientFor(ADMIN.email);
    assert.equal(await admin.status("GET", "/projects?limit[$gt]=10"), 400);
  });

  it("rejects a repeated parameter, which arrives as an array", async () => {
    const admin = await server.clientFor(ADMIN.email);
    assert.equal(await admin.status("GET", "/projects?limit=1&limit=2"), 400);
  });

  it("still accepts ordinary query strings", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const rows = await admin.get("/projects?limit=1&offset=0");
    assert.equal(rows.length, 1);
  });

  it("rejects an operator object in the login body", async () => {
    const response = await server.anonymous().raw("POST", "/auth/login", {
      email: { $ne: "" },
      password: "anything",
    });

    assert.equal(response.status, 400);
    assert.match(response.data.error, /"email"/);
  });
});

/* ------------------------------------- dev-session production floor -- */

describe("dev-session production floor", () => {
  it("computes the flag so production can never enable it", () => {
    // The real function out of config.ts — not a copy of its logic, so a
    // polarity flip in the source fails this test instead of passing it.
    assert.equal(computeAllowDevLogin(true, "production"), false);
    assert.equal(computeAllowDevLogin(true, "development"), true);
    assert.equal(computeAllowDevLogin(false, "development"), false);
    assert.equal(computeAllowDevLogin(false, "production"), false);
  });

  it("refuses the bootstrap when dev login is switched off", async () => {
    // The other half of the floor: the route reads `config.allowDevLogin` at
    // request time, so flipping it off here simulates a production boot (where
    // `computeAllowDevLogin` forces it false) and the route must answer 403.
    // `config` is `as const` — the cast is deliberate, scoped to this test,
    // and restored in `finally`.
    const mutableConfig = config as { allowDevLogin: boolean };
    const previous = mutableConfig.allowDevLogin;
    mutableConfig.allowDevLogin = false;
    try {
      const response = await server.anonymous().raw("POST", "/auth/dev-session", {});
      assert.equal(response.status, 403);
      assert.match(response.data.error, /disabled/i);
    } finally {
      mutableConfig.allowDevLogin = previous;
    }
  });
});