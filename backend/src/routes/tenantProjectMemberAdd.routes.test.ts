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

const orgA = "t4-member-add-a";
const orgB = "t4-member-add-b";
const actorId = ADMIN.userId;
const targetId = DEVELOPER.userId;
const foreignId = TEAM_LEAD.userId;
const route = "/tenant/projects/t4-member-add-p-a/members";

async function fixtures() {
  const db = requireMongoDb();
  const createdAt = new Date().toISOString();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA }, { _id: orgB, slug: orgB },
  ]);
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({ organizationId, userId: actorId, role: "member", status: "active", createdAt });
  }
  await insertMembership({ organizationId: orgA, userId: targetId, role: "member", status: "active", createdAt });
  await insertMembership({ organizationId: orgB, userId: foreignId, role: "member", status: "active", createdAt });
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: "t4-member-add-p-a", id: "t4-member-add-p-a", key: "T4MMA", name: "Owned", organizationId: orgA, status: "active", managerId: actorId, memberIds: [actorId], lastActivity: "" },
    { _id: "t4-member-add-p-denied", id: "t4-member-add-p-denied", key: "T4MMD", organizationId: orgA, status: "active", managerId: actorId, memberIds: [actorId] },
    { _id: "t4-member-add-p-archived", id: "t4-member-add-p-archived", key: "T4MMC", organizationId: orgA, status: "archived", managerId: actorId, memberIds: [actorId] },
    { _id: "t4-member-add-p-b", id: "t4-member-add-p-b", key: "T4MMB", organizationId: orgB, status: "active", managerId: actorId, memberIds: [actorId] },
    { _id: "t4-member-add-p-old", id: "t4-member-add-p-old", key: "T4MMO", status: "active", managerId: actorId, memberIds: [actorId] },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-member-add-p-a:user-5", organizationId: orgA, projectId: "t4-member-add-p-a", userId: actorId, roleId: "project_manager", overrides: { "team.manage": "allow" } },
    { _id: "t4-member-add-p-denied:user-5", organizationId: orgA, projectId: "t4-member-add-p-denied", userId: actorId, roleId: "project_manager", overrides: { "team.manage": "deny" } },
    { _id: "t4-member-add-p-archived:user-5", organizationId: orgA, projectId: "t4-member-add-p-archived", userId: actorId, roleId: "project_manager", overrides: { "team.manage": "allow" } },
    { _id: "t4-member-add-p-b:user-5", organizationId: orgB, projectId: "t4-member-add-p-b", userId: actorId, roleId: "project_manager", overrides: { "team.manage": "allow" } },
  ]);
}

async function assignments() {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments)
    .find({ projectId: "t4-member-add-p-a", userId: targetId }).toArray();
}
async function stored(id = "t4-member-add-p-a") {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: id });
}

describe("T4 tenant project member additions", () => {
  it("requires authentication and a session-selected organization", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("POST", route, { userId: targetId }), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("POST", route, { userId: targetId }), 403);
    assert.equal((await assignments()).length, 0);
  });

  it("atomically adds an active tenant member, read-only project role and roster entry", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const result = await client.raw("POST", route, {
      userId: targetId, organizationId: orgB, roleId: "admin",
      overrides: { "project.delete": "allow", "team.manage": "allow" },
    });
    assert.equal(result.status, 201);
    assert.deepEqual(result.data, { userId: targetId, projectId: "t4-member-add-p-a", roleId: "developer" });
    const roles = await assignments();
    assert.equal(roles.length, 1);
    assert.equal(roles[0].organizationId, orgA);
    assert.deepEqual(roles[0].overrides, { "project.view": "allow", "task.view": "allow" });
    const project = await stored();
    assert.deepEqual(project?.memberIds, [actorId, targetId]);
    assert.ok(project?.lastActivity);
    assert.equal(await client.status("POST", route, { userId: targetId }), 409);
    assert.equal((await assignments()).length, 1);
    assert.deepEqual((await stored())?.memberIds, [actorId, targetId]);
  });

  it("denies foreign, unregistered, disabled, and inactive organization users", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("POST", route, { userId: foreignId }), 404);
    assert.equal(await client.status("POST", route, { userId: "unknown-user" }), 404);
    await setMembershipStatus(orgA, targetId, "disabled");
    assert.equal(await client.status("POST", route, { userId: targetId }), 404);
    assert.equal((await assignments()).length, 0);
    assert.deepEqual((await stored())?.memberIds, [actorId]);
  });

  it("denies legacy, foreign, archived, and unauthorized projects", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [id, expected] of [
      ["t4-member-add-p-b", 404], ["t4-member-add-p-old", 404],
      ["missing", 404], ["t4-member-add-p-denied", 403],
      ["t4-member-add-p-archived", 409],
    ] as const) {
      assert.equal(await client.status("POST", "/tenant/projects/" + id + "/members", { userId: targetId }), expected, id);
    }
    assert.equal((await assignments()).length, 0);
  });

  it("uses explicit team.manage permission, not global role or unrelated project capability", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const roles = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await roles.updateOne({ projectId: "t4-member-add-p-a", userId: actorId }, { $set: { overrides: { "project.edit": "allow" } } });
    assert.equal(await client.status("POST", route, { userId: targetId }), 403);
    await roles.updateOne({ projectId: "t4-member-add-p-a", userId: actorId }, { $set: { overrides: { "team.manage": "allow" } }, $unset: { organizationId: "" } });
    assert.equal(await client.status("POST", route, { userId: targetId }), 403);
    assert.equal((await assignments()).length, 0);
  });

  it("rejects missing or malformed user IDs without mutating the project", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const payload of [{}, { userId: "" }, { userId: 123 }, { userId: [] }, { userId: "x".repeat(201) }]) {
      assert.equal(await client.status("POST", route, payload), 400);
    }
    assert.deepEqual((await stored())?.memberIds, [actorId]);
  });

  it("refuses unowned or foreign preexisting assignments instead of adopting them", async () => {
    for (const organizationId of [undefined, orgB]) {
      await server.reset();
      await fixtures();
      const db = requireMongoDb();
      await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertOne({
        _id: "t4-member-add-p-a:" + targetId, projectId: "t4-member-add-p-a",
        userId: targetId, roleId: "admin", ...(organizationId ? { organizationId } : {}),
        overrides: { "project.delete": "allow" },
      });
      const client = await server.clientFor(ADMIN.email);
      await client.post("/auth/active-organization", { organizationId: orgA });
      assert.equal(await client.status("POST", route, { userId: targetId }), 409);
      assert.deepEqual((await stored())?.memberIds, [actorId]);
      const assigned = await assignments();
      assert.equal(assigned.length, 1);
      assert.equal(assigned[0].roleId, "admin");
    }
  });

  it("keeps independently selected session organizations isolated and blocks revocation", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await b.status("POST", route, { userId: targetId, organizationId: orgA }), 404);
    assert.equal(await a.status("POST", "/tenant/projects/t4-member-add-p-b/members", { userId: targetId }), 404);
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await a.status("POST", route, { userId: targetId }), 403);
    assert.deepEqual((await stored())?.memberIds, [actorId]);
  });
});
