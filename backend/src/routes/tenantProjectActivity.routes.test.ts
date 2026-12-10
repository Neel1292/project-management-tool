import "../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { insertMembership, setMembershipStatus } from "../database/repositories/memberships";
import { ADMIN, startServer, type TestServer } from "../test/harness";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

const orgA = "t4-activity-a", orgB = "t4-activity-b";
const projectId = "t4-activity-p-a", actorId = ADMIN.userId;
const route = "/tenant/projects/" + projectId + "/activity";

async function fixtures() {
  const db = requireMongoDb();
  const createdAt = new Date().toISOString();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA }, { _id: orgB, slug: orgB },
  ]);
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({ organizationId, userId: actorId, role: "member", status: "active", createdAt });
  }
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: projectId, id: projectId, key: "T4ACA", organizationId: orgA, name: "Owned", status: "active" },
    { _id: "t4-activity-p-b", id: "t4-activity-p-b", key: "T4ACB", organizationId: orgB, name: "Foreign", status: "active" },
    { _id: "t4-activity-p-old", id: "t4-activity-p-old", key: "T4ACO", name: "Legacy", status: "active" },
    { _id: "t4-activity-p-denied", id: "t4-activity-p-denied", key: "T4ACD", organizationId: orgA, name: "Denied", status: "active" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: projectId + ":" + actorId, organizationId: orgA, projectId, userId: actorId, roleId: "developer", overrides: { "project.view": "allow" } },
    { _id: "t4-activity-p-b:" + actorId, organizationId: orgB, projectId: "t4-activity-p-b", userId: actorId, roleId: "developer", overrides: { "project.view": "allow" } },
    { _id: "t4-activity-p-denied:" + actorId, organizationId: orgA, projectId: "t4-activity-p-denied", userId: actorId, roleId: "developer", overrides: { "project.view": "deny" } },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.activity).insertMany([
    { _id: "t4-activity-1", id: "a1", organizationId: orgA, projectId, type: "member_added", title: "A", description: "First", userId: actorId, createdAt: "2026-12-01T08:00:00.000Z", metadata: { secret: "never disclose" } },
    { _id: "t4-activity-2", id: "a2", organizationId: orgA, projectId, type: "task_completed", title: "B", description: "Second", userId: actorId, createdAt: "2026-12-02T08:00:00.000Z" },
    { _id: "t4-activity-3", id: "a3", organizationId: orgA, projectId, type: "pr_created", title: "C", description: "Third", userId: actorId, createdAt: "2026-12-02T08:00:00.000Z" },
    { _id: "t4-activity-legacy", id: "legacy", projectId, type: "member_added", title: "Legacy", description: "Hidden", userId: actorId, createdAt: "2026-12-03T08:00:00.000Z" },
    { _id: "t4-activity-foreign", id: "foreign", organizationId: orgB, projectId, type: "member_added", title: "Foreign", description: "Hidden", userId: actorId, createdAt: "2026-12-04T08:00:00.000Z" },
    { _id: "t4-activity-secret", id: "secret", organizationId: orgA, projectId, type: "vault_updated", title: "Vault activity", description: "Hidden", userId: actorId, createdAt: "2026-12-05T08:00:00.000Z" },
    { _id: "t4-activity-other", id: "other", organizationId: orgA, projectId: "t4-activity-p-denied", type: "member_added", title: "Denied project", description: "Hidden", userId: actorId, createdAt: "2026-12-05T08:00:00.000Z" },
  ]);
}
async function clientA() {
  const client = await server.clientFor(ADMIN.email);
  await client.post("/auth/active-organization", { organizationId: orgA });
  return client;
}

describe("T4 tenant project activity", () => {
  it("requires login and a selected organization", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("GET", route), 401);
    assert.equal(await (await server.clientFor(ADMIN.email)).status("GET", route), 403);
  });

  it("returns only tenant-owned allowlisted activity with deterministic pagination", async () => {
    await fixtures();
    const client = await clientA();
    const rows = await client.get<Array<{ id: string; title: string }>>(route);
    assert.deepEqual(rows.map(row => row.id), ["a3", "a2", "a1"]);
    assert.equal(JSON.stringify(rows).includes("secret"), false);
    assert.equal(JSON.stringify(rows).includes("metadata"), false);
    assert.equal(JSON.stringify(rows).includes("Legacy"), false);
    assert.equal(JSON.stringify(rows).includes("Foreign"), false);
    assert.deepEqual(await client.get(route + "?limit=1&offset=1"), [rows[1]]);
    assert.equal((await client.get<unknown[]>(route + "?limit=1&offset=99")).length, 0);
    assert.equal(await client.status("GET", route + "?limit=-1"), 400);
  });

  it("denies foreign, unowned, missing and unauthorized projects", async () => {
    await fixtures();
    const client = await clientA();
    for (const [id, status] of [
      ["t4-activity-p-b", 404], ["t4-activity-p-old", 404],
      ["missing", 404], ["t4-activity-p-denied", 403],
    ] as const) {
      assert.equal(await client.status("GET", "/tenant/projects/" + id + "/activity"), status, id);
    }
  });

  it("fails closed on revoked membership or unowned project grants", async () => {
    await fixtures();
    const client = await clientA();
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId, userId: actorId }, { $unset: { organizationId: "" } });
    assert.equal(await client.status("GET", route), 403);
    await assignments.updateOne({ projectId, userId: actorId }, { $set: { organizationId: orgA } });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("GET", route), 403);
  });

  it("uses only the independently selected session organization", async () => {
    await fixtures();
    const a = await clientA();
    const b = await server.clientFor(ADMIN.email);
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await b.status("GET", route + "?organizationId=" + orgA), 404);
    assert.deepEqual((await a.get<Array<{ id: string }>>(route)).map(row => row.id), ["a3", "a2", "a1"]);
  });
});
