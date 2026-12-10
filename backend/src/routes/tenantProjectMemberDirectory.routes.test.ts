import "../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { insertMembership, setMembershipStatus } from "../database/repositories/memberships";
import { ADMIN, DEVELOPER, TEAM_LEAD, startServer, type TestServer } from "../test/harness";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

const orgA = "t4-directory-a";
const orgB = "t4-directory-b";
const actorId = ADMIN.userId;
const memberId = DEVELOPER.userId;
const otherId = TEAM_LEAD.userId;
const projectId = "t4-directory-p-a";
const route = "/tenant/projects/" + projectId + "/members";

async function fixtures() {
  const db = requireMongoDb();
  const createdAt = new Date().toISOString();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA }, { _id: orgB, slug: orgB },
  ]);
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({ organizationId, userId: actorId, role: "member", status: "active", createdAt });
  }
  await insertMembership({ organizationId: orgA, userId: memberId, role: "member", status: "active", createdAt });
  await insertMembership({ organizationId: orgA, userId: otherId, role: "member", status: "active", createdAt });
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: projectId, id: projectId, key: "T4DRA", organizationId: orgA, name: "Owned", status: "active", managerId: actorId, memberIds: [actorId, memberId, otherId] },
    { _id: "t4-directory-p-b", id: "t4-directory-p-b", key: "T4DRB", organizationId: orgB, name: "Foreign", status: "active", managerId: actorId, memberIds: [actorId] },
    { _id: "t4-directory-p-legacy", id: "t4-directory-p-legacy", key: "T4DRL", name: "Legacy", status: "active", managerId: actorId, memberIds: [actorId] },
    { _id: "t4-directory-p-denied", id: "t4-directory-p-denied", key: "T4DRD", organizationId: orgA, name: "Denied", status: "active", managerId: actorId, memberIds: [actorId] },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: projectId + ":" + actorId, organizationId: orgA, projectId, userId: actorId, roleId: "project_manager", overrides: { "project.view": "allow", "team.manage": "allow" } },
    { _id: projectId + ":" + memberId, organizationId: orgA, projectId, userId: memberId, roleId: "developer", overrides: { "project.view": "allow", "task.view": "allow" } },
    { _id: projectId + ":" + otherId, organizationId: orgA, projectId, userId: otherId, roleId: "developer", overrides: { "project.view": "allow", "task.view": "allow", "task.create": "allow" } },
    { _id: "t4-directory-p-b:" + actorId, organizationId: orgB, projectId: "t4-directory-p-b", userId: actorId, roleId: "project_manager", overrides: { "project.view": "allow" } },
    { _id: "t4-directory-p-denied:" + actorId, organizationId: orgA, projectId: "t4-directory-p-denied", userId: actorId, roleId: "project_manager", overrides: { "project.view": "deny" } },
  ]);
}

async function authorizedClient() {
  const client = await server.clientFor(ADMIN.email);
  await client.post("/auth/active-organization", { organizationId: orgA });
  return client;
}

describe("T4 tenant-owned project member directory", () => {
  it("requires login and a session-selected active organization", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("GET", route), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("GET", route), 403);
    await client.post("/auth/active-organization", { organizationId: orgA });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("GET", route), 403);
  });

  it("returns only role and access metadata with deterministic pagination", async () => {
    await fixtures();
    const client = await authorizedClient();
    const rows = await client.get<Array<{ userId: string; roleId: string; access: string }>>(route);
    assert.deepEqual(rows, [
      { userId: otherId, roleId: "developer", access: "contributor" },
      { userId: actorId, roleId: "project_manager", access: "manager" },
      { userId: memberId, roleId: "developer", access: "viewer" },
    ].sort((a, b) => a.userId.localeCompare(b.userId)));
    assert.equal(JSON.stringify(rows).includes("overrides"), false);
    assert.equal(JSON.stringify(rows).includes("password"), false);
    assert.deepEqual(await client.get(route + "?limit=1&offset=1"), [rows[1]]);
    assert.equal((await client.get<unknown[]>(route + "?limit=1&offset=3")).length, 0);
    assert.equal(await client.status("GET", route + "?limit=-1"), 400);
  });

  it("hides inactive organization members and does not use global user roles", async () => {
    await fixtures();
    await setMembershipStatus(orgA, memberId, "disabled");
    const client = await authorizedClient();
    const rows = await client.get<Array<{ userId: string }>>(route);
    assert.deepEqual(rows.map(row => row.userId), [actorId, otherId].sort());
  });

  it("denies foreign, legacy, missing and unauthorized project reads", async () => {
    await fixtures();
    const client = await authorizedClient();
    for (const [id, code] of [
      ["t4-directory-p-b", 404],
      ["t4-directory-p-legacy", 404],
      ["missing-project", 404],
      ["t4-directory-p-denied", 403],
    ] as const) {
      assert.equal(await client.status("GET", "/tenant/projects/" + id + "/members"), code, id);
    }
  });

  it("fails closed on foreign or unowned assignments and broken rosters", async () => {
    for (const owner of [orgB, undefined]) {
      await server.reset();
      await fixtures();
      const roles = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
      await roles.updateOne({ projectId, userId: memberId },
        owner ? { $set: { organizationId: owner } } : { $unset: { organizationId: "" } });
      const client = await authorizedClient();
      assert.equal(await client.status("GET", route), 409);
    }
    await server.reset();
    await fixtures();
    await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      { _id: projectId }, { $set: { memberIds: [actorId, memberId, memberId] } },
    );
    const client = await authorizedClient();
    assert.equal(await client.status("GET", route), 409);
  });

  it("rejects manager-role anomalies and revoked actor permission", async () => {
    await fixtures();
    const client = await authorizedClient();
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId, userId: memberId }, { $set: { roleId: "project_manager" } });
    assert.equal(await client.status("GET", route), 409);
    await assignments.updateOne({ projectId, userId: memberId }, { $set: { roleId: "developer" } });
    await assignments.updateOne({ projectId, userId: actorId }, { $set: { overrides: { "project.view": "deny" } } });
    assert.equal(await client.status("GET", route), 403);
  });

  it("keeps independently selected sessions in separate organizations", async () => {
    await fixtures();
    const a = await authorizedClient();
    const b = await server.clientFor(ADMIN.email);
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await b.status("GET", route + "?organizationId=" + orgA), 404);
    assert.deepEqual(await a.get(route), await a.get(route + "?limit=50"));
  });
});
