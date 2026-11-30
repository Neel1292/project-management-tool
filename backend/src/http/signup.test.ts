import "../test/isolate";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { rawStorageText } from "../test/isolate";
import { startServer, type TestServer } from "../test/harness";
import { testSnapshot, setTestOrgSecurity, disableTestUserByEmail } from "../test/mongoAssertions";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import { resetRateLimits, RULES, setRateLimitsEnabled } from "./rateLimit";

/**
 * `POST /auth/signup` — signup plan §5.5.
 *
 * The tests read as the promises the endpoint makes:
 *
 *   an account is created         → but *pending*, with no session attached
 *   the role is derived           → never read as a privilege from the payload
 *   validation is server-side     → the browser's checks are a courtesy only
 *   duplicates are refused        → one email, one account, a generic 409
 *   one IP cannot mass-create     → 3 per 5 minutes, then 429
 *
 * The store is inspected directly where the *stored state* is the assertion
 * (role, slug, absence of `emailVerifiedAt`) — the route's own response is
 * deliberately too thin to show any of it, which is the point.
 */

let server: TestServer;

before(async () => {
  server = await startServer();
});

after(async () => {
  await server.close();
});

beforeEach(async () => {
  // Off by default (test/isolate.ts); the rate-limit test opts back in.
  setRateLimitsEnabled(false);
  resetRateLimits();
  // Fresh fixtures: each test creates accounts, and later tests assert on
  // what the store does and does not contain.
  await server.reset();
});

/** Passphrase that satisfies the default policy (12+, upper, number, symbol). */
const STRONG = "Str0ng!Passw0rd";

/** A complete Individual-signup body; override any field per test. */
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

/** A complete Organization-signup body; override any field per test. */
function organization(overrides: Record<string, unknown> = {}) {
  return {
    accountType: "organization",
    name: "Grace Hopper",
    email: `grace-${Math.random().toString(36).slice(2, 10)}@example.com`,
    password: STRONG,
    confirmPassword: STRONG,
    acceptTerms: true,
    organizationName: "Acme Corp",
    role: "admin",
    ...overrides,
  };
}

/** The stored user for an email, or `undefined`. */
async function storedUser(email: string) {
  return (await testSnapshot()).users.find((entry) => entry.email === email);
}

/* ------------------------------------------------------- creating an account -- */

describe("creating an account", () => {
  it("answers verification_pending and nothing else — never a token", async () => {
    const response = await server.anonymous().raw("POST", "/auth/signup", individual());

    assert.equal(response.status, 201);
    // Exact shape: no token, no user, no permissions. Signup completion is
    // separate from session issuance (plan §8), so this is a security
    // property asserted as a contract.
    assert.deepEqual(response.data, { status: "verification_pending" });
  });

  it("stores the email lowercased and leaves the account unverified", async () => {
    const body = individual({ email: "Mixed.Case@Example.COM" });
    const response = await server.anonymous().raw("POST", "/auth/signup", body);
    assert.equal(response.status, 201);

    const user = await storedUser("mixed.case@example.com");
    assert.ok(user, "the account must be stored under its normalized email");
    // Absent `emailVerifiedAt` *is* the pending state (plan §5.2). Nothing in
    // signup may mark an account verified.
    assert.equal(user.emailVerifiedAt, undefined);
    assert.equal(user.status, "active");
  });

  it("hashes the password so the plaintext is nowhere in the store", async () => {
    const body = individual();
    await server.anonymous().raw("POST", "/auth/signup", body);

    const user = await storedUser(String(body.email))!;
    const credential = (await testSnapshot()).credentials[user.id];
    assert.ok(credential, "a credential row must exist for login to work");
    assert.ok(credential.passwordHash.startsWith("scrypt$"));

    // At-rest check over the whole datastore, not just the one row.
    const raw = await rawStorageText();
    assert.ok(
      !raw.includes(STRONG),
      "the chosen password must never appear in the datastore in plaintext",
    );
  });

  it("lets the new account sign in with the password it chose", async () => {
    const body = individual();
    await server.anonymous().raw("POST", "/auth/signup", body);

    const login = await server.anonymous().raw("POST", "/auth/login", {
      email: body.email,
      password: STRONG,
    });

    // Proves the credential was stored correctly and that a pending account
    // follows the *normal* login path — signup itself issues nothing.
    assert.equal(login.status, 200);
    assert.ok(login.data.token, "login, not signup, is what mints a session");
  });
});

/* ------------------------------------------------- the role is derived -- */

describe("the role is derived, never read", () => {
  it("gives an Individual account the member role and no organization", async () => {
    const body = individual();
    await server.anonymous().raw("POST", "/auth/signup", body);

    const user = await storedUser(String(body.email))!;
    assert.equal(user.orgRole, "member");
    assert.equal(user.organizationId, undefined);
    assert.equal((await testSnapshot()).organizations.length, 0);
  });

  it("ignores injected privilege fields on the payload", async () => {
    // The route reads explicit keys only, so `orgRole`/`isSuperAdmin` never
    // even parse — but the stored result is what proves it (plan §6: never
    // read a privilege from the payload). `role` is deliberately *not* among
    // them: it is a parsed key, so on an Individual signup it is rejected
    // outright by the next test rather than quietly downgraded.
    const body = individual({
      orgRole: "super_admin",
      isSuperAdmin: true,
    });
    const response = await server.anonymous().raw("POST", "/auth/signup", body);
    assert.equal(response.status, 201);

    const user = await storedUser(String(body.email))!;
    // The stored value is the derived one; the injected `super_admin` never
    // made it past the route's explicit-key reads. (`orgRole` itself is a
    // real User field — what must not stick is the *value* the payload sent.)
    assert.equal(user.orgRole, "member");
    assert.equal("isSuperAdmin" in user, false);
  });

  it("creates the organization with a derived slug and the chosen senior role", async () => {
    const body = organization();
    const response = await server.anonymous().raw("POST", "/auth/signup", body);
    assert.equal(response.status, 201);

    const db = (await testSnapshot());
    const created = db.organizations.at(-1)!;
    assert.equal(created.name, "Acme Corp");
    // Derived server-side from the name — never taken from the client.
    assert.equal(created.slug, "acme-corp");

    const user = await storedUser(String(body.email))!;
    assert.equal(user.orgRole, "admin");
    assert.equal(user.organizationId, created.id);
    assert.equal(created.createdBy, user.id);
  });

  it("accepts project_manager as a senior role", async () => {
    const body = organization({ role: "project_manager" });
    const response = await server.anonymous().raw("POST", "/auth/signup", body);
    assert.equal(response.status, 201);

    const user = await storedUser(String(body.email))!;
    assert.equal(user.orgRole, "project_manager");
  });

  it("de-duplicates the slug across organizations with the same name", async () => {
    const first = organization({
      email: "first@example.com",
      organizationName: "Acme",
    });
    const second = organization({
      email: "second@example.com",
      organizationName: "Acme",
    });

    await server.anonymous().raw("POST", "/auth/signup", first);
    await server.anonymous().raw("POST", "/auth/signup", second);

    const slugs = (await testSnapshot()).organizations.map((entry) => entry.slug);
    assert.deepEqual(slugs, ["acme", "acme-2"]);
  });
});

/* -------------------------------------------- validation is authoritative -- */

describe("validation is server-side and authoritative", () => {
  it("requires an explicit account type", async () => {
    const anonymous = server.anonymous();

    const missing = await anonymous.raw("POST", "/auth/signup", {
      ...individual(),
      accountType: undefined,
    });
    assert.equal(missing.status, 400);

    const bogus = await anonymous.raw("POST", "/auth/signup", {
      ...individual(),
      accountType: "team",
    });
    assert.equal(bogus.status, 400);
    assert.match(bogus.data.error, /accountType/);
  });

  it("rejects organization-only fields on an individual signup", async () => {
    const response = await server
      .anonymous()
      .raw("POST", "/auth/signup", individual({ organizationName: "Sneaky Inc" }));

    assert.equal(response.status, 400);
    assert.match(response.data.error, /only valid for an organization/);
    assert.equal((await testSnapshot()).organizations.length, 0);
  });

  it("requires an organization name for an organization signup", async () => {
    const response = await server
      .anonymous()
      .raw("POST", "/auth/signup", organization({ organizationName: "" }));

    assert.equal(response.status, 400);
    assert.match(response.data.error, /organizationName/);
  });

  it("rejects any role outside the senior allowlist", async () => {
    const anonymous = server.anonymous();

    for (const role of ["super_admin", "member", "viewer", "team_lead"]) {
      const response = await anonymous.raw(
        "POST",
        "/auth/signup",
        organization({ role }),
      );
      assert.equal(response.status, 400, `role "${role}" must be refused`);
      // The message names the only two roles that exist for signup.
      assert.match(response.data.error, /admin, project_manager/);
    }
    assert.equal((await testSnapshot()).organizations.length, 0);
  });

  it("requires the terms to be accepted", async () => {
    const anonymous = server.anonymous();

    const declined = await anonymous.raw(
      "POST",
      "/auth/signup",
      individual({ acceptTerms: false }),
    );
    assert.equal(declined.status, 400);
    assert.match(declined.data.error, /terms/i);

    const absent = await anonymous.raw("POST", "/auth/signup", {
      ...individual(),
      acceptTerms: undefined,
    });
    assert.equal(absent.status, 400);
  });

  it("re-checks that the confirmation repeats the password", async () => {
    const response = await server.anonymous().raw("POST", "/auth/signup", {
      ...individual(),
      confirmPassword: "Different!123",
    });

    assert.equal(response.status, 400);
    assert.match(response.data.error, /do not match/i);
  });

  it("applies the organization password policy", async () => {
    const response = await server.anonymous().raw("POST", "/auth/signup", {
      ...individual(),
      password: "short",
      confirmPassword: "short",
    });

    assert.equal(response.status, 400);
    // The server's policy message, verbatim — the client checklist is
    // advisory precisely because this is the enforcement point.
    assert.match(response.data.error, /at least 12 characters/);
  });

  it("rejects a missing name and a malformed email", async () => {
    const anonymous = server.anonymous();

    const noName = await anonymous.raw("POST", "/auth/signup", {
      ...individual(),
      name: "   ",
    });
    assert.equal(noName.status, 400);
    assert.match(noName.data.error, /name/);

    const badEmail = await anonymous.raw("POST", "/auth/signup", {
      ...individual(),
      email: "not-an-email",
    });
    assert.equal(badEmail.status, 400);
    assert.match(badEmail.data.error, /valid email/);
  });
});

/* ------------------------------------------------------- duplicate safety -- */

describe("duplicate safety", () => {
  it("refuses a second account with the same email", async () => {
    const body = individual({ email: "taken@example.com" });
    const first = await server.anonymous().raw("POST", "/auth/signup", body);
    assert.equal(first.status, 201);

    const second = await server
      .anonymous()
      .raw("POST", "/auth/signup", individual({ email: "taken@example.com" }));

    assert.equal(second.status, 409);
    assert.equal(second.data.code, "conflict");
    assert.match(second.data.error, /already exists/);
    // Exactly one account exists for the address.
    assert.equal(
      (await testSnapshot()).users.filter((entry) => entry.email === "taken@example.com").length,
      1,
    );
  });

  it("treats emails case-insensitively for duplicates", async () => {
    await server
      .anonymous()
      .raw("POST", "/auth/signup", individual({ email: "ada@example.com" }));

    const response = await server
      .anonymous()
      .raw("POST", "/auth/signup", individual({ email: "ADA@EXAMPLE.COM" }));

    assert.equal(response.status, 409);
    assert.match(response.data.error, /already exists/);
  });
});

/* --------------------------------------------------- atomic creation (P4) -- */

/**
 * Plan §5.6: user, credential and organization must be consistent — an
 * organization never exists without its creator, and a creator never exists
 * without the credential that lets them sign in.
 *
 * Node is single-threaded and the signup handler is synchronous, so two
 * in-flight requests serialize *inside* `mutate` — the check-and-push cannot
 * be interleaved. These tests fire the requests together over HTTP anyway,
 * because that is the promise the API makes, and it is exactly the promise a
 * future refactor (an `await` between the check and the write, say) would
 * silently break.
 */
describe("atomic creation", () => {
  it("creates exactly one account when two requests race for one email", async () => {
    const email = "race@example.com";
    const anonymous = server.anonymous();

    const [first, second] = await Promise.all([
      anonymous.raw("POST", "/auth/signup", individual({ email })),
      anonymous.raw("POST", "/auth/signup", individual({ email })),
    ]);

    // One wins with 201; the loser gets the same 409 a later attempt would —
    // never two accounts, never a 500.
    assert.deepEqual([first.status, second.status].sort(), [201, 409]);
    assert.equal(
      (await testSnapshot()).users.filter((entry) => entry.email === email).length,
      1,
      "a race must not be able to create two accounts for one email",
    );
  });

  it("gives racing organizations with the same name distinct slugs", async () => {
    const anonymous = server.anonymous();

    const [first, second] = await Promise.all([
      anonymous.raw("POST", "/auth/signup", {
        ...organization({ email: "racer-one@example.com" }),
        organizationName: "Race Corp",
      }),
      anonymous.raw("POST", "/auth/signup", {
        ...organization({ email: "racer-two@example.com" }),
        organizationName: "Race Corp",
      }),
    ]);

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.deepEqual(
      (await testSnapshot()).organizations.map((entry) => entry.slug).sort(),
      ["race-corp", "race-corp-2"],
    );
  });

  it("never leaves an organization without its creator, or a creator without a credential", async () => {
    await server.anonymous().raw(
      "POST",
      "/auth/signup",
      organization({ email: "founder@example.com" }),
    );

    const db = (await testSnapshot());
    assert.equal(db.organizations.length, 1);
    for (const org of db.organizations) {
      const creator = db.users.find((entry) => entry.id === org.createdBy);
      assert.ok(creator, "every organization must have its creator");
      assert.equal(creator.organizationId, org.id);
      assert.ok(
        db.credentials[creator.id]?.passwordHash,
        "the creator must have the credential that lets them sign in",
      );
    }
  });
});

/* ------------------------------------------------------------ rate limit -- */

describe("rate limiting", () => {
  it("allows 3 signups per 5 minutes per IP, then refuses with Retry-After", async () => {
    // The plan's numbers, asserted so a silent config drift fails loudly.
    assert.equal(RULES.signup.max, 3);
    assert.equal(RULES.signup.windowMs, 5 * 60_000);

    setRateLimitsEnabled(true);
    resetRateLimits();
    try {
      const anonymous = server.anonymous();

      for (let attempt = 1; attempt <= RULES.signup.max; attempt += 1) {
        const response = await anonymous.raw("POST", "/auth/signup", individual());
        assert.equal(response.status, 201, `attempt ${attempt} should be accepted`);
      }

      const blocked = await anonymous.raw("POST", "/auth/signup", individual());
      assert.equal(blocked.status, 429);
      assert.equal(blocked.data.code, "rate_limited");

      // The header tells a client when to come back — asserted through raw
      // fetch because the test client exposes only status and body.
      const response = await fetch(`${server.url}/api/auth/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(individual()),
      });
      assert.equal(response.status, 429);
      const retryAfter = Number(response.headers.get("Retry-After"));
      assert.ok(
        Number.isFinite(retryAfter) && retryAfter > 0,
        "Retry-After must be a positive number of seconds",
      );
      assert.ok(retryAfter <= RULES.signup.windowMs / 1000);
    } finally {
      setRateLimitsEnabled(false);
      resetRateLimits();
    }
  });
});

/* -------------------------------------------- session integration (P6) -- */

/**
 * Plan §8 and tests 12–13: signup completion is *separate* from session
 * issuance. Every guard that stands between a password and a session — the
 * `disabled` check, enforced SSO, the MFA policy, the concurrent-session cap
 * — lives in `login()`, and a signup-created account must meet every one of
 * them exactly like an account an admin created by hand.
 *
 * The frontend half of this phase (`worksphere.signedOut` keeping the dev
 * bootstrap from re-provisioning a fresh signup) is covered in
 * `frontend/src/lib/api/http.test.ts` → `signUp`.
 */
describe("session integration", () => {
  it("creates no session state at all", async () => {
    const before = (await testSnapshot()).authSessions.length;

    const response = await server.anonymous().raw("POST", "/auth/signup", individual());

    assert.equal(response.status, 201);
    assert.equal(response.data.token, undefined, "signup issues no token");
    assert.equal(
      (await testSnapshot()).authSessions.length,
      before,
      "signup must not mint a session for anybody",
    );
  });

  it("still meets the organization's enforced SSO refusal", async () => {
    await setTestOrgSecurity({ ssoStatus: "enforced", ssoProvider: "okta" });
    const body = individual();
    await server.anonymous().raw("POST", "/auth/signup", body);

    const response = await server.anonymous().raw("POST", "/auth/login", {
      email: body.email,
      password: STRONG,
    });

    // The setting is enforced server-side regardless of how the account was
    // born — signup cannot be a side door around it.
    assert.equal(response.status, 401);
    assert.match(response.data.error, /requires okta/i);
  });

  it("still faces the MFA-required policy — a challenge, never a session", async () => {
    await setTestOrgSecurity({ mfaPolicy: "required" });
    const body = individual();
    await server.anonymous().raw("POST", "/auth/signup", body);

    const response = await server.anonymous().raw("POST", "/auth/login", {
      email: body.email,
      password: STRONG,
    });

    // The reason travels back so the UI can explain the pause; the token
    // does not — that is the bypass this test exists to refuse.
    assert.equal(response.data.mfaRequired, true);
    assert.ok(response.data.policyBlock, "the UI must learn why sign-in paused");
    assert.equal(response.data.token, undefined);
  });

  it("is still refused once an admin disables the account", async () => {
    const body = individual();
    await server.anonymous().raw("POST", "/auth/signup", body);
    await disableTestUserByEmail(String(body.email));

    const response = await server.anonymous().raw("POST", "/auth/login", {
      email: body.email,
      password: STRONG,
    });

    assert.equal(response.status, 401);
    assert.match(response.data.error, /disabled/i);
    assert.equal(response.data.token, undefined);
  });

  it("obeys the concurrent-session cap like every other account", async () => {
    await setTestOrgSecurity({ maxSessionsPerUser: 1 });
    const body = individual();
    await server.anonymous().raw("POST", "/auth/signup", body);

    const first = await server.anonymous().raw("POST", "/auth/login", {
      email: body.email,
      password: STRONG,
    });
    const second = await server.anonymous().raw("POST", "/auth/login", {
      email: body.email,
      password: STRONG,
    });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);

    // The cap evicts the least recently active session rather than refusing
    // the sign-in — either way, never more than the policy allows.
    const created = (await testSnapshot()).users.find((entry) => entry.email === body.email)!;
    const active = (await testSnapshot()).authSessions.filter(
      (entry) => entry.userId === created.id,
    );
    assert.equal(active.length, 1);
  });
});
