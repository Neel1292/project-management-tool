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

const orgA = "t4-list-a";
const orgB = "t4-list-b";
const actorId = ADMIN.userId;

async function fixtures() {
  const db = requireMongoDb();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA },
    { _id: orgB, slug: orgB },
  ]);
  const createdAt = new Date().toISOString();
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({
      userId: actorId, organizationId, role: "member", status: "active", createdAt,
    });
  }

  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: "t4-list-a1", id: "t4-list-a1", organizationId: orgA, key: "T4LISTA1", name: "Allowed one", status: "active", projectGit: { secret: "do-not-return" } },
    { _id: "t4-list-a2", id: "t4-list-a2", organizationId: orgA, key: "T4LISTA2", name: "No permission", status: "active" },
    { _id: "t4-list-a3", id: "t4-list-a3", organizationId: orgA, key: "T4LISTA3", name: "Allowed three", status: "active" },
    { _id: "t4-list-b1", id: "t4-list-b1", organizationId: orgB, key: "T4LISTB1", name: "Foreign tenant", status: "active" },
    { _id: "t4-list-legacy", id: "t4-list-legacy", key: "T4LISTOLD", name: "Unowned legacy", status: "active" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-list-a1:user-5", organizationId: orgA, projectId: "t4-list-a1", userId: actorId, roleId: "developer", overrides: { "project.view": "allow" } },
    { _id: "t4-list-a2:user-5", organizationId: orgA, projectId: "t4-list-a2", userId: actorId, roleId: "developer", overrides: { "project.view": "deny" } },
    { _id: "t4-list-a3:user-5", organizationId: orgA, projectId: "t4-list-a3", userId: actorId, roleId: "developer", overrides: { "project.view": "allow" } },
    { _id: "t4-list-b1:user-5", organizationId: orgB, projectId: "t4-list-b1", userId: actorId, roleId: "developer", overrides: { "project.view": "allow" } },
    { _id: "t4-list-legacy:user-5", projectId: "t4-list-legacy", userId: actorId, roleId: "developer", overrides: { "project.view": "allow" } },
  ]);
}

describe("T4 tenant project directory", () => {
  it("denies anonymous and session without a tenant", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("GET", "/tenant/projects"), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("GET", "/tenant/projects"), 403);
  });

  it("returns only explicitly authorized records, with projection and post-access pagination", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.deepEqual(await client.get("/tenant/projects?limit=1&offset=0"), [
      { id: "t4-list-a1", key: "T4LISTA1", name: "Allowed one", status: "active" },
    ]);
    assert.deepEqual(await client.get("/tenant/projects?limit=1&offset=1"), [
      { id: "t4-list-a3", key: "T4LISTA3", name: "Allowed three", status: "active" },
    ]);
    assert.deepEqual(await client.get("/tenant/projects?limit=1&offset=2"), []);
    const json = JSON.stringify(await client.get("/tenant/projects"));
    assert.equal(json.includes("do-not-return"), false);
    assert.equal(json.includes("Foreign tenant"), false);
    assert.equal(json.includes("No permission"), false);
    assert.equal(json.includes("Unowned legacy"), false);
  });

  it("does not trust query-selected organization or global admin role", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal((await client.get<unknown[]>("/tenant/projects?organizationId=" + orgB)).length, 2);
    await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments)
      .updateOne({ projectId: "t4-list-a1", userId: actorId }, { $unset: { organizationId: "" } });
    assert.deepEqual((await client.get<Array<{id:string}>>("/tenant/projects")).map(p => p.id), ["t4-list-a3"]);
  });

  it("honors revocation and independently selected sessions", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.deepEqual((await a.get<Array<{id:string}>>("/tenant/projects")).map(p => p.id), ["t4-list-a1", "t4-list-a3"]);
    assert.deepEqual((await b.get<Array<{id:string}>>("/tenant/projects")).map(p => p.id), ["t4-list-b1"]);
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await a.status("GET", "/tenant/projects"), 403);
    assert.deepEqual((await b.get<Array<{id:string}>>("/tenant/projects")).map(p => p.id), ["t4-list-b1"]);
  });

  it("bounds page size and rejects invalid pagination", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    // Existing listOptions clamps zero to one; never treat it as unbounded.
    assert.equal((await client.get<unknown[]>("/tenant/projects?limit=0")).length, 1);
    assert.equal(await client.status("GET", "/tenant/projects?limit=-1"), 400);
    assert.equal(await client.status("GET", "/tenant/projects?offset=-1"), 400);
  });
});
