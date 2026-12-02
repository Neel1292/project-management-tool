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

const orgA = "t4-edit-a";
const orgB = "t4-edit-b";
const actorId = ADMIN.userId;
const edit = "/tenant/tasks/t4-edit-t-a";
const move = edit + "/status";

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
    { _id: "t4-edit-p-a", id: "t4-edit-p-a", organizationId: orgA, key: "T4EA", status: "active", openTasks: 2, blockedTasks: 0, progress: 0, lastActivity: "" },
    { _id: "t4-edit-p-denied", id: "t4-edit-p-denied", organizationId: orgA, key: "T4ED", status: "active" },
    { _id: "t4-edit-p-archived", id: "t4-edit-p-archived", organizationId: orgA, key: "T4EC", status: "archived" },
    { _id: "t4-edit-p-b", id: "t4-edit-p-b", organizationId: orgB, key: "T4EB", status: "active" },
    { _id: "t4-edit-p-legacy", id: "t4-edit-p-legacy", key: "T4EL", status: "active" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.tasks).insertMany([
    { _id: "t4-edit-t-a", id: "t4-edit-t-a", organizationId: orgA, projectId: "t4-edit-p-a", key: "T4EA-1", title: "Original", status: "todo", description: "", priority: "medium", labels: [], reporterId: actorId },
    { _id: "t4-edit-t-a2", id: "t4-edit-t-a2", organizationId: orgA, projectId: "t4-edit-p-a", key: "T4EA-2", title: "Second", status: "todo" },
    { _id: "t4-edit-t-denied", id: "t4-edit-t-denied", organizationId: orgA, projectId: "t4-edit-p-denied", key: "T4ED-1", title: "Denied", status: "todo" },
    { _id: "t4-edit-t-archived", id: "t4-edit-t-archived", organizationId: orgA, projectId: "t4-edit-p-archived", key: "T4EC-1", title: "Archived", status: "todo" },
    { _id: "t4-edit-t-b", id: "t4-edit-t-b", organizationId: orgB, projectId: "t4-edit-p-b", key: "T4EB-1", title: "Foreign", status: "todo" },
    { _id: "t4-edit-t-legacy", id: "t4-edit-t-legacy", projectId: "t4-edit-p-a", key: "T4EA-3", title: "Legacy", status: "todo" },
    { _id: "t4-edit-t-bad-parent", id: "t4-edit-t-bad-parent", organizationId: orgA, projectId: "t4-edit-p-b", key: "T4EB-2", title: "Bad parent", status: "todo" },
    { _id: "t4-edit-t-old-parent", id: "t4-edit-t-old-parent", organizationId: orgA, projectId: "t4-edit-p-legacy", key: "T4EL-1", title: "Legacy parent", status: "todo" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-edit-p-a:user-5", organizationId: orgA, projectId: "t4-edit-p-a", userId: actorId, roleId: "developer", overrides: { "task.edit": "allow", "task.move": "allow" } },
    { _id: "t4-edit-p-denied:user-5", organizationId: orgA, projectId: "t4-edit-p-denied", userId: actorId, roleId: "developer", overrides: { "task.edit": "deny", "task.move": "deny" } },
    { _id: "t4-edit-p-archived:user-5", organizationId: orgA, projectId: "t4-edit-p-archived", userId: actorId, roleId: "developer", overrides: { "task.edit": "allow", "task.move": "allow" } },
    { _id: "t4-edit-p-b:user-5", organizationId: orgB, projectId: "t4-edit-p-b", userId: actorId, roleId: "developer", overrides: { "task.edit": "allow", "task.move": "allow" } },
  ]);
}

async function storedTask(id: string) {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).findOne({ _id: id });
}

describe("T4 tenant task updates", () => {
  it("requires a signed-in session with an active selected tenant", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("PATCH", edit, { title: "Denied" }), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("PATCH", edit, { title: "Denied" }), 403);
    assert.equal(await client.status("PATCH", move, { status: "done" }), 403);
    assert.equal((await storedTask("t4-edit-t-a"))?.title, "Original");
  });

  it("edits only allowlisted content, clears due date, and preserves ownership", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const response = await client.raw("PATCH", edit, {
      title: "  Updated task  ", description: "Details", priority: "critical",
      labels: ["feature"], dueDate: "2026-12-31",
      organizationId: orgB, projectId: "t4-edit-p-b", reporterId: "user-2",
      assigneeId: "user-3", status: "done",
    });
    assert.equal(response.status, 200);
    assert.deepEqual(response.data, {
      id: "t4-edit-t-a", projectId: "t4-edit-p-a",
      key: "T4EA-1", title: "Updated task", status: "todo",
    });
    const task = await storedTask("t4-edit-t-a");
    assert.equal(task?.organizationId, orgA);
    assert.equal(task?.projectId, "t4-edit-p-a");
    assert.equal(task?.reporterId, actorId);
    assert.equal(task?.assigneeId, undefined);
    assert.equal(task?.status, "todo");
    assert.equal(task?.description, "Details");
    assert.equal(task?.priority, "critical");
    assert.deepEqual(task?.labels, ["feature"]);
    assert.equal(task?.dueDate, "2026-12-31");
    assert.equal((await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects)
      .findOne({ _id: "t4-edit-p-a" }))?.openTasks, 2);
    assert.equal(await client.status("PATCH", edit, { dueDate: null }), 200);
    assert.equal((await storedTask("t4-edit-t-a"))?.dueDate, undefined);
  });

  it("moves status with task.move permission and transactionally refreshes project counters", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("PATCH", move, { status: "blocked" }), 200);
    let project = await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: "t4-edit-p-a" });
    assert.equal(project?.openTasks, 2);
    assert.equal(project?.blockedTasks, 1);
    assert.equal(project?.progress, 0);
    assert.equal(await client.status("PATCH", move, { status: "done" }), 200);
    project = await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: "t4-edit-p-a" });
    assert.equal(project?.openTasks, 1);
    assert.equal(project?.blockedTasks, 0);
    assert.equal(project?.progress, 50);
  });

  it("does not grant move through edit permission or edit through move permission", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId: "t4-edit-p-a" }, { $set: { overrides: { "task.edit": "allow" } } });
    assert.equal(await client.status("PATCH", move, { status: "done" }), 403);
    await assignments.updateOne({ projectId: "t4-edit-p-a" }, { $set: { overrides: { "task.move": "allow" } } });
    assert.equal(await client.status("PATCH", edit, { title: "Forbidden" }), 403);
    assert.equal((await storedTask("t4-edit-t-a"))?.title, "Original");
  });

  it("cannot modify foreign, missing, legacy, cross-parent, denied, or archived records", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [id, code] of [
      ["t4-edit-t-b", 404],
      ["t4-edit-t-legacy", 404],
      ["t4-edit-t-bad-parent", 404],
      ["t4-edit-t-old-parent", 404],
      ["not-a-task", 404],
      ["t4-edit-t-denied", 403],
      ["t4-edit-t-archived", 409],
    ] as const) {
      assert.equal(await client.status("PATCH", "/tenant/tasks/" + id, { title: "Changed" }), code, id);
      assert.equal(await client.status("PATCH", "/tenant/tasks/" + id + "/status", { status: "done" }), code, id);
    }
    assert.equal((await storedTask("t4-edit-t-b"))?.title, "Foreign");
  });

  it("rejects malformed field types and missing edits without writes", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const payload of [{}, { title: 9 }, { priority: "invalid" }, { labels: 9 }, { dueDate: 4 }]) {
      assert.equal(await client.status("PATCH", edit, payload), 400);
    }
    for (const payload of [{}, { status: "invalid" }, { status: 17 }]) {
      assert.equal(await client.status("PATCH", move, payload), 400);
    }
    assert.equal((await storedTask("t4-edit-t-a"))?.title, "Original");
  });

  it("revocation and independently selected sessions prevent cross-tenant writes", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await a.status("PATCH", "/tenant/tasks/t4-edit-t-b", { title: "Cross-tenant" }), 404);
    assert.equal(await b.status("PATCH", edit, { title: "Cross-tenant" }), 404);
    assert.equal(await b.status("PATCH", "/tenant/tasks/t4-edit-t-b", { title: "Own tenant" }), 200);
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await a.status("PATCH", edit, { title: "Revoked" }), 403);
    assert.equal(await a.status("PATCH", move, { status: "done" }), 403);
    assert.equal((await storedTask("t4-edit-t-a"))?.title, "Original");
  });
});
