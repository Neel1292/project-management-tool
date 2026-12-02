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

const orgA = "t4-write-a";
const orgB = "t4-write-b";
const actorId = ADMIN.userId;
const route = "/tenant/projects/t4-write-p-a/tasks";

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
    { _id: "t4-write-p-a", id: "t4-write-p-a", organizationId: orgA, key: "T4WA", status: "active", openTasks: 0, blockedTasks: 0, progress: 0, lastActivity: "" },
    { _id: "t4-write-p-denied", id: "t4-write-p-denied", organizationId: orgA, key: "T4WD", status: "active" },
    { _id: "t4-write-p-archived", id: "t4-write-p-archived", organizationId: orgA, key: "T4WC", status: "archived" },
    { _id: "t4-write-p-b", id: "t4-write-p-b", organizationId: orgB, key: "T4WB", status: "active" },
    { _id: "t4-write-p-legacy", id: "t4-write-p-legacy", key: "T4WL", status: "active" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-write-p-a:user-5", organizationId: orgA, projectId: "t4-write-p-a", userId: actorId, roleId: "developer", overrides: { "task.create": "allow", "task.view": "allow" } },
    { _id: "t4-write-p-denied:user-5", organizationId: orgA, projectId: "t4-write-p-denied", userId: actorId, roleId: "developer", overrides: { "task.create": "deny" } },
    { _id: "t4-write-p-archived:user-5", organizationId: orgA, projectId: "t4-write-p-archived", userId: actorId, roleId: "developer", overrides: { "task.create": "allow" } },
    { _id: "t4-write-p-b:user-5", organizationId: orgB, projectId: "t4-write-p-b", userId: actorId, roleId: "developer", overrides: { "task.create": "allow" } },
  ]);
}

async function taskCount() {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).countDocuments({ organizationId: { $in: [orgA, orgB] } });
}

describe("T4 tenant task creation", () => {
  it("requires authentication and selected organization without writing", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("POST", route, { title: "Unauthorized" }), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("POST", route, { title: "No tenant" }), 403);
    assert.equal(await taskCount(), 0);
  });

  it("creates a tenant-owned task with safe fields, key and project stats", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const created = await client.raw("POST", route, { title: "  New task  ", status: "blocked", priority: "high", description: "Details", labels: ["urgent"], organizationId: orgB, reporterId: "user-2" });
    assert.equal(created.status, 201);
    assert.deepEqual(created.data, { id: created.data.id, key: "T4WA-1", projectId: "t4-write-p-a", title: "New task", status: "blocked" });

    const db = requireMongoDb();
    const record = await db.collection<AnyDoc>(COLLECTIONS.tasks).findOne({ _id: created.data.id });
    assert.equal(record?.organizationId, orgA);
    assert.equal(record?.reporterId, actorId);
    assert.equal(record?.priority, "high");
    assert.equal(record?.description, "Details");
    assert.deepEqual(record?.labels, ["urgent"]);
    assert.equal(record?.assigneeId, undefined);
    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: "t4-write-p-a" });
    assert.equal(project?.openTasks, 1);
    assert.equal(project?.blockedTasks, 1);
    assert.equal(project?.progress, 0);
    assert.equal(project?.tenantTaskSequence, 1);

    const second = await client.post<{ key: string }> (route, { title: "Second", status: "done" });
    assert.equal(second.key, "T4WA-2");
    const afterProject = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: "t4-write-p-a" });
    assert.equal(afterProject?.openTasks, 1);
    assert.equal(afterProject?.blockedTasks, 1);
    assert.equal(afterProject?.progress, 50);
  });

  it("denies foreign, missing, legacy, archived and explicitly denied projects", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [projectId, expected] of [
      ["t4-write-p-b", 404], ["t4-write-p-legacy", 404], ["unknown-project", 404],
      ["t4-write-p-denied", 403], ["t4-write-p-archived", 409],
    ] as const) {
      assert.equal(await client.status("POST", "/tenant/projects/" + projectId + "/tasks", { title: "Forbidden" }), expected);
    }
    assert.equal(await taskCount(), 0);
  });

  it("rejects bad payloads and does not insert", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const payload of [{}, { title: " " }, { title: 123 }, { title: "Valid", status: "invalid" }, { title: "Valid", labels: "bad" }]) {
      assert.equal(await client.status("POST", route, payload), 400);
    }
    assert.equal(await taskCount(), 0);
  });

  it("fails closed after membership revocation and unowned assignment", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId: "t4-write-p-a" }, { $unset: { organizationId: "" } });
    assert.equal(await client.status("POST", route, { title: "No assignment" }), 403);
    await assignments.updateOne({ projectId: "t4-write-p-a" }, { $set: { organizationId: orgA } });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("POST", route, { title: "Revoked" }), 403);
    assert.equal(await taskCount(), 0);
  });

  it("uses independently selected session organization, never body organizationId", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await a.status("POST", "/tenant/projects/t4-write-p-b/tasks", { title: "Foreign" }), 404);
    const created = await b.post<{ id: string }>("/tenant/projects/t4-write-p-b/tasks", { title: "Other tenant", organizationId: orgA });
    const task = await requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).findOne({ _id: created.id });
    assert.equal(task?.organizationId, orgB);
    assert.equal(await taskCount(), 1);
  });
});
