import { config } from "../config";
import { currentTotpCode } from "../domain/totp";

/**
 * Phase 22 security smoke test.
 *
 *   npm run smoke:security
 *
 * Covers the two things Phase 22 changed that must not silently break:
 *
 *   1. **Encryption at rest** — vault secrets decrypt correctly, and the file on
 *      disk contains no plaintext.
 *   2. **Real MFA + SSO enforcement** — a password alone never yields a session
 *      once a second factor applies, recovery codes work once each, and an
 *      enforced SSO policy refuses password login.
 *
 * Runs against a live server and restores the organization policy it changes, so
 * it is safe to run repeatedly and safe to run alongside `npm run smoke`.
 */

const base = `http://localhost:${config.port}/api`;

const ACCOUNTS = {
  admin: "riley.chen@worksphere.io",
  projectManager: "alex.morgan@worksphere.io",
};

let passed = 0;
const failures: string[] = [];
let token = "";

function record(ok: boolean, label: string, detail = ""): void {
  if (ok) {
    passed += 1;
    return;
  }
  failures.push(detail ? `${label} - ${detail}` : label);
}

async function call(
  method: string,
  path: string,
  body?: unknown,
  options: { token?: string | null; expect?: number } = {},
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {};
  const useToken = options.token === undefined ? token : options.token;
  if (useToken) headers.Authorization = `Bearer ${useToken}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (options.expect !== undefined && response.status !== options.expect) {
    record(
      false,
      `${method} ${path}`,
      `expected ${options.expect}, got ${response.status} ${JSON.stringify(data).slice(0, 140)}`,
    );
  }

  return { status: response.status, data };
}

async function section(title: string, run: () => Promise<void>): Promise<void> {
  process.stdout.write(`\n-- ${title}\n`);
  try {
    await run();
  } catch (error) {
    record(false, `${title} threw`, String(error));
  }
}

/** Reads the payload file so we can prove no plaintext survived. */
async function readPayloadFile(): Promise<string> {
  const fs = await import("node:fs");
  const path = await import("node:path");
  return fs.readFileSync(
    path.join(config.dataDir, "vault-payloads.json"),
    "utf8",
  );
}

async function main(): Promise<void> {
  await section("sign in", async () => {
    const login = await call("POST", "/auth/login", {
      email: ACCOUNTS.admin,
      password: config.seedPassword,
    });

    if (login.status === 200 && login.data.token) {
      token = login.data.token;
      record(true, "password login issued a session");
    } else {
      // MFA may already be active from a previous run; fall back to dev-session.
      const dev = await call("POST", "/auth/dev-session", undefined, { expect: 200 });
      token = dev.data.token;
      record(
        login.data.mfaRequired === true,
        "password login asked for a second factor",
        JSON.stringify(login.data).slice(0, 120),
      );
    }
  });

  await section("vault encryption at rest", async () => {
    const revealed = await call(
      "POST",
      "/projects/proj-1/vault/reveal",
      { vaultId: "vault-1" },
      { expect: 200 },
    );
    record(
      typeof revealed.data.value === "string" && revealed.data.value.length > 0,
      "a seeded secret still decrypts",
      JSON.stringify(revealed.data),
    );

    const raw = await readPayloadFile();
    record(!raw.includes(revealed.data.value), "the decrypted value is absent from the file");
    record(
      !/DEMO_NOT_REAL|postgres:\/\/demo|ssh-ed25519|whsec_demo|jwt_demo|redis:\/\//.test(raw),
      "no fixture plaintext survives anywhere in the payload file",
    );
    record(raw.includes('"alg": "aes-256-gcm"'), "payloads are sealed with AES-256-GCM");
    record(raw.includes('"keyId"'), "each payload records which master key wrapped it");

    // A secret must not be readable through the wrong project either.
    const crossed = await call(
      "POST",
      "/projects/proj-2/vault/reveal",
      { vaultId: "vault-1" },
      {},
    );
    record(crossed.status !== 200, "a secret cannot be read through another project", String(crossed.status));
  });

  let secret = "";
  let recoveryCodes: string[] = [];

  await section("mfa enrolment", async () => {
    const before = await call("GET", "/security/mfa", undefined, { expect: 200 });

    const enroll = await call("POST", "/security/mfa/enroll", {}, { expect: 200 });
    secret = enroll.data.secret ?? "";
    record(secret.length > 0, "enrolment returns a shared secret");
    record(
      String(enroll.data.provisioningUrl ?? "").startsWith("otpauth://totp/"),
      "enrolment returns an otpauth provisioning URL",
      enroll.data.provisioningUrl,
    );

    const pending = await call("GET", "/security/mfa", undefined, { expect: 200 });
    record(
      pending.data.enabled === false,
      "an unconfirmed secret enforces nothing yet",
      JSON.stringify(pending.data),
    );

    const wrong = await call("POST", "/security/mfa/confirm", { code: "000000" }, {});
    record(wrong.status === 400, "a wrong code cannot activate MFA", String(wrong.status));

    // This is exactly what an authenticator app computes from the same secret.
    const confirm = await call(
      "POST",
      "/security/mfa/confirm",
      { code: currentTotpCode(secret) },
      { expect: 200 },
    );
    recoveryCodes = confirm.data.recoveryCodes ?? [];
    record(recoveryCodes.length === 10, "confirming issues ten recovery codes", String(recoveryCodes.length));

    const active = await call("GET", "/security/mfa", undefined, { expect: 200 });
    record(active.data.enabled === true, "MFA reports as enabled after confirmation");
    record(
      active.data.recoveryCodesRemaining === 10,
      "all recovery codes start unused",
      String(active.data.recoveryCodesRemaining),
    );
    record(typeof before.data.enabled === "boolean", "status reports the previous state");
  });

  await section("mfa enforced at sign-in", async () => {
    await call("PATCH", "/security/settings", { mfaPolicy: "required" }, { expect: 200 });

    const first = await call(
      "POST",
      "/auth/login",
      { email: ACCOUNTS.admin, password: config.seedPassword },
      { expect: 200 },
    );
    record(first.data.mfaRequired === true, "an enrolled member is challenged");
    record(
      typeof first.data.challengeToken === "string" && first.data.challengeToken.length > 20,
      "step one returns a challenge instead of a session",
    );
    record(first.data.token === undefined, "step one returns no usable token");

    const challenge = first.data.challengeToken;

    const bad = await call("POST", "/auth/mfa/verify", { challengeToken: challenge, code: "111111" }, {});
    record(bad.status === 401, "a wrong code is rejected", String(bad.status));

    // A fresh challenge, because the wrong attempt kept the original alive.
    const retry = await call(
      "POST",
      "/auth/login",
      { email: ACCOUNTS.admin, password: config.seedPassword },
      { expect: 200 },
    );

    const ok = await call(
      "POST",
      "/auth/mfa/verify",
      { challengeToken: retry.data.challengeToken, code: currentTotpCode(secret) },
      { expect: 200 },
    );
    record(ok.data.method === "totp", "the authenticator code was accepted", ok.data.method);
    record(typeof ok.data.token === "string", "step two issues the real session");

    // The challenge must be single-use.
    const replay = await call(
      "POST",
      "/auth/mfa/verify",
      { challengeToken: retry.data.challengeToken, code: currentTotpCode(secret) },
      {},
    );
    record(replay.status === 401, "a challenge cannot be replayed", String(replay.status));

    // Recovery codes work once each.
    const r1 = await call(
      "POST",
      "/auth/login",
      { email: ACCOUNTS.admin, password: config.seedPassword },
      { expect: 200 },
    );
    const viaRecovery = await call(
      "POST",
      "/auth/mfa/verify",
      { challengeToken: r1.data.challengeToken, code: recoveryCodes[0] },
      { expect: 200 },
    );
    record(viaRecovery.data.method === "recovery", "a recovery code signs in", viaRecovery.data.method);

    const r2 = await call(
      "POST",
      "/auth/login",
      { email: ACCOUNTS.admin, password: config.seedPassword },
      { expect: 200 },
    );
    const reuse = await call(
      "POST",
      "/auth/mfa/verify",
      { challengeToken: r2.data.challengeToken, code: recoveryCodes[0] },
      {},
    );
    record(reuse.status === 401, "a spent recovery code is refused", String(reuse.status));

    const after = await call("GET", "/security/mfa", undefined, { expect: 200 });
    record(
      after.data.recoveryCodesRemaining === 9,
      "using a recovery code consumes it",
      String(after.data.recoveryCodesRemaining),
    );
  });

  await section("policy: required without enrolment", async () => {
    // A member with no enrolment cannot get in when MFA is required.
    const blocked = await call(
      "POST",
      "/auth/login",
      { email: ACCOUNTS.projectManager, password: config.seedPassword },
      {},
    );
    record(
      blocked.status === 200 && blocked.data.policyBlock,
      "an unenrolled member is blocked with an explanation",
      JSON.stringify(blocked.data).slice(0, 120),
    );
    record(blocked.data.token === undefined, "a blocked member receives no token");
  });

  await section("policy: optional lets others through", async () => {
    await call("PATCH", "/security/settings", { mfaPolicy: "optional" }, { expect: 200 });

    const other = await call(
      "POST",
      "/auth/login",
      { email: ACCOUNTS.projectManager, password: config.seedPassword },
      { expect: 200 },
    );
    record(other.data.mfaRequired === false, "an unenrolled member signs in under optional");
    record(typeof other.data.token === "string", "optional policy issues a session");

    const enrolled = await call(
      "POST",
      "/auth/login",
      { email: ACCOUNTS.admin, password: config.seedPassword },
      { expect: 200 },
    );
    record(
      enrolled.data.mfaRequired === true,
      "optional still challenges members who enrolled",
    );
  });

  await section("policy: sso enforced", async () => {
    await call(
      "PATCH",
      "/security/settings",
      { ssoProvider: "Okta (WorkSphere)", ssoStatus: "enforced" },
      { expect: 200 },
    );

    const denied = await call(
      "POST",
      "/auth/login",
      { email: ACCOUNTS.admin, password: config.seedPassword },
      { expect: 401 },
    );
    record(
      String(denied.data.error ?? "").includes("Okta"),
      "enforced SSO refuses password sign-in and names the provider",
      denied.data.error,
    );

    await call("PATCH", "/security/settings", { ssoStatus: "configured" }, { expect: 200 });
    const allowed = await call(
      "POST",
      "/auth/login",
      { email: ACCOUNTS.admin, password: config.seedPassword },
      {},
    );
    record(
      allowed.data.mfaRequired === true,
      "relaxing SSO back to configured restores password sign-in",
      JSON.stringify(allowed.data).slice(0, 100),
    );
  });

  await section("cleanup", async () => {
    await call("PATCH", "/security/settings", { mfaPolicy: "optional" }, { expect: 200 });
    const off = await call(
      "POST",
      "/security/mfa/disable",
      { code: currentTotpCode(secret) },
      { expect: 200 },
    );
    record(off.data.ok === true, "MFA can be turned off with a valid code");

    const status = await call("GET", "/security/mfa", undefined, { expect: 200 });
    record(status.data.enabled === false, "MFA reports disabled afterwards");
  });

  process.stdout.write(`\n${"-".repeat(60)}\n`);
  if (failures.length === 0) {
    process.stdout.write(`security smoke passed - ${passed} checks\n\n`);
    return;
  }

  process.stdout.write(
    `security smoke failed - ${passed} passed, ${failures.length} failed\n`,
  );
  for (const failure of failures) process.stdout.write(`  - ${failure}\n`);
  process.stdout.write("\n");
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});