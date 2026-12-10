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

const orgA = "t4-docs-a", orgB = "t4-docs-b";
const projectId = "t4-docs-p-a", actorId = ADMIN.userId;
const route = "/tenant/projects/" + projectId + "/documents";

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
    { _id: projectId, id: projectId, key: "T4DPA", organizationId: orgA, status: "active" },
    { _id: "t4-docs-p-b", id: "t4-docs-p-b", key: "T4DPB", organizationId: orgB, status: "active" },
    { _id: "t4-docs-p-legacy", id: "t4-docs-p-legacy", key: "T4DPL", status: "active" },
    { _id: "t4-docs-p-denied", id: "t4-docs-p-denied", key: "T4DPD", organizationId: orgA, status: "active" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: projectId + ":" + actorId, projectId, userId: actorId, organizationId: orgA, roleId: "developer", overrides: { "project.view": "allow" } },
    { _id: "t4-docs-p-b:" + actorId, projectId: "t4-docs-p-b", userId: actorId, organizationId: orgB, roleId: "developer", overrides: { "project.view": "allow" } },
    { _id: "t4-docs-p-denied:" + actorId, projectId: "t4-docs-p-denied", userId: actorId, organizationId: orgA, roleId: "developer", overrides: { "project.view": "deny" } },
  ]);
  const base = {
    projectId, name: "Readme", type: "text", sizeLabel: "1 KB", updatedAt: "2026-12-02T08:00:00.000Z",
    version: "v1", folder: "Guides", pinned: false, access: "project", ownerId: actorId,
    previewText: "SECRET DOCUMENT CONTENT", storageKey: "SECRET STORAGE KEY",
  };
  await db.collection<AnyDoc>(COLLECTIONS.documents).insertMany([
    { ...base, _id: "t4-docs-doc-1", id: "doc-1", organizationId: orgA, updatedAt: "2026-12-01T08:00:00.000Z" },
    { ...base, _id: "t4-docs-doc-2", id: "doc-2", organizationId: orgA },
    { ...base, _id: "t4-docs-doc-3", id: "doc-3", organizationId: orgA },
    { ...base, _id: "t4-docs-doc-legacy", id: "legacy", previewText: "LEGACY PRIVATE" },
    { ...base, _id: "t4-docs-doc-foreign", id: "foreign", organizationId: orgB, previewText: "FOREIGN PRIVATE" },
    { ...base, _id: "t4-docs-doc-org", id: "org", organizationId: orgA, access: "organization", previewText: "ORG PRIVATE" },
    { ...base, _id: "t4-docs-doc-other", id: "other", organizationId: orgA, projectId: "t4-docs-p-denied", previewText: "DENIED PRIVATE" },
  ]);
}

async function clientA() {
  const client = await server.clientFor(ADMIN.email);
  await client.post("/auth/active-organization", { organizationId: orgA });
  return client;
}

describe("T4 tenant project document directory", () => {
  it("requires login and session-selected active organization", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("GET", route), 401);
    assert.equal(await (await server.clientFor(ADMIN.email)).status("GET", route), 403);
  });

  it("returns bounded project-only tenant metadata with deterministic sorting", async () => {
    await fixtures();
    const client = await clientA();
    const rows = await client.get<Array<{ id: string; name: string }>>(route);
    assert.deepEqual(rows.map(row => row.id), ["doc-3", "doc-2", "doc-1"]);
    assert.deepEqual(Object.keys(rows[0]).sort(), [
      "id", "projectId", "name", "type", "sizeLabel", "updatedAt", "version", "folder", "pinned",
    ].sort());
    assert.equal(JSON.stringify(rows).includes("SECRET"), false);
    assert.equal(JSON.stringify(rows).includes("previewText"), false);
    assert.equal(JSON.stringify(rows).includes("ownerId"), false);
    assert.equal(JSON.stringify(rows).includes("storageKey"), false);
    assert.equal(JSON.stringify(rows).includes("legacy"), false);
    assert.equal(JSON.stringify(rows).includes("foreign"), false);
    assert.equal(JSON.stringify(rows).includes('"org"'), false);
    assert.deepEqual(await client.get(route + "?limit=1&offset=1"), [rows[1]]);
    assert.equal((await client.get<unknown[]>(route + "?limit=1&offset=5")).length, 0);
    assert.equal(await client.status("GET", route + "?limit=-1"), 400);
  });

  it("rejects foreign, unowned, missing, and unauthorized parent projects", async () => {
    await fixtures();
    const client = await clientA();
    for (const [id, expected] of [
      ["t4-docs-p-b", 404], ["t4-docs-p-legacy", 404],
      ["t4-docs-p-denied", 403], ["missing", 404],
    ] as const) {
      assert.equal(await client.status("GET", "/tenant/projects/" + id + "/documents"), expected, id);
    }
  });

  it("fails closed on revoked membership and legacy role assignment", async () => {
    await fixtures();
    const client = await clientA();
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId, userId: actorId }, { $unset: { organizationId: "" } });
    assert.equal(await client.status("GET", route), 403);
    await assignments.updateOne({ projectId, userId: actorId }, { $set: { organizationId: orgA } });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("GET", route), 403);
  });

  it("isolates independent selected organizations and ignores query overrides", async () => {
    await fixtures();
    const a = await clientA();
    const b = await server.clientFor(ADMIN.email);
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await b.status("GET", route + "?organizationId=" + orgA), 404);
    assert.deepEqual((await a.get<Array<{ id: string }>>(route)).map(row => row.id), ["doc-3", "doc-2", "doc-1"]);
  });
});
