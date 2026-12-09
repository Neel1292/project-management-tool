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

const orgA = "t4-access-a";
const orgB = "t4-access-b";
const managerId = ADMIN.userId;
const memberId = DEVELOPER.userId;
const outsiderId = TEAM_LEAD.userId;
const projectId = "t4-access-p-a";
const route = "/tenant/projects/" + projectId + "/members/" + memberId + "/access";

async function fixtures() {
  const db = requireMongoDb();
  const createdAt = new Date().toISOString();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA }, { _id: orgB, slug: orgB },
  ]);
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({ organizationId, userId: managerId, role: "member", status: "active", createdAt });
  }
  await insertMembership({ organizationId: orgA, userId: memberId, role: "member", status: "active", createdAt });
  await insertMembership({ organizationId: orgB, userId: outsiderId, role: "member", status: "active", createdAt });
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: projectId, id: projectId, key: "T4ACA", organizationId: orgA, status: "active", managerId, memberIds: [managerId, memberId], lastActivity: "" },
    { _id: "t4-access-p-denied", id: "t4-access-p-denied", key: "T4ACD", organizationId: orgA, status: "active", managerId, memberIds: [managerId, memberId] },
    { _id: "t4-access-p-archived", id: "t4-access-p-archived", key: "T4ACC", organizationId: orgA, status: "archived", managerId, memberIds: [managerId, memberId] },
    { _id: "t4-access-p-b", id: "t4-access-p-b", key: "T4ACB", organizationId: orgB, status: "active", managerId, memberIds: [managerId, memberId] },
    { _id: "t4-access-p-legacy", id: "t4-access-p-legacy", key: "T4ACL", status: "active", managerId, memberIds: [managerId, memberId] },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: projectId + ":" + managerId, organizationId: orgA, projectId, userId: managerId, roleId: "project_manager", overrides: { "team.manage": "allow", "project.view": "allow" } },
    { _id: projectId + ":" + memberId, organizationId: orgA, projectId, userId: memberId, roleId: "developer", overrides: { "project.view": "allow", "task.view": "allow" } },
    { _id: "t4-access-p-denied:" + managerId, organizationId: orgA, projectId: "t4-access-p-denied", userId: managerId, roleId: "project_manager", overrides: { "team.manage": "deny" } },
    { _id: "t4-access-p-archived:" + managerId, organizationId: orgA, projectId: "t4-access-p-archived", userId: managerId, roleId: "project_manager", overrides: { "team.manage": "allow" } },
    { _id: "t4-access-p-b:" + managerId, organizationId: orgB, projectId: "t4-access-p-b", userId: managerId, roleId: "project_manager", overrides: { "team.manage": "allow" } },
  ]);
}
const db = () => requireMongoDb();
async function role() {
  return db().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne({ projectId, userId: memberId });
}
async function project() {
  return db().collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: projectId });
}
describe("T4 tenant project member access", () => {
  it("requires login and a selected organization", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("PATCH", route, { access: "viewer" }), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("PATCH", route, { access: "viewer" }), 403);
  });

  it("grants only the contributor preset and supports revoking it", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const promoted = await client.raw("PATCH", route, { access: "contributor", roleId: "project_manager", overrides: { "team.manage": "allow" }, organizationId: orgB });
    assert.equal(promoted.status, 200);
    assert.deepEqual(promoted.data, { projectId, userId: memberId, access: "contributor" });
    assert.deepEqual((await role())?.overrides, {
      "project.view": "allow", "task.view": "allow",
      "task.create": "allow", "task.edit": "allow", "task.move": "allow",
    });
    assert.equal((await role())?.roleId, "developer");
    assert.equal((await project())?.managerId, managerId);
    assert.ok((await project())?.lastActivity);
    assert.equal(await client.status("PATCH", route, { access: "viewer" }), 200);
    assert.deepEqual((await role())?.overrides, { "project.view": "allow", "task.view": "allow" });
  });

  it("never edits a manager assignment or the acting manager", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("PATCH", "/tenant/projects/" + projectId + "/members/" + managerId + "/access", { access: "viewer" }), 409);
    await db().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).updateOne(
      { projectId, userId: memberId }, { $set: { roleId: "project_manager" } });
    assert.equal(await client.status("PATCH", route, { access: "viewer" }), 409);
    assert.equal((await role())?.roleId, "project_manager");
  });

  it("denies cross-organization, legacy, missing, archived and permission-denied projects", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [id, expected] of [
      ["t4-access-p-b", 404], ["t4-access-p-legacy", 404],
      ["missing", 404], ["t4-access-p-denied", 403], ["t4-access-p-archived", 409],
    ] as const) {
      assert.equal(await client.status("PATCH", "/tenant/projects/" + id + "/members/" + memberId + "/access", { access: "viewer" }), expected, id);
    }
  });

  it("fails closed on unowned or foreign member assignments and inconsistent rosters", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const roles = db().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await roles.updateOne({ projectId, userId: memberId }, { $unset: { organizationId: "" } });
    assert.equal(await client.status("PATCH", route, { access: "contributor" }), 409);
    await roles.updateOne({ projectId, userId: memberId }, { $set: { organizationId: orgB } });
    assert.equal(await client.status("PATCH", route, { access: "contributor" }), 409);
    await roles.updateOne({ projectId, userId: memberId }, { $set: { organizationId: orgA } });
    await db().collection<AnyDoc>(COLLECTIONS.projects).updateOne({ _id: projectId }, { $set: { memberIds: [managerId] } });
    assert.equal(await client.status("PATCH", route, { access: "viewer" }), 409);
  });

  it("rejects inactive target and actor membership and revoked manager privilege", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    await setMembershipStatus(orgA, memberId, "disabled");
    assert.equal(await client.status("PATCH", route, { access: "viewer" }), 404);
    await setMembershipStatus(orgA, memberId, "active");
    await db().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).updateOne(
      { projectId, userId: managerId }, { $set: { overrides: { "project.edit": "allow" } } },
    );
    assert.equal(await client.status("PATCH", route, { access: "viewer" }), 403);
    await db().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).updateOne(
      { projectId, userId: managerId }, { $set: { overrides: { "team.manage": "allow" } } },
    );
    await setMembershipStatus(orgA, managerId, "disabled");
    assert.equal(await client.status("PATCH", route, { access: "viewer" }), 403);
  });

  it("rejects malformed access values and foreign session-selected tenant", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const body of [{}, { access: "admin" }, { access: "project_manager" }, { access: 2 }, { access: null }]) {
      assert.equal(await client.status("PATCH", route, body), 400);
    }
    const foreign = await server.clientFor(ADMIN.email);
    await foreign.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await foreign.status("PATCH", route, { access: "contributor", organizationId: orgA }), 404);
    assert.deepEqual((await role())?.overrides, { "project.view": "allow", "task.view": "allow" });
  });
});
