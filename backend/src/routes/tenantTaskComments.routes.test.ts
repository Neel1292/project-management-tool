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

const orgA = "t4-comments-a";
const orgB = "t4-comments-b";
const actorId = ADMIN.userId;
const route = "/tenant/tasks/t4-comments-task-a/comments";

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
    { _id: "t4-comments-p-a", id: "t4-comments-p-a", organizationId: orgA, key: "T4CA", status: "active", lastActivity: "" },
    { _id: "t4-comments-p-denied", id: "t4-comments-p-denied", organizationId: orgA, key: "T4CD", status: "active" },
    { _id: "t4-comments-p-archived", id: "t4-comments-p-archived", organizationId: orgA, key: "T4CC", status: "archived" },
    { _id: "t4-comments-p-b", id: "t4-comments-p-b", organizationId: orgB, key: "T4CB", status: "active" },
    { _id: "t4-comments-p-legacy", id: "t4-comments-p-legacy", key: "T4CL", status: "active" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.tasks).insertMany([
    { _id: "t4-comments-task-a", id: "t4-comments-task-a", organizationId: orgA, projectId: "t4-comments-p-a", key: "T4CA-1", title: "Target", status: "todo", commentCount: 1 },
    { _id: "t4-comments-task-denied", id: "t4-comments-task-denied", organizationId: orgA, projectId: "t4-comments-p-denied", key: "T4CD-1", title: "Denied", status: "todo", commentCount: 0 },
    { _id: "t4-comments-task-archived", id: "t4-comments-task-archived", organizationId: orgA, projectId: "t4-comments-p-archived", key: "T4CC-1", title: "Archived", status: "todo", commentCount: 0 },
    { _id: "t4-comments-task-b", id: "t4-comments-task-b", organizationId: orgB, projectId: "t4-comments-p-b", key: "T4CB-1", title: "Foreign", status: "todo", commentCount: 0 },
    { _id: "t4-comments-task-legacy", id: "t4-comments-task-legacy", projectId: "t4-comments-p-a", key: "T4CA-2", title: "Legacy", status: "todo" },
    { _id: "t4-comments-task-wrong-parent", id: "t4-comments-task-wrong-parent", organizationId: orgA, projectId: "t4-comments-p-b", key: "T4CB-2", title: "Wrong parent", status: "todo" },
    { _id: "t4-comments-task-old-parent", id: "t4-comments-task-old-parent", organizationId: orgA, projectId: "t4-comments-p-legacy", key: "T4CL-1", title: "Legacy parent", status: "todo" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-comments-p-a:user-5", organizationId: orgA, projectId: "t4-comments-p-a", userId: actorId, roleId: "developer", overrides: { "task.view": "allow", "task.edit": "allow" } },
    { _id: "t4-comments-p-denied:user-5", organizationId: orgA, projectId: "t4-comments-p-denied", userId: actorId, roleId: "developer", overrides: { "task.view": "deny", "task.edit": "deny" } },
    { _id: "t4-comments-p-archived:user-5", organizationId: orgA, projectId: "t4-comments-p-archived", userId: actorId, roleId: "developer", overrides: { "task.view": "allow", "task.edit": "allow" } },
    { _id: "t4-comments-p-b:user-5", organizationId: orgB, projectId: "t4-comments-p-b", userId: actorId, roleId: "developer", overrides: { "task.view": "allow", "task.edit": "allow" } },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.taskComments).insertMany([
    { _id: "t4-comments-task-a:cm1", id: "cm1", taskId: "t4-comments-task-a", organizationId: orgA, projectId: "t4-comments-p-a", authorId: actorId, body: "Owned comment", i: 0, createdAt },
    { _id: "t4-comments-task-a:legacy", id: "legacy", taskId: "t4-comments-task-a", projectId: "t4-comments-p-a", authorId: actorId, body: "Legacy private", i: 1, createdAt },
    { _id: "t4-comments-task-a:foreign", id: "foreign", taskId: "t4-comments-task-a", organizationId: orgB, projectId: "t4-comments-p-a", authorId: actorId, body: "Foreign private", i: 2, createdAt },
    { _id: "t4-comments-task-b:cm2", id: "cm2", taskId: "t4-comments-task-b", organizationId: orgB, projectId: "t4-comments-p-b", authorId: actorId, body: "Other tenant", i: 0, createdAt },
  ]);
}

async function taskCount() {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.taskComments)
    .countDocuments({ taskId: "t4-comments-task-a" });
}

describe("T4 tenant task comments", () => {
  it("requires authentication and a selected organization for both endpoints", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("GET", route), 401);
    assert.equal(await server.anonymous().status("POST", route, { body: "Forbidden" }), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("GET", route), 403);
    assert.equal(await client.status("POST", route, { body: "Forbidden" }), 403);
    assert.equal(await taskCount(), 3);
  });

  it("lists only tenant-owned comments with deterministic pagination", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const rows = await client.get<Array<{ id: string; body: string }>>(route);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "cm1");
    assert.equal(rows[0].body, "Owned comment");
    assert.equal(JSON.stringify(rows).includes("private"), false);
    assert.equal((await client.get<unknown[]>(route + "?limit=1&offset=1")).length, 0);
    assert.equal(await client.status("GET", route + "?limit=-1"), 400);
  });

  it("creates a tenant-owned comment with correct author and task count", async () => {
    await fixtures();
    // Legacy or foreign comments intentionally block writes until ownership is reviewed.
    const comments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.taskComments);
    await comments.deleteMany({ taskId: "t4-comments-task-a", organizationId: { $ne: orgA } });
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const created = await client.raw("POST", route, { body: "  New tenant-safe comment  ", authorId: "user-2", organizationId: orgB, projectId: "t4-comments-p-b" });
    assert.equal(created.status, 201);
    assert.equal(created.data.body, "New tenant-safe comment");
    assert.equal(created.data.authorId, actorId);
    assert.equal(created.data.taskId, "t4-comments-task-a");
    const stored = await comments.findOne({ id: created.data.id });
    assert.equal(stored?.organizationId, orgA);
    assert.equal(stored?.projectId, "t4-comments-p-a");
    assert.equal(stored?.i, 1);
    assert.equal((await requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).findOne({ _id: "t4-comments-task-a" }))?.commentCount, 2);
  });

  it("refuses writes if legacy or foreign comments exist and changes nothing", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("POST", route, { body: "Cannot append" }), 409);
    assert.equal(await taskCount(), 3);
    assert.equal((await requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).findOne({ _id: "t4-comments-task-a" }))?.commentCount, 1);
  });

  it("rejects bad body and foreign, missing, unowned, unauthorized, inconsistent parents", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const bad of [{}, { body: " " }, { body: 8 }]) {
      assert.equal(await client.status("POST", route, bad), 400);
    }
    for (const [id, code] of [
      ["t4-comments-task-b", 404], ["t4-comments-task-legacy", 404],
      ["t4-comments-task-wrong-parent", 404], ["t4-comments-task-old-parent", 404],
      ["no-task", 404], ["t4-comments-task-denied", 403],
    ] as const) {
      assert.equal(await client.status("GET", "/tenant/tasks/" + id + "/comments"), code);
      assert.equal(await client.status("POST", "/tenant/tasks/" + id + "/comments", { body: "Should fail" }), code);
    }
    assert.equal(await client.status("POST", "/tenant/tasks/t4-comments-task-archived/comments", { body: "Denied" }), 409);
    assert.equal(await taskCount(), 3);
  });

  it("enforces independent view and edit permissions", async () => {
    await fixtures();
    const assignment = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    await assignment.updateOne({ projectId: "t4-comments-p-a" }, { $set: { overrides: { "task.view": "allow" } } });
    assert.equal(await client.status("GET", route), 200);
    assert.equal(await client.status("POST", route, { body: "No write" }), 403);
    await assignment.updateOne({ projectId: "t4-comments-p-a" }, { $set: { overrides: { "task.edit": "allow" } } });
    assert.equal(await client.status("GET", route), 403);
  });

  it("fails closed on membership revocation or unowned role assignment", async () => {
    await fixtures();
    const assignment = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    await assignment.updateOne({ projectId: "t4-comments-p-a" }, { $unset: { organizationId: "" } });
    assert.equal(await client.status("GET", route), 403);
    assert.equal(await client.status("POST", route, { body: "No assignment" }), 403);
    await assignment.updateOne({ projectId: "t4-comments-p-a" }, { $set: { organizationId: orgA } });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("GET", route), 403);
    assert.equal(await client.status("POST", route, { body: "Revoked" }), 403);
  });

  it("keeps independently selected sessions in their own tenants", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await a.status("GET", "/tenant/tasks/t4-comments-task-b/comments"), 404);
    assert.equal(await b.status("POST", route, { body: "Foreign" }), 404);
    const foreignRows = await b.get<Array<{ body: string }>>("/tenant/tasks/t4-comments-task-b/comments");
    assert.deepEqual(foreignRows.map(row => row.body), ["Other tenant"]);
  });
});
