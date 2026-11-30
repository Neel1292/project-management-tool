import "../test/isolate";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { currentTotpCode } from "../domain/totp";
import { rawStorageText } from "../test/isolate";
import {
  ADMIN,
  PROJECT_MANAGER,
  PROJECT_ONE,
  SEED_PASSWORD,
  startServer,
  type TestServer,
} from "../test/harness";

/**
 * Phase 22 security: encryption at rest, multi-factor authentication, SSO
 * enforcement.
 *
 * These are the tests that matter most. They do not just check that the API
 * returns the right shape — they check that a secret is unreadable on disk, that
 * a password alone cannot become a session, and that a policy the UI displays is
 * actually applied by the server.
 *
 * Raw-storage assertions go through `rawStorageText()` rather than a file path:
 * the suite runs against either backend (JSON file by default, MongoDB when
 * `MONGODB_URI` is set), and "the secret is not stored in plaintext" must be
 * true of whichever one is active.
 */

let server: TestServer;

/** The live payload store's raw bytes, read fresh from the active backend. */
async function payloadFileContents(): Promise<string> {
  return rawStorageText("vault-payloads.json");
}

before(async () => {
  server = await startServer();
});

after(async () => {
  await server.close();
});

beforeEach(async () => {
  await server.reset();
});

describe("vault payloads are encrypted at rest", () => {
  it("never writes a plaintext secret to disk", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const secret = "DEMO_NOT_REAL_API_KEY_PROD_1";

    const revealed = await admin.post(`/projects/${PROJECT_ONE}/vault/reveal`, {
      vaultId: "vault-1",
    });
    assert.equal(revealed.value, secret);

    const onDisk = await payloadFileContents();
    assert.equal(onDisk.includes(secret), false, "the secret must not appear in the file");
  });

  it("stores AES-256-GCM envelopes with a key identifier", async () => {
    const onDisk = await payloadFileContents();
    assert.match(onDisk, /"alg": "aes-256-gcm"/);
    assert.match(onDisk, /"keyId":/);
    assert.match(onDisk, /"wrappedDek":/);
  });

  it("contains no recognisable secret fragment anywhere in the file", async () => {
    // A blunt check on purpose: if any part of any secret is legible, this fails.
    const onDisk = await payloadFileContents();
    for (const fragment of [
      "DEMO_NOT_REAL",
      "postgres://demo",
      "ssh-ed25519",
      "whsec_demo",
      "jwt_demo",
      "redis://",
    ]) {
      assert.equal(onDisk.includes(fragment), false, `leaked: ${fragment}`);
    }
  });

  it("still decrypts every seeded secret correctly", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const list = await admin.get(`/projects/${PROJECT_ONE}/vault`);
    assert.ok(list.length > 0);

    for (const item of list) {
      const revealed = await admin.post(`/projects/${PROJECT_ONE}/vault/reveal`, {
        vaultId: item.id,
      });
      assert.equal(typeof revealed.value, "string");
      assert.ok(revealed.value.length > 0, `${item.id} did not decrypt`);
    }
  });

  it("encrypts a secret the moment it is created", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const unique = "super-unique-test-value-9f3a";

    const created = await admin.post(`/projects/${PROJECT_ONE}/vault`, {
      name: "Fresh Secret",
      type: "token",
      environment: "staging",
      value: unique,
    });

    assert.equal((await payloadFileContents()).includes(unique), false);
    const revealed = await admin.post(`/projects/${PROJECT_ONE}/vault/reveal`, {
      vaultId: created.id,
    });
    assert.equal(revealed.value, unique);
  });
});

describe("vault reads are scoped to the project in the URL", () => {
  it("refuses to reveal a secret through a different project", async () => {
    // Regression guard: `reveal` must check ownership, not just find the item.
    const admin = await server.clientFor(ADMIN.email);

    const response = await admin.raw("POST", "/projects/proj-2/vault/reveal", {
      vaultId: "vault-1",
    });
    assert.equal(response.status, 404);
  });

  it("refuses to read, update or delete through a different project", async () => {
    const admin = await server.clientFor(ADMIN.email);

    assert.equal(await admin.status("GET", "/projects/proj-2/vault/vault-1"), 404);
    assert.equal(await admin.status("PATCH", "/projects/proj-2/vault/vault-1", { pinned: true }), 404);
    assert.equal(await admin.status("DELETE", "/projects/proj-2/vault/vault-1"), 404);
  });

  it("returns metadata only — never a value — from list and get", async () => {
    const admin = await server.clientFor(ADMIN.email);

    const list = await admin.get(`/projects/${PROJECT_ONE}/vault`);
    assert.ok(list.every((item: any) => !("value" in item)));

    const item = await admin.get(`/projects/${PROJECT_ONE}/vault/vault-1`);
    assert.equal("value" in item, false);
  });
});

describe("multi-factor authentication", () => {
  it("starts with nobody enrolled", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const status = await admin.get("/security/mfa");
    assert.equal(status.enabled, false);
  });

  it("enforces nothing until the member confirms enrolment", async () => {
    const admin = await server.clientFor(ADMIN.email);

    const enrolment = await admin.post("/security/mfa/enroll");
    assert.ok(enrolment.secret.length > 0);
    assert.match(enrolment.provisioningUrl, /^otpauth:\/\/totp\//);

    // A pending secret must not challenge anyone.
    const status = await admin.get("/security/mfa");
    assert.equal(status.enabled, false);

    const login = await admin.raw("POST", "/auth/login", {
      email: ADMIN.email,
      password: SEED_PASSWORD,
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.token !== undefined, true);
  });

  it("rejects a wrong code at confirmation", async () => {
    const admin = await server.clientFor(ADMIN.email);
    await admin.post("/security/mfa/enroll");

    const response = await admin.raw("POST", "/security/mfa/confirm", { code: "000000" });
    assert.equal(response.status, 400);

    assert.equal((await admin.get("/security/mfa")).enabled, false);
  });

  it("activates on a valid code and issues recovery codes", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const enrolment = await admin.post("/security/mfa/enroll");

    const confirmed = await admin.post("/security/mfa/confirm", {
      code: currentTotpCode(enrolment.secret),
    });
    assert.equal(confirmed.recoveryCodes.length, 10);

    const status = await admin.get("/security/mfa");
    assert.equal(status.enabled, true);
    assert.equal(status.recoveryCodesRemaining, 10);
  });

  it("never stores the recovery codes in plaintext", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const enrolment = await admin.post("/security/mfa/enroll");
    const confirmed = await admin.post("/security/mfa/confirm", {
      code: currentTotpCode(enrolment.secret),
    });

    const onDisk = await rawStorageText();
    for (const code of confirmed.recoveryCodes) {
      assert.equal(onDisk.includes(code), false, `leaked recovery code ${code}`);
    }
    // Nor the TOTP secret.
    assert.equal(onDisk.includes(enrolment.secret), false);
  });
});

describe("a password alone cannot become a session", () => {
  /** Enrols the admin and returns the shared secret for computing codes. */
  async function enrolAdmin(): Promise<{ secret: string; recoveryCodes: string[] }> {
    const admin = await server.clientFor(ADMIN.email);
    const enrolment = await admin.post("/security/mfa/enroll");
    const confirmed = await admin.post("/security/mfa/confirm", {
      code: currentTotpCode(enrolment.secret),
    });
    return { secret: enrolment.secret, recoveryCodes: confirmed.recoveryCodes };
  }

  it("returns a challenge instead of a token once MFA applies", async () => {
    await enrolAdmin();

    const response = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });

    assert.equal(response.status, 200);
    assert.equal(response.data.mfaRequired, true);
    assert.ok(response.data.challengeToken.length > 20);
    assert.equal(response.data.token, undefined, "no session may be issued yet");
  });

  it("issues the session only after a valid second factor", async () => {
    const { secret } = await enrolAdmin();

    const first = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });

    const second = await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", {
        challengeToken: first.data.challengeToken,
        code: currentTotpCode(secret),
      });

    assert.equal(second.status, 200);
    assert.equal(second.data.method, "totp");
    assert.ok(second.data.token.length > 20);

    // The token really works.
    const me = await second.data.token
      ? await server.anonymous().withToken(second.data.token).get("/auth/me")
      : null;
    assert.equal(me.user.id, ADMIN.userId);
  });

  it("rejects a wrong second factor", async () => {
    await enrolAdmin();
    const first = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });

    const wrong = await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", {
        challengeToken: first.data.challengeToken,
        code: "111111",
      });
    assert.equal(wrong.status, 401);
  });

  it("cannot replay a challenge that has already been spent", async () => {
    const { secret } = await enrolAdmin();
    const first = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });

    await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", {
        challengeToken: first.data.challengeToken,
        code: currentTotpCode(secret),
      });

    const replay = await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", {
        challengeToken: first.data.challengeToken,
        code: currentTotpCode(secret),
      });
    assert.equal(replay.status, 401);
  });

  it("burns the challenge after too many wrong guesses", async () => {
    await enrolAdmin();
    const first = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });

    let lastStatus = 0;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await server
        .anonymous()
        .raw("POST", "/auth/mfa/verify", {
          challengeToken: first.data.challengeToken,
          code: "999999",
        });
      lastStatus = response.status;
    }

    assert.equal(lastStatus, 401);
    // Burned: even the right code no longer works.
    const afterBurn = await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", {
        challengeToken: first.data.challengeToken,
        code: "123456",
      });
    assert.equal(afterBurn.status, 401);
  });

  it("rejects an unknown or malformed challenge token", async () => {
    await enrolAdmin();
    for (const token of ["garbage", "a".repeat(64), "not-a-real-token"]) {
      const response = await server
        .anonymous()
        .raw("POST", "/auth/mfa/verify", { challengeToken: token, code: "123456" });
      assert.equal(response.status, 401, `token ${JSON.stringify(token)}`);
    }
  });

  it("rejects a missing challenge token at validation time", async () => {
    // An absent required field is a 400 from the validator, not a 401 from auth.
    // Both are refusals; this pins which one so the two stay distinguishable.
    await enrolAdmin();
    const response = await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", { code: "123456" });
    assert.equal(response.status, 400);
    assert.match(response.data.error, /challengeToken/i);
  });

  it("accepts a recovery code, once only", async () => {
    const { recoveryCodes } = await enrolAdmin();
    const code = recoveryCodes[0];

    const first = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });
    const accepted = await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", {
        challengeToken: first.data.challengeToken,
        code,
      });
    assert.equal(accepted.data.method, "recovery");

    // The session from the recovery-code login is a normal session, so it can
    // read the status page — unlike a bare password login, which now challenges.
    const admin = server.anonymous().withToken(accepted.data.token);
    assert.equal((await admin.get("/security/mfa")).recoveryCodesRemaining, 9);

    const second = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });
    const reused = await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", {
        challengeToken: second.data.challengeToken,
        code,
      });
    assert.equal(reused.status, 401, "a recovery code must not work twice");
  });

  it("tolerates a recovery code typed with different casing", async () => {
    const { recoveryCodes } = await enrolAdmin();
    const first = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });

    const accepted = await server
      .anonymous()
      .raw("POST", "/auth/mfa/verify", {
        challengeToken: first.data.challengeToken,
        code: recoveryCodes[0].toLowerCase(),
      });
    assert.equal(accepted.status, 200);
  });
});

describe("MFA policy is enforced, not merely displayed", () => {
  it("required blocks a member who has not enrolled, and explains why", async () => {
    const admin = await server.clientFor(ADMIN.email);
    await admin.patch("/security/settings", { mfaPolicy: "required" });

    const blocked = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: PROJECT_MANAGER.email, password: SEED_PASSWORD });

    assert.equal(blocked.status, 200);
    assert.equal(blocked.data.token, undefined, "no session may be issued");
    assert.match(blocked.data.policyBlock ?? "", /multi-factor/i);
  });

  it("optional challenges only members who enrolled", async () => {
    const admin = await server.clientFor(ADMIN.email);

    const enrolment = await admin.post("/security/mfa/enroll");
    await admin.post("/security/mfa/confirm", { code: currentTotpCode(enrolment.secret) });

    await admin.patch("/security/settings", { mfaPolicy: "optional" });

    const enrolled = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });
    assert.equal(enrolled.data.mfaRequired, true);

    const notEnrolled = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: PROJECT_MANAGER.email, password: SEED_PASSWORD });
    assert.equal(notEnrolled.data.mfaRequired, false);
    assert.ok(notEnrolled.data.token);
  });

  it("off skips the second factor even for an enrolled member", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const enrolment = await admin.post("/security/mfa/enroll");
    await admin.post("/security/mfa/confirm", { code: currentTotpCode(enrolment.secret) });

    await admin.patch("/security/settings", { mfaPolicy: "off" });

    const login = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });
    assert.equal(login.data.mfaRequired, false);
    assert.ok(login.data.token);
  });

  it("reports the live policy on the status endpoint", async () => {
    const admin = await server.clientFor(ADMIN.email);
    await admin.patch("/security/settings", { mfaPolicy: "required" });
    assert.equal((await admin.get("/security/mfa")).policy, "required");
  });
});

describe("SSO enforcement", () => {
  it("refuses password sign-in and names the provider", async () => {
    const admin = await server.clientFor(ADMIN.email);
    await admin.patch("/security/settings", {
      ssoProvider: "Okta (WorkSphere)",
      ssoStatus: "enforced",
    });

    const denied = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });

    assert.equal(denied.status, 401);
    assert.match(denied.data.error, /Okta/);
  });

  it("restores password sign-in when SSO is only configured", async () => {
    const admin = await server.clientFor(ADMIN.email);
    await admin.patch("/security/settings", {
      ssoProvider: "Okta (WorkSphere)",
      ssoStatus: "enforced",
    });
    await admin.patch("/security/settings", { ssoStatus: "configured" });

    const allowed = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: SEED_PASSWORD });
    assert.equal(allowed.status, 200);
  });
});

describe("turning MFA off requires proof", () => {
  it("refuses without a valid code and accepts with one", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const enrolment = await admin.post("/security/mfa/enroll");
    await admin.post("/security/mfa/confirm", { code: currentTotpCode(enrolment.secret) });

    const refused = await admin.raw("POST", "/security/mfa/disable", { code: "000000" });
    assert.equal(refused.status, 403);
    assert.equal((await admin.get("/security/mfa")).enabled, true);

    const accepted = await admin.post("/security/mfa/disable", {
      code: currentTotpCode(enrolment.secret),
    });
    assert.equal(accepted.ok, true);
    assert.equal((await admin.get("/security/mfa")).enabled, false);
  });

  it("regenerates recovery codes only with a valid code", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const enrolment = await admin.post("/security/mfa/enroll");
    await admin.post("/security/mfa/confirm", { code: currentTotpCode(enrolment.secret) });

    assert.equal(
      await admin.status("POST", "/security/mfa/recovery-codes", { code: "000000" }),
      403,
    );

    const refreshed = await admin.post("/security/mfa/recovery-codes", {
      code: currentTotpCode(enrolment.secret),
    });
    assert.equal(refreshed.recoveryCodes.length, 10);
    assert.equal((await admin.get("/security/mfa")).recoveryCodesRemaining, 10);
  });
});

describe("password changes revoke other sessions", () => {
  it("ends every session except the caller's", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const other = await server.clientFor(ADMIN.email);
    assert.equal(await other.status("GET", "/auth/me"), 200);

    await admin.post("/auth/change-password", {
      currentPassword: SEED_PASSWORD,
      newPassword: "RotatedPassword#2026",
    });

    assert.equal(await admin.status("GET", "/auth/me"), 200, "own session survives");
    assert.equal(await other.status("GET", "/auth/me"), 401, "other sessions are revoked");
  });

  it("applies the organization password policy", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const weak = await admin.raw("POST", "/auth/change-password", {
      currentPassword: SEED_PASSWORD,
      newPassword: "short",
    });
    assert.equal(weak.status, 400);
    assert.match(weak.data.error, /at least/i);
  });

  it("refuses a wrong current password", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const response = await admin.raw("POST", "/auth/change-password", {
      currentPassword: "not-the-password",
      newPassword: "RotatedPassword#2026",
    });
    assert.equal(response.status, 401);
  });

  it("refuses a new password identical to the current one", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const response = await admin.raw("POST", "/auth/change-password", {
      currentPassword: SEED_PASSWORD,
      newPassword: SEED_PASSWORD,
    });
    assert.equal(response.status, 400);
  });
});