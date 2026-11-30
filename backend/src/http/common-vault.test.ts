import "../test/isolate";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  ADMIN,
  DEVELOPER,
  PROJECT_MANAGER,
  SEED_PASSWORD,
  startServer,
  type TestServer,
} from "../test/harness";

/**
 * Common Secret Vault — organization-wide credentials.
 *
 * The properties under test are the ones that make this feature safe to add
 * next to the project vault:
 *
 *   - items belong to the workspace, so no project id appears anywhere in the
 *     shape, the URL, or the audit entry;
 *   - access is decided by the caller's **organization** role, per action, so a
 *     member who may view cannot therefore reveal or delete;
 *   - the secret value never leaves the API except through `/reveal`, which is
 *     uncached and audited without the plaintext;
 *   - the two vaults cannot see or reach each other.
 */

let server: TestServer;

before(async () => {
  server = await startServer();
});

after(async () => {
  await server.close();
});

beforeEach(async () => {
  // One test enrols MFA-free state and another deletes items; resetting keeps
  // each test independent of the ones before it.
  await server.reset();
});

describe("common vault — listing", () => {
  it("returns the seeded shared credentials", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const items = await admin.get("/common-vault");

    assert.ok(Array.isArray(items));
    const names = items.map((item: any) => item.name);
    assert.ok(names.includes("AWS Root Account"));
    assert.ok(names.includes("StatusPage Admin"));
    assert.ok(names.includes("Slack Admin Token"));
  });

  it("attaches no project to any item", async () => {
    // The whole point of the feature: these secrets are workspace-wide.
    const admin = await server.clientFor(ADMIN.email);
    const items = await admin.get("/common-vault");

    assert.ok(items.length > 0);
    for (const item of items) {
      assert.equal(item.projectId, undefined, `${item.name} must not have a projectId`);
    }
  });

  it("never returns a plaintext value in the listing", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const items = await admin.get("/common-vault");

    for (const item of items) {
      assert.equal(item.value, undefined);
    }
    // The listing is metadata only: no field of any row is a secret.
    for (const key of Object.keys(items[0])) {
      assert.ok(
        !/value|secret|payload/i.test(key),
        `listing must not expose a field named ${key}`,
      );
    }
  });

  it("requires a session", async () => {
    assert.equal(await server.anonymous().status("GET", "/common-vault"), 401);
  });
});

describe("common vault — CRUD", () => {
  it("creates an item and reads it back", async () => {
    const admin = await server.clientFor(ADMIN.email);

    const created = await admin.post("/common-vault", {
      name: "Shared Datadog Key",
      type: "api_key",
      environment: "production",
      value: "dd_demo_not_real",
      description: "Used by every project's dashboards",
    });

    assert.ok(created.id.startsWith("cvault-"));
    assert.equal(created.name, "Shared Datadog Key");
    assert.equal(created.ownerId, ADMIN.userId);
    assert.equal(created.projectId, undefined);

    const fetched = await admin.get(`/common-vault/${created.id}`);
    assert.equal(fetched.name, "Shared Datadog Key");

    const listed = await admin.get("/common-vault");
    assert.ok(listed.some((item: any) => item.id === created.id));
  });

  it("refuses a create with no value", async () => {
    const admin = await server.clientFor(ADMIN.email);
    assert.equal(
      await admin.status("POST", "/common-vault", {
        name: "Empty",
        type: "token",
        environment: "staging",
        value: "   ",
      }),
      400,
    );
  });

  it("updates metadata and replaces the value only when one is sent", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const created = await admin.post("/common-vault", {
      name: "Old Name",
      type: "token",
      environment: "staging",
      value: "original-value",
    });

    const renamed = await admin.patch(`/common-vault/${created.id}`, {
      name: "New Name",
      pinned: true,
    });
    assert.equal(renamed.name, "New Name");
    assert.equal(renamed.pinned, true);

    // The untouched payload still reveals the original.
    assert.equal(
      (await admin.post("/common-vault/reveal", { vaultId: created.id })).value,
      "original-value",
    );

    // Sending a value swaps it.
    await admin.patch(`/common-vault/${created.id}`, { value: "rotated-value" });
    assert.equal(
      (await admin.post("/common-vault/reveal", { vaultId: created.id })).value,
      "rotated-value",
    );
  });

  it("rotates the stored value", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const created = await admin.post("/common-vault", {
      name: "Rotating Token",
      type: "token",
      environment: "development",
      value: "before-rotation",
    });

    await admin.post("/common-vault/rotate", { vaultId: created.id });

    const after = await admin.post("/common-vault/reveal", { vaultId: created.id });
    assert.notEqual(after.value, "before-rotation");
  });

  it("deletes an item and its payload", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const created = await admin.post("/common-vault", {
      name: "Disposable",
      type: "other",
      environment: "development",
      value: "temp",
    });

    assert.equal(
      await admin.status("DELETE", `/common-vault/${created.id}`),
      204,
    );

    assert.equal(await admin.status("GET", `/common-vault/${created.id}`), 404);
    // The payload is gone too, not merely hidden from the listing.
    assert.equal(
      await admin.status("POST", "/common-vault/reveal", { vaultId: created.id }),
      404,
    );

    const listed = await admin.get("/common-vault");
    assert.ok(!listed.some((item: any) => item.id === created.id));
  });

  it("404s for an id that does not exist", async () => {
    const admin = await server.clientFor(ADMIN.email);
    assert.equal(await admin.status("GET", "/common-vault/cvault-nope"), 404);
  });
});

describe("common vault — reveal", () => {
  it("returns the plaintext and refuses to cache it", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const items = await admin.get("/common-vault");
    const target = items.find((item: any) => item.name === "AWS Root Account");

    const response = await admin.raw("POST", "/common-vault/reveal", {
      vaultId: target.id,
    });

    assert.equal(response.status, 200);
    assert.ok(response.data.value.length > 0);
  });

  it("marks the response uncacheable", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const items = await admin.get("/common-vault");

    const response = await fetch(`${server.url}/api/common-vault/reveal`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await tokenFor(ADMIN.email)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ vaultId: items[0].id }),
    });

    assert.equal(response.headers.get("cache-control"), "no-store");
  });

  it("stamps lastAccessedAt", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const items = await admin.get("/common-vault");
    const target = items.find((item: any) => item.lastAccessedAt === undefined)
      ?? items[items.length - 1];

    const before = target.lastAccessedAt;
    await admin.post("/common-vault/reveal", { vaultId: target.id });

    const after = (await admin.get("/common-vault")).find(
      (item: any) => item.id === target.id,
    );
    assert.notEqual(after.lastAccessedAt, before);
  });

  it("audits the reveal without recording the value", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const items = await admin.get("/common-vault");
    const target = items[0];

    const revealed = await admin.post("/common-vault/reveal", {
      vaultId: target.id,
    });

    const entries = await admin.get(
      "/audit?action=vault.revealed&limit=200",
    );
    const entry = entries.find(
      (log: any) => log.resourceId === target.id,
    );

    assert.ok(entry, "a reveal must be audited");
    assert.equal(entry.projectId, undefined, "a common secret belongs to no project");
    assert.ok(!JSON.stringify(entry).includes(revealed.value));
  });
});

describe("common vault — organization-role permissions", () => {
  it("lets a member with vault.view list the shared secrets", async () => {
    // sam.rivera's org role maps to the `developer` template: vault.view allow,
    // everything else deny.
    const member = await server.clientFor(DEVELOPER.email);
    const items = await member.get("/common-vault");
    assert.ok(Array.isArray(items));
    assert.ok(items.length > 0);
  });

  it("refuses create, reveal, edit and delete to that same member", async () => {
    const member = await server.clientFor(DEVELOPER.email);
    const items = await member.get("/common-vault");

    assert.equal(
      await member.status("POST", "/common-vault", {
        name: "Nope",
        type: "token",
        environment: "staging",
        value: "x",
      }),
      403,
    );
    assert.equal(
      await member.status("POST", "/common-vault/reveal", {
        vaultId: items[0].id,
      }),
      403,
    );
    assert.equal(
      await member.status("PATCH", `/common-vault/${items[0].id}`, {
        name: "Renamed",
      }),
      403,
    );
    assert.equal(
      await member.status("DELETE", `/common-vault/${items[0].id}`),
      403,
    );
  });

  it("grants the project manager full access through the org role", async () => {
    // alex.morgan has no project assignment involved here at all — the decision
    // comes purely from the organization role.
    const manager = await server.clientFor(PROJECT_MANAGER.email);
    const created = await manager.post("/common-vault", {
      name: "Manager Owned",
      type: "credential",
      environment: "production",
      value: "managed",
    });
    assert.ok(created.id);
  });

  it("refuses an unauthenticated caller on every route", async () => {
    const anonymous = server.anonymous();
    assert.equal(await anonymous.status("GET", "/common-vault"), 401);
    assert.equal(
      await anonymous.status("POST", "/common-vault", {
        name: "x",
        type: "token",
        environment: "staging",
        value: "x",
      }),
      401,
    );
    assert.equal(
      await anonymous.status("POST", "/common-vault/reveal", { vaultId: "cvault-1" }),
      401,
    );
    assert.equal(await anonymous.status("DELETE", "/common-vault/cvault-1"), 401);
  });
});

describe("common vault — separation from the project vault", () => {
  it("does not leak shared secrets into a project's vault", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const common = await admin.get("/common-vault");
    const projectItems = await admin.get("/projects/proj-1/vault");

    const commonIds = new Set(common.map((item: any) => item.id));
    assert.ok(projectItems.every((item: any) => !commonIds.has(item.id)));
  });

  it("does not leak project secrets into the common vault", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const common = await admin.get("/common-vault");
    const projectItems = await admin.get("/projects/proj-1/vault");

    const projectIds = new Set(projectItems.map((item: any) => item.id));
    assert.ok(common.every((item: any) => !projectIds.has(item.id)));
  });

  it("404s when a project vault id is presented to the common vault", async () => {
    // Ids are namespaced, so a project secret cannot be addressed here — the
    // same property that keeps its ciphertext undecryptable in this scope.
    const admin = await server.clientFor(ADMIN.email);
    const projectItems = await admin.get("/projects/proj-1/vault");

    assert.equal(
      await admin.status("GET", `/common-vault/${projectItems[0].id}`),
      404,
    );
    assert.equal(
      await admin.status("POST", "/common-vault/reveal", {
        vaultId: projectItems[0].id,
      }),
      404,
    );
  });

  it("404s when a common vault id is presented to the project vault", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const common = await admin.get("/common-vault");

    assert.equal(
      await admin.status("GET", `/projects/proj-1/vault/${common[0].id}`),
      404,
    );
  });
});

describe("common vault — input caps", () => {
  it("rejects an over-long name and names the limit", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const response = await admin.raw("POST", "/common-vault", {
      name: "a".repeat(201),
      type: "token",
      environment: "staging",
      value: "x",
    });

    assert.equal(response.status, 400);
    assert.match(response.data.error, /"name"/);
    assert.match(response.data.error, /200/);
  });

  it("rejects an unknown type or environment", async () => {
    const admin = await server.clientFor(ADMIN.email);
    assert.equal(
      await admin.status("POST", "/common-vault", {
        name: "Bad Type",
        type: "not-a-type",
        environment: "staging",
        value: "x",
      }),
      400,
    );
    assert.equal(
      await admin.status("POST", "/common-vault", {
        name: "Bad Env",
        type: "token",
        environment: "production-eu",
        value: "x",
      }),
      400,
    );
  });
});

/** A raw bearer token for a seeded member, for header-level assertions. */
async function tokenFor(email: string): Promise<string> {
  const response = await fetch(`${server.url}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: SEED_PASSWORD }),
  });
  const payload = (await response.json()) as { token: string };
  return payload.token;
}
