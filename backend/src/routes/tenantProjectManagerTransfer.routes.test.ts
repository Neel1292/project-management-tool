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

const orgA = "t4-manager-a";
const orgB = "t4-manager-b";
const actorId = ADMIN.userId;
const targetId = DEVELOPER.userId;
const outsiderId = TEAM_LEAD.userId;
const projectId = "t4-manager-p-a";
const route = "/tenant/projects/" + projectId + "/manager";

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
  await insertMembership({ organizationId: orgB, userId: outsiderId, role: "member", status: "active", createdAt });
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: projectId, id: projectId, key: "T4MGA", organizationId: orgA, status: "active", managerId: actorId, memberIds: [actorId, targetId], lastActivity: "" },
    { _id: "t4-manager-p-denied", id: "t4-manager-p-denied", key: "T4MGD", organizationId: orgA, status: "active", managerId: actorId, memberIds: [actorId, targetId] },
    { _id: "t4-manager-p-archived", id: "t4-manager-p-archived", key: "T4MGC", organizationId: orgA, status: "archived", managerId: actorId, memberIds: [actorId, targetId] },
    { _id: "t4-manager-p-b", id: "t4-manager-p-b", key: "T4MGB", organizationId: orgB, status: "active", managerId: actorId, memberIds: [actorId, targetId] },
    { _id: "t4-manager-p-legacy", id: "t4-manager-p-legacy", key: "T4MGL", status: "active", managerId: actorId, memberIds: [actorId, targetId] },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: projectId + ":" + actorId, organizationId: orgA, projectId, userId: actorId, roleId: "project_manager", overrides: { "team.manage": "allow", "project.view": "allow", "project.edit": "allow" } },
    { _id: projectId + ":" + targetId, organizationId: orgA, projectId, userId: targetId, roleId: "developer", overrides: { "project.view": "allow", "task.view": "allow" } },
    { _id: "t4-manager-p-denied:" + actorId, organizationId: orgA, projectId: "t4-manager-p-denied", userId: actorId, roleId: "project_manager", overrides: { "team.manage": "deny" } },
    { _id: "t4-manager-p-archived:" + actorId, organizationId: orgA, projectId: "t4-manager-p-archived", userId: actorId, roleId: "project_manager", overrides: { "team.manage": "allow" } },
    { _id: "t4-manager-p-b:" + actorId, organizationId: orgB, projectId: "t4-manager-p-b", userId: actorId, roleId: "project_manager", overrides: { "team.manage": "allow" } },
  ]);
}
const db = () => requireMongoDb();
async function project(id = projectId) {
  return db().collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: id });
}
async function role(userId: string) {
  return db().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne({ projectId, userId });
}

describe("T4 tenant project manager transfer", () => {
  it("requires authentication and a selected organization", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("PATCH", route, { managerId: targetId }), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("PATCH", route, { managerId: targetId }), 403);
    assert.equal((await project())?.managerId, actorId);
  });

  it("promotes an active project member, demotes the original manager and preserves roster", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const response = await client.raw("PATCH", route, { managerId: targetId, organizationId: orgB, roleId: "admin", overrides: { "team.manage": "deny" } });
    assert.equal(response.status, 200);
    assert.deepEqual(response.data, { projectId, previousManagerId: actorId, managerId: targetId });
    assert.equal((await project())?.managerId, targetId);
    assert.deepEqual((await project())?.memberIds, [actorId, targetId]);
    assert.ok((await project())?.lastActivity);
    assert.equal((await role(actorId))?.roleId, "developer");
    assert.deepEqual((await role(actorId))?.overrides, { "project.view": "allow", "task.view": "allow" });
    assert.equal((await role(targetId))?.roleId, "project_manager");
    assert.equal((await role(targetId))?.overrides["team.manage"], "allow");
    assert.equal((await role(targetId))?.overrides["task.assign"], "allow");
    assert.equal(await client.status("PATCH", route, { managerId: actorId }), 403);
    const organization = await db().collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne({ organizationId: orgA, userId: actorId });
    assert.equal(organization?.role, "member");
  });

  it("rejects self-transfer, foreign target, users not on the project and revoked target", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("PATCH", route, { managerId: actorId }), 409);
    assert.equal(await client.status("PATCH", route, { managerId: outsiderId }), 409);
    assert.equal(await client.status("PATCH", route, { managerId: "user-not-found" }), 409);
    await setMembershipStatus(orgA, targetId, "disabled");
    assert.equal(await client.status("PATCH", route, { managerId: targetId }), 404);
    assert.equal((await project())?.managerId, actorId);
    assert.equal((await role(targetId))?.roleId, "developer");
  });

  it("fails closed on missing, legacy, foreign, archived and permission-denied projects", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [id, status] of [
      ["t4-manager-p-b", 404], ["t4-manager-p-legacy", 404],
      ["missing", 404], ["t4-manager-p-denied", 403],
      ["t4-manager-p-archived", 409],
    ] as const) {
      assert.equal(await client.status("PATCH", "/tenant/projects/" + id + "/manager", { managerId: targetId }), status, id);
    }
    assert.equal((await project())?.managerId, actorId);
  });

  it("rejects revoked actor grants, non-manager actors, unowned roles and malformed rosters", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const assignments = db().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId, userId: actorId }, { $set: { overrides: { "project.edit": "allow" } } });
    assert.equal(await client.status("PATCH", route, { managerId: targetId }), 403);
    await assignments.updateOne({ projectId, userId: actorId }, { $set: { overrides: { "team.manage": "allow" }, roleId: "developer" } });
    assert.equal(await client.status("PATCH", route, { managerId: targetId }), 403);
    await assignments.updateOne({ projectId, userId: actorId }, { $set: { roleId: "project_manager" }, $unset: { organizationId: "" } });
    assert.equal(await client.status("PATCH", route, { managerId: targetId }), 403);
    await assignments.updateOne({ projectId, userId: actorId }, { $set: { organizationId: orgA } });
    await db().collection<AnyDoc>(COLLECTIONS.projects).updateOne({ _id: projectId }, { $set: { memberIds: [actorId] } });
    assert.equal(await client.status("PATCH", route, { managerId: targetId }), 409);
    await db().collection<AnyDoc>(COLLECTIONS.projects).updateOne({ _id: projectId }, { $set: { memberIds: [actorId, targetId] } });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("PATCH", route, { managerId: targetId }), 403);
    assert.equal((await project())?.managerId, actorId);
  });

  it("refuses unowned and conflicting existing target assignments", async () => {
    for (const organizationId of [undefined, orgB]) {
      await server.reset();
      await fixtures();
      const assignments = db().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
      await assignments.updateOne({ projectId, userId: targetId },
        organizationId ? { $set: { organizationId } } : { $unset: { organizationId: "" } });
      const client = await server.clientFor(ADMIN.email);
      await client.post("/auth/active-organization", { organizationId: orgA });
      assert.equal(await client.status("PATCH", route, { managerId: targetId }), 409);
      assert.equal((await project())?.managerId, actorId);
      assert.equal((await role(actorId))?.roleId, "project_manager");
    }
  });

  it("validates missing or malformed manager IDs", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const payload of [{}, { managerId: 2 }, { managerId: "" }, { managerId: [] }, { managerId: "x".repeat(201) }]) {
      assert.equal(await client.status("PATCH", route, payload), 400);
    }
    assert.equal((await project())?.managerId, actorId);
  });

  it("prevents cross-organization transfers from independent sessions", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await b.status("PATCH", route, { managerId: targetId, organizationId: orgA }), 404);
    assert.equal(await a.status("PATCH", "/tenant/projects/t4-manager-p-b/manager", { managerId: targetId }), 404);
    assert.equal((await project())?.managerId, actorId);
  });
});
