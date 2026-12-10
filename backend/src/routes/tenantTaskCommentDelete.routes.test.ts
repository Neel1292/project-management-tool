import "../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { insertMembership, setMembershipStatus } from "../database/repositories/memberships";
import { ADMIN, DEVELOPER, startServer, type TestServer } from "../test/harness";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

const a = "t4-comment-delete-a", b = "t4-comment-delete-b";
const projectId = "t4-comment-delete-p-a", taskId = "t4-comment-delete-t-a";
const route = "/tenant/tasks/" + taskId + "/comments/cm-own";
const actorId = ADMIN.userId;

async function fixtures() {
  const db = requireMongoDb(), createdAt = new Date().toISOString();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([{ _id: a, slug: a }, { _id: b, slug: b }]);
  for (const organizationId of [a, b]) {
    await insertMembership({ organizationId, userId: actorId, role: "member", status: "active", createdAt });
  }
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: projectId, id: projectId, key: "T4CDA", organizationId: a, status: "active", lastActivity: "" },
    { _id: "t4-comment-delete-p-b", id: "t4-comment-delete-p-b", key: "T4CDB", organizationId: b, status: "active" },
    { _id: "t4-comment-delete-p-old", id: "t4-comment-delete-p-old", key: "T4CDO", status: "active" },
    { _id: "t4-comment-delete-p-archived", id: "t4-comment-delete-p-archived", key: "T4CDC", organizationId: a, status: "archived" },
    { _id: "t4-comment-delete-p-denied", id: "t4-comment-delete-p-denied", key: "T4CDD", organizationId: a, status: "active" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.tasks).insertMany([
    { _id: taskId, id: taskId, key: "T4CDA-1", organizationId: a, projectId, status: "todo", commentCount: 2 },
    { _id: "t4-comment-delete-t-b", id: "t4-comment-delete-t-b", key: "T4CDB-1", organizationId: b, projectId: "t4-comment-delete-p-b", commentCount: 0 },
    { _id: "t4-comment-delete-t-old", id: "t4-comment-delete-t-old", key: "T4CDO-1", projectId, commentCount: 0 },
    { _id: "t4-comment-delete-t-wrong-parent", id: "t4-comment-delete-t-wrong-parent", key: "T4CDW-1", organizationId: a, projectId: "t4-comment-delete-p-b", commentCount: 0 },
    { _id: "t4-comment-delete-t-archived", id: "t4-comment-delete-t-archived", key: "T4CDC-1", organizationId: a, projectId: "t4-comment-delete-p-archived", commentCount: 0 },
    { _id: "t4-comment-delete-t-denied", id: "t4-comment-delete-t-denied", key: "T4CDD-1", organizationId: a, projectId: "t4-comment-delete-p-denied", commentCount: 0 },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: projectId + ":" + actorId, projectId, userId: actorId, organizationId: a, roleId: "developer", overrides: { "task.edit": "allow" } },
    { _id: "t4-comment-delete-p-b:" + actorId, projectId: "t4-comment-delete-p-b", userId: actorId, organizationId: b, roleId: "developer", overrides: { "task.edit": "allow" } },
    { _id: "t4-comment-delete-p-archived:" + actorId, projectId: "t4-comment-delete-p-archived", userId: actorId, organizationId: a, roleId: "developer", overrides: { "task.edit": "allow" } },
    { _id: "t4-comment-delete-p-denied:" + actorId, projectId: "t4-comment-delete-p-denied", userId: actorId, organizationId: a, roleId: "developer", overrides: { "task.edit": "deny" } },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.taskComments).insertMany([
    { _id: taskId + ":cm-own", id: "cm-own", taskId, projectId, organizationId: a, authorId: actorId, body: "Own", i: 0, createdAt },
    { _id: taskId + ":cm-other", id: "cm-other", taskId, projectId, organizationId: a, authorId: DEVELOPER.userId, body: "Other author", i: 1, createdAt },
  ]);
}
async function clientA() {
  const client = await server.clientFor(ADMIN.email);
  await client.post("/auth/active-organization", { organizationId: a });
  return client;
}
async function count() {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.taskComments).countDocuments({ taskId });
}
describe("T4 tenant comment deletion", () => {
  it("rejects anonymous and unselected tenant sessions", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("DELETE", route), 401);
    assert.equal(await (await server.clientFor(ADMIN.email)).status("DELETE", route), 403);
    assert.equal(await count(), 2);
  });

  it("transactionally removes only the author's tenant-owned comment and updates counters", async () => {
    await fixtures();
    const client = await clientA();
    assert.equal(await client.status("DELETE", route), 204);
    assert.equal(await count(), 1);
    assert.equal((await requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).findOne({ _id: taskId }))?.commentCount, 1);
    assert.ok((await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: projectId }))?.lastActivity);
    assert.equal(await client.status("DELETE", route), 404);
    assert.equal((await requireMongoDb().collection<AnyDoc>(COLLECTIONS.taskComments)
      .findOne({ id: "cm-other" }))?.body, "Other author");
  });

  it("forbids deleting another author's comment", async () => {
    await fixtures();
    const client = await clientA();
    assert.equal(await client.status("DELETE", "/tenant/tasks/" + taskId + "/comments/cm-other"), 403);
    assert.equal(await count(), 2);
    assert.equal((await requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).findOne({ _id: taskId }))?.commentCount, 2);
  });

  it("fails closed on foreign, legacy and wrong-parent comment ownership", async () => {
    for (const change of [{ organizationId: b }, { organizationId: undefined }, { projectId: "t4-comment-delete-p-b" }]) {
      await server.reset();
      await fixtures();
      const changes = change.organizationId === undefined ? { $unset: { organizationId: "" } } : { $set: change };
      await requireMongoDb().collection<AnyDoc>(COLLECTIONS.taskComments).updateOne(
        { id: "cm-other" }, changes,
      );
      const client = await clientA();
      assert.equal(await client.status("DELETE", route), 409);
      assert.equal(await count(), 2);
    }
  });

  it("refuses foreign, unowned, mismatched, denied, archived or missing tasks", async () => {
    await fixtures();
    const client = await clientA();
    for (const [id, code] of [
      ["t4-comment-delete-t-b", 404],
      ["t4-comment-delete-t-old", 404],
      ["t4-comment-delete-t-wrong-parent", 404],
      ["t4-comment-delete-t-denied", 403],
      ["t4-comment-delete-t-archived", 409],
      ["missing", 404],
    ] as const) {
      assert.equal(await client.status("DELETE", "/tenant/tasks/" + id + "/comments/cm-own"), code, id);
    }
    assert.equal(await count(), 2);
  });

  it("requires explicit task.edit grant and active organization membership", async () => {
    await fixtures();
    const client = await clientA();
    const roles = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await roles.updateOne({ projectId, userId: actorId }, { $set: { overrides: { "task.view": "allow" } } });
    assert.equal(await client.status("DELETE", route), 403);
    await roles.updateOne({ projectId, userId: actorId }, { $set: { overrides: { "task.edit": "allow" } }, $unset: { organizationId: "" } });
    assert.equal(await client.status("DELETE", route), 403);
    await roles.updateOne({ projectId, userId: actorId }, { $set: { organizationId: a } });
    await setMembershipStatus(a, actorId, "disabled");
    assert.equal(await client.status("DELETE", route), 403);
    assert.equal(await count(), 2);
  });

  it("uses session-selected tenant and ignores query tenant overrides", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: b });
    assert.equal(await client.status("DELETE", route + "?organizationId=" + a), 404);
    assert.equal(await count(), 2);
  });
});
