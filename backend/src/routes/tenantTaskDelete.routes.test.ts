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

const orgA = "t4-delete-a";
const orgB = "t4-delete-b";
const actorId = ADMIN.userId;
const route = "/tenant/tasks/t4-delete-task-a";

async function fixtures() {
  const db = requireMongoDb();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA }, { _id: orgB, slug: orgB },
  ]);
  const createdAt = new Date().toISOString();
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({ organizationId, userId: actorId, role: "member", status: "active", createdAt });
  }
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: "t4-delete-p-a", id: "t4-delete-p-a", organizationId: orgA, key: "T4DA", status: "active", openTasks: 2, blockedTasks: 1, progress: 0, lastActivity: "" },
    { _id: "t4-delete-p-denied", id: "t4-delete-p-denied", organizationId: orgA, key: "T4DD", status: "active" },
    { _id: "t4-delete-p-archived", id: "t4-delete-p-archived", organizationId: orgA, key: "T4DC", status: "archived" },
    { _id: "t4-delete-p-b", id: "t4-delete-p-b", organizationId: orgB, key: "T4DB", status: "active" },
    { _id: "t4-delete-p-legacy", id: "t4-delete-p-legacy", key: "T4DL", status: "active" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.tasks).insertMany([
    { _id: "t4-delete-task-a", id: "t4-delete-task-a", organizationId: orgA, projectId: "t4-delete-p-a", key: "T4DA-1", title: "Target", status: "blocked" },
    { _id: "t4-delete-task-a2", id: "t4-delete-task-a2", organizationId: orgA, projectId: "t4-delete-p-a", key: "T4DA-2", title: "Survivor", status: "todo" },
    { _id: "t4-delete-task-denied", id: "t4-delete-task-denied", organizationId: orgA, projectId: "t4-delete-p-denied", key: "T4DD-1", title: "Denied", status: "todo" },
    { _id: "t4-delete-task-archived", id: "t4-delete-task-archived", organizationId: orgA, projectId: "t4-delete-p-archived", key: "T4DC-1", title: "Archived", status: "todo" },
    { _id: "t4-delete-task-b", id: "t4-delete-task-b", organizationId: orgB, projectId: "t4-delete-p-b", key: "T4DB-1", title: "Foreign", status: "todo" },
    { _id: "t4-delete-task-legacy", id: "t4-delete-task-legacy", projectId: "t4-delete-p-a", key: "T4DA-3", title: "Legacy", status: "todo" },
    { _id: "t4-delete-task-bad-parent", id: "t4-delete-task-bad-parent", organizationId: orgA, projectId: "t4-delete-p-b", key: "T4DB-2", title: "Wrong parent", status: "todo" },
    { _id: "t4-delete-task-old-parent", id: "t4-delete-task-old-parent", organizationId: orgA, projectId: "t4-delete-p-legacy", key: "T4DL-1", title: "Legacy parent", status: "todo" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-delete-p-a:user-5", organizationId: orgA, projectId: "t4-delete-p-a", userId: actorId, roleId: "developer", overrides: { "task.delete": "allow" } },
    { _id: "t4-delete-p-denied:user-5", organizationId: orgA, projectId: "t4-delete-p-denied", userId: actorId, roleId: "developer", overrides: { "task.delete": "deny" } },
    { _id: "t4-delete-p-archived:user-5", organizationId: orgA, projectId: "t4-delete-p-archived", userId: actorId, roleId: "developer", overrides: { "task.delete": "allow" } },
    { _id: "t4-delete-p-b:user-5", organizationId: orgB, projectId: "t4-delete-p-b", userId: actorId, roleId: "developer", overrides: { "task.delete": "allow" } },
  ]);
}

async function exists(id: string) {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).countDocuments({ _id: id });
}

describe("T4 tenant task deletion", () => {
  it("rejects anonymous and sessions without a tenant", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("DELETE", route), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("DELETE", route), 403);
    assert.equal(await exists("t4-delete-task-a"), 1);
  });

  it("removes an authorized tenant task with its tenant-owned comments and refreshes counters", async () => {
    await fixtures();
    const db = requireMongoDb();
    await db.collection<AnyDoc>(COLLECTIONS.taskComments).insertMany([
      { _id: "t4-delete-comment-a1", taskId: "t4-delete-task-a", projectId: "t4-delete-p-a", organizationId: orgA, body: "Owned" },
      { _id: "t4-delete-comment-other", taskId: "t4-delete-task-a2", projectId: "t4-delete-p-a", organizationId: orgA, body: "Keep" },
    ]);
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("DELETE", route), 204);
    assert.equal(await exists("t4-delete-task-a"), 0);
    assert.equal(await exists("t4-delete-task-a2"), 1);
    const comments = await db.collection<AnyDoc>(COLLECTIONS.taskComments)
      .find({ taskId: { $in: ["t4-delete-task-a", "t4-delete-task-a2"] } }).toArray();
    assert.deepEqual(comments.map(row => row._id), ["t4-delete-comment-other"]);
    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: "t4-delete-p-a" });
    assert.equal(project?.openTasks, 1);
    assert.equal(project?.blockedTasks, 0);
    assert.equal(project?.progress, 0);
    assert.equal(await client.status("DELETE", route), 404);
  });

  it("never deletes tasks with legacy, foreign or mismatched comment ownership", async () => {
    for (const comment of [
      { _id: "legacy-comment", taskId: "t4-delete-task-a", projectId: "t4-delete-p-a", body: "Unowned" },
      { _id: "foreign-comment", taskId: "t4-delete-task-a", projectId: "t4-delete-p-a", organizationId: orgB, body: "Foreign" },
      { _id: "wrong-parent-comment", taskId: "t4-delete-task-a", projectId: "t4-delete-p-b", organizationId: orgA, body: "Wrong parent" },
    ]) {
      await server.reset();
      await fixtures();
      const db = requireMongoDb();
      await db.collection<AnyDoc>(COLLECTIONS.taskComments).insertOne(comment);
      const client = await server.clientFor(ADMIN.email);
      await client.post("/auth/active-organization", { organizationId: orgA });
      assert.equal(await client.status("DELETE", route), 409);
      assert.equal(await exists("t4-delete-task-a"), 1);
      assert.equal(await db.collection<AnyDoc>(COLLECTIONS.taskComments).countDocuments({ _id: comment._id }), 1);
      const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: "t4-delete-p-a" });
      assert.equal(project?.blockedTasks, 1);
    }
  });

  it("refuses foreign, legacy, mismatched-parent, missing, denied and archived records", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [id, status] of [
      ["t4-delete-task-b", 404],
      ["t4-delete-task-legacy", 404],
      ["t4-delete-task-bad-parent", 404],
      ["t4-delete-task-old-parent", 404],
      ["missing", 404],
      ["t4-delete-task-denied", 403],
      ["t4-delete-task-archived", 409],
    ] as const) {
      assert.equal(await client.status("DELETE", "/tenant/tasks/" + id), status, id);
      assert.equal(await exists(id), id === "missing" ? 0 : 1);
    }
  });

  it("fails closed when the project assignment becomes unowned or revoked", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId: "t4-delete-p-a" }, { $unset: { organizationId: "" } });
    assert.equal(await client.status("DELETE", route), 403);
    await assignments.updateOne({ projectId: "t4-delete-p-a" }, { $set: { organizationId: orgA } });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("DELETE", route), 403);
    assert.equal(await exists("t4-delete-task-a"), 1);
  });

  it("uses the selected session tenant, never client-supplied organization parameters", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await a.status("DELETE", "/tenant/tasks/t4-delete-task-b?organizationId=" + orgB), 404);
    assert.equal(await b.status("DELETE", route + "?organizationId=" + orgA), 404);
    assert.equal(await b.status("DELETE", "/tenant/tasks/t4-delete-task-b"), 204);
    assert.equal(await exists("t4-delete-task-a"), 1);
    assert.equal(await exists("t4-delete-task-b"), 0);
  });
});
