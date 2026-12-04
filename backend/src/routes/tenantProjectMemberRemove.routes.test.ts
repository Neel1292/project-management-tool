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

const orgA = "t4-member-remove-a";
const orgB = "t4-member-remove-b";
const actorId = ADMIN.userId;
const memberId = DEVELOPER.userId;
const foreignId = TEAM_LEAD.userId;
const projectId = "t4-member-remove-p-a";
const route = "/tenant/projects/" + projectId + "/members/" + memberId;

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
  await insertMembership({ organizationId: orgB, userId: foreignId, role: "member", status: "active", createdAt });
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: projectId, id: projectId, key: "T4RMA", organizationId: orgA, status: "active", managerId: actorId, memberIds: [actorId, memberId], lastActivity: "" },
    { _id: "t4-member-remove-p-denied", id: "t4-member-remove-p-denied", key: "T4RMD", organizationId: orgA, status: "active", managerId: actorId, memberIds: [actorId, memberId] },
    { _id: "t4-member-remove-p-archived", id: "t4-member-remove-p-archived", key: "T4RMC", organizationId: orgA, status: "archived", managerId: actorId, memberIds: [actorId, memberId] },
    { _id: "t4-member-remove-p-b", id: "t4-member-remove-p-b", key: "T4RMB", organizationId: orgB, status: "active", managerId: actorId, memberIds: [actorId, memberId] },
    { _id: "t4-member-remove-p-legacy", id: "t4-member-remove-p-legacy", key: "T4RML", status: "active", managerId: actorId, memberIds: [actorId, memberId] },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: projectId + ":" + actorId, organizationId: orgA, projectId, userId: actorId, roleId: "project_manager", overrides: { "team.manage": "allow" } },
    { _id: projectId + ":" + memberId, organizationId: orgA, projectId, userId: memberId, roleId: "developer", overrides: { "project.view": "allow", "task.view": "allow" } },
    { _id: "t4-member-remove-p-denied:" + actorId, organizationId: orgA, projectId: "t4-member-remove-p-denied", userId: actorId, roleId: "project_manager", overrides: { "team.manage": "deny" } },
    { _id: "t4-member-remove-p-denied:" + memberId, organizationId: orgA, projectId: "t4-member-remove-p-denied", userId: memberId, roleId: "developer" },
    { _id: "t4-member-remove-p-archived:" + actorId, organizationId: orgA, projectId: "t4-member-remove-p-archived", userId: actorId, roleId: "project_manager", overrides: { "team.manage": "allow" } },
    { _id: "t4-member-remove-p-archived:" + memberId, organizationId: orgA, projectId: "t4-member-remove-p-archived", userId: memberId, roleId: "developer" },
    { _id: "t4-member-remove-p-b:" + actorId, organizationId: orgB, projectId: "t4-member-remove-p-b", userId: actorId, roleId: "project_manager", overrides: { "team.manage": "allow" } },
    { _id: "t4-member-remove-p-b:" + memberId, organizationId: orgB, projectId: "t4-member-remove-p-b", userId: memberId, roleId: "developer" },
  ]);
}
async function stored() {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: projectId });
}
async function assignment() {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne({ projectId, userId: memberId });
}

describe("T4 tenant project member removals", () => {
  it("requires an authenticated selected organization", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("DELETE", route), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("DELETE", route), 403);
    assert.ok(await assignment());
  });

  it("removes a tenant-owned member and assignment atomically without touching org membership", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("DELETE", route), 204);
    assert.equal(await assignment(), null);
    const project = await stored();
    assert.deepEqual(project?.memberIds, [actorId]);
    assert.ok(project?.lastActivity);
    const member = await requireMongoDb().collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne({ organizationId: orgA, userId: memberId });
    assert.equal(member?.status, "active");
    assert.equal(await client.status("DELETE", route), 409);
  });

  it("prevents removing the manager or an assigned task owner", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("DELETE", "/tenant/projects/" + projectId + "/members/" + actorId), 409);
    const db = requireMongoDb();
    await db.collection<AnyDoc>(COLLECTIONS.tasks).insertOne({
      _id: "t4-member-remove-task", id: "t4-member-remove-task",
      key: "T4RM-T1", organizationId: orgA, projectId, assigneeId: memberId,
      title: "Assigned", status: "todo",
    });
    assert.equal(await client.status("DELETE", route), 409);
    assert.ok(await assignment());
    assert.deepEqual((await stored())?.memberIds, [actorId, memberId]);
    await db.collection<AnyDoc>(COLLECTIONS.tasks).updateOne({ _id: "t4-member-remove-task" }, { $unset: { assigneeId: "" } });
    assert.equal(await client.status("DELETE", route), 204);
  });

  it("fails closed on legacy task references and inconsistent project rosters", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const db = requireMongoDb();
    await db.collection<AnyDoc>(COLLECTIONS.tasks).insertOne({
      _id: "t4-member-remove-legacy-task", id: "t4-member-remove-legacy-task",
      key: "T4RM-T2", projectId, assigneeId: memberId,
    });
    assert.equal(await client.status("DELETE", route), 409);
    await db.collection<AnyDoc>(COLLECTIONS.tasks).deleteOne({ _id: "t4-member-remove-legacy-task" });
    await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne({ _id: projectId }, { $set: { memberIds: [actorId] } });
    assert.equal(await client.status("DELETE", route), 409);
    assert.ok(await assignment());
  });

  it("refuses unowned and conflicting tenant role assignments", async () => {
    for (const organizationId of [undefined, orgB]) {
      await server.reset();
      await fixtures();
      const db = requireMongoDb();
      await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).updateOne(
        { projectId, userId: memberId },
        organizationId ? { $set: { organizationId } } : { $unset: { organizationId: "" } },
      );
      const client = await server.clientFor(ADMIN.email);
      await client.post("/auth/active-organization", { organizationId: orgA });
      assert.equal(await client.status("DELETE", route), 409);
      assert.ok(await assignment());
      assert.deepEqual((await stored())?.memberIds, [actorId, memberId]);
    }
  });

  it("refuses foreign, legacy, missing, archived and denied projects", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [id, expected] of [
      ["t4-member-remove-p-b", 404], ["t4-member-remove-p-legacy", 404],
      ["missing", 404], ["t4-member-remove-p-archived", 409],
      ["t4-member-remove-p-denied", 403],
    ] as const) {
      assert.equal(await client.status("DELETE", "/tenant/projects/" + id + "/members/" + memberId), expected, id);
    }
    assert.ok(await assignment());
  });

  it("rejects permission revocation and an unowned manager assignment", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const db = requireMongoDb();
    const assignments = db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId, userId: actorId }, { $set: { overrides: { "project.edit": "allow" } } });
    assert.equal(await client.status("DELETE", route), 403);
    await assignments.updateOne({ projectId, userId: actorId }, { $set: { overrides: { "team.manage": "allow" } }, $unset: { organizationId: "" } });
    assert.equal(await client.status("DELETE", route), 403);
    await assignments.updateOne({ projectId, userId: actorId }, { $set: { organizationId: orgA } });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("DELETE", route), 403);
    assert.ok(await assignment());
  });

  it("keeps independent selected organizations isolated", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await b.status("DELETE", route + "?organizationId=" + orgA), 404);
    assert.equal(await a.status("DELETE", "/tenant/projects/t4-member-remove-p-b/members/" + memberId), 404);
    assert.ok(await assignment());
  });
});
