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

const orgA = "t4-assign-a";
const orgB = "t4-assign-b";
const actorId = ADMIN.userId;
const assigneeId = DEVELOPER.userId;
const outsiderId = TEAM_LEAD.userId;
const route = "/tenant/tasks/t4-assign-task-a/assignee";

async function fixtures() {
  const db = requireMongoDb();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA }, { _id: orgB, slug: orgB },
  ]);
  const createdAt = new Date().toISOString();
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({ organizationId, userId: actorId, role: "member", status: "active", createdAt });
  }
  await insertMembership({ organizationId: orgA, userId: assigneeId, role: "member", status: "active", createdAt });
  await insertMembership({ organizationId: orgB, userId: outsiderId, role: "member", status: "active", createdAt });

  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: "t4-assign-p-a", id: "t4-assign-p-a", organizationId: orgA, key: "T4AA", status: "active", lastActivity: "" },
    { _id: "t4-assign-p-denied", id: "t4-assign-p-denied", organizationId: orgA, key: "T4AD", status: "active" },
    { _id: "t4-assign-p-archived", id: "t4-assign-p-archived", organizationId: orgA, key: "T4AC", status: "archived" },
    { _id: "t4-assign-p-b", id: "t4-assign-p-b", organizationId: orgB, key: "T4AB", status: "active" },
    { _id: "t4-assign-p-legacy", id: "t4-assign-p-legacy", key: "T4AL", status: "active" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.tasks).insertMany([
    { _id: "t4-assign-task-a", id: "t4-assign-task-a", organizationId: orgA, projectId: "t4-assign-p-a", key: "T4AA-1", title: "Target", status: "todo" },
    { _id: "t4-assign-task-denied", id: "t4-assign-task-denied", organizationId: orgA, projectId: "t4-assign-p-denied", key: "T4AD-1", title: "Denied", status: "todo" },
    { _id: "t4-assign-task-archived", id: "t4-assign-task-archived", organizationId: orgA, projectId: "t4-assign-p-archived", key: "T4AC-1", title: "Archived", status: "todo" },
    { _id: "t4-assign-task-b", id: "t4-assign-task-b", organizationId: orgB, projectId: "t4-assign-p-b", key: "T4AB-1", title: "Foreign", status: "todo" },
    { _id: "t4-assign-task-legacy", id: "t4-assign-task-legacy", projectId: "t4-assign-p-a", key: "T4AA-2", title: "Legacy", status: "todo" },
    { _id: "t4-assign-task-wrong-parent", id: "t4-assign-task-wrong-parent", organizationId: orgA, projectId: "t4-assign-p-b", key: "T4AB-2", title: "Wrong parent", status: "todo" },
    { _id: "t4-assign-task-old-parent", id: "t4-assign-task-old-parent", organizationId: orgA, projectId: "t4-assign-p-legacy", key: "T4AL-1", title: "Old parent", status: "todo" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-assign-p-a:user-5", organizationId: orgA, projectId: "t4-assign-p-a", userId: actorId, roleId: "developer", overrides: { "task.assign": "allow" } },
    { _id: "t4-assign-p-a:user-3", organizationId: orgA, projectId: "t4-assign-p-a", userId: assigneeId, roleId: "developer", overrides: {} },
    { _id: "t4-assign-p-denied:user-5", organizationId: orgA, projectId: "t4-assign-p-denied", userId: actorId, roleId: "developer", overrides: { "task.assign": "deny", "task.edit": "allow" } },
    { _id: "t4-assign-p-archived:user-5", organizationId: orgA, projectId: "t4-assign-p-archived", userId: actorId, roleId: "developer", overrides: { "task.assign": "allow" } },
    { _id: "t4-assign-p-b:user-5", organizationId: orgB, projectId: "t4-assign-p-b", userId: actorId, roleId: "developer", overrides: { "task.assign": "allow" } },
  ]);
}

async function storedTask(id = "t4-assign-task-a") {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).findOne({ _id: id });
}

describe("T4 tenant task assignment", () => {
  it("requires authentication and a selected tenant", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("PATCH", route, { assigneeId }), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("PATCH", route, { assigneeId }), 403);
    assert.equal((await storedTask())?.assigneeId, undefined);
  });

  it("assigns an active organization and project member, and clears with null", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const created = await client.raw("PATCH", route, { assigneeId, organizationId: orgB, projectId: "t4-assign-p-b" });
    assert.equal(created.status, 200);
    assert.deepEqual(created.data, {
      id: "t4-assign-task-a", projectId: "t4-assign-p-a",
      key: "T4AA-1", title: "Target", status: "todo", assigneeId,
    });
    assert.equal((await storedTask())?.assigneeId, assigneeId);
    assert.equal(await client.status("PATCH", route, { assigneeId: null }), 200);
    assert.equal((await storedTask())?.assigneeId, undefined);
    assert.equal((await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: "t4-assign-p-a" }))?.lastActivity.length > 0, true);
  });

  it("rejects a foreign member, a missing identity, an inactive target membership, and project non-members", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("PATCH", route, { assigneeId: outsiderId }), 404);
    assert.equal(await client.status("PATCH", route, { assigneeId: "unknown-user" }), 404);
    await setMembershipStatus(orgA, assigneeId, "disabled");
    assert.equal(await client.status("PATCH", route, { assigneeId }), 404);
    await setMembershipStatus(orgA, assigneeId, "active");
    await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments)
      .deleteOne({ organizationId: orgA, projectId: "t4-assign-p-a", userId: assigneeId });
    assert.equal(await client.status("PATCH", route, { assigneeId }), 404);
    assert.equal((await storedTask())?.assigneeId, undefined);
  });

  it("rejects missing, foreign, legacy, inconsistent-parent, denied and archived task records", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [id, expected] of [
      ["t4-assign-task-b", 404], ["t4-assign-task-legacy", 404],
      ["t4-assign-task-wrong-parent", 404], ["t4-assign-task-old-parent", 404],
      ["missing", 404], ["t4-assign-task-denied", 403], ["t4-assign-task-archived", 409],
    ] as const) {
      assert.equal(await client.status("PATCH", "/tenant/tasks/" + id + "/assignee", { assigneeId }), expected, id);
    }
    assert.equal((await storedTask())?.assigneeId, undefined);
  });

  it("uses only task.assign, never task.edit, global organization role or an unowned assignment", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId: "t4-assign-p-a", userId: actorId }, { $set: { overrides: { "task.edit": "allow" } } });
    assert.equal(await client.status("PATCH", route, { assigneeId }), 403);
    await assignments.updateOne({ projectId: "t4-assign-p-a", userId: actorId }, { $set: { overrides: { "task.assign": "allow" } }, $unset: { organizationId: "" } });
    assert.equal(await client.status("PATCH", route, { assigneeId }), 403);
  });

  it("validates missing and malformed assignee values without writes", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const payload of [{}, { assigneeId: 3 }, { assigneeId: {} }, { assigneeId: ["user-3"] }]) {
      assert.equal(await client.status("PATCH", route, payload), 400);
    }
    assert.equal((await storedTask())?.assigneeId, undefined);
  });

  it("enforces independent session tenants and revoked actor membership", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await a.status("PATCH", "/tenant/tasks/t4-assign-task-b/assignee", { assigneeId }), 404);
    assert.equal(await b.status("PATCH", route, { assigneeId }), 404);
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await a.status("PATCH", route, { assigneeId }), 403);
    assert.equal((await storedTask())?.assigneeId, undefined);
  });
});
