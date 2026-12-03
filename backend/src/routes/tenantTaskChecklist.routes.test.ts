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

const orgA = "t4-check-a";
const orgB = "t4-check-b";
const actorId = ADMIN.userId;
const route = "/tenant/tasks/t4-check-task-a/checklist";
const itemRoute = route + "/check-item?done=true";

async function fixtures() {
  const db = requireMongoDb();
  const now = new Date().toISOString();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA }, { _id: orgB, slug: orgB },
  ]);
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({ organizationId, userId: actorId, role: "member", status: "active", createdAt: now });
  }
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: "t4-check-p-a", id: "t4-check-p-a", key: "T4CKA", organizationId: orgA, status: "active", lastActivity: "" },
    { _id: "t4-check-p-denied", id: "t4-check-p-denied", key: "T4CKD", organizationId: orgA, status: "active" },
    { _id: "t4-check-p-archived", id: "t4-check-p-archived", key: "T4CKC", organizationId: orgA, status: "archived" },
    { _id: "t4-check-p-b", id: "t4-check-p-b", key: "T4CKB", organizationId: orgB, status: "active" },
    { _id: "t4-check-p-old", id: "t4-check-p-old", key: "T4CKO", status: "active" },
  ]);
  const checklist = [{ id: "check-item", label: "Completed work", done: false }];
  await db.collection<AnyDoc>(COLLECTIONS.tasks).insertMany([
    { _id: "t4-check-task-a", id: "t4-check-task-a", key: "T4CK-1", organizationId: orgA, projectId: "t4-check-p-a", checklist, updatedAt: "" },
    { _id: "t4-check-task-denied", id: "t4-check-task-denied", key: "T4CK-2", organizationId: orgA, projectId: "t4-check-p-denied", checklist },
    { _id: "t4-check-task-archived", id: "t4-check-task-archived", key: "T4CK-3", organizationId: orgA, projectId: "t4-check-p-archived", checklist },
    { _id: "t4-check-task-b", id: "t4-check-task-b", key: "T4CK-4", organizationId: orgB, projectId: "t4-check-p-b", checklist },
    { _id: "t4-check-task-legacy", id: "t4-check-task-legacy", key: "T4CK-5", projectId: "t4-check-p-a", checklist },
    { _id: "t4-check-task-bad-parent", id: "t4-check-task-bad-parent", key: "T4CK-6", organizationId: orgA, projectId: "t4-check-p-b", checklist },
    { _id: "t4-check-task-old-parent", id: "t4-check-task-old-parent", key: "T4CK-7", organizationId: orgA, projectId: "t4-check-p-old", checklist },
    { _id: "t4-check-task-malformed", id: "t4-check-task-malformed", key: "T4CK-8", organizationId: orgA, projectId: "t4-check-p-a", checklist: [{ id: "dup", label: "one", done: false }, { id: "dup", label: "two", done: false }] },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-check-p-a:user-5", organizationId: orgA, projectId: "t4-check-p-a", userId: actorId, roleId: "developer", overrides: { "task.view": "allow", "task.edit": "allow" } },
    { _id: "t4-check-p-denied:user-5", organizationId: orgA, projectId: "t4-check-p-denied", userId: actorId, roleId: "developer", overrides: { "task.view": "deny", "task.edit": "deny" } },
    { _id: "t4-check-p-archived:user-5", organizationId: orgA, projectId: "t4-check-p-archived", userId: actorId, roleId: "developer", overrides: { "task.view": "allow", "task.edit": "allow" } },
    { _id: "t4-check-p-b:user-5", organizationId: orgB, projectId: "t4-check-p-b", userId: actorId, roleId: "developer", overrides: { "task.view": "allow", "task.edit": "allow" } },
  ]);
}

async function task(id = "t4-check-task-a") {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).findOne({ _id: id });
}

describe("T4 tenant task checklist", () => {
  it("requires authentication and a selected organization", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("GET", route), 401);
    assert.equal(await server.anonymous().status("PATCH", itemRoute), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("GET", route), 403);
    assert.equal(await client.status("PATCH", itemRoute), 403);
    assert.equal((await task())?.checklist[0].done, false);
  });

  it("returns only allowlisted checklist item fields and toggles transactionally", async () => {
    await fixtures();
    const db = requireMongoDb();
    await db.collection<AnyDoc>(COLLECTIONS.tasks).updateOne(
      { _id: "t4-check-task-a" }, { $set: { checklist: [{ id: "check-item", label: "Completed work", done: false, organizationId: orgB, secret: "hidden" }] } },
    );
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.deepEqual(await client.get(route), [{ id: "check-item", label: "Completed work", done: false }]);
    const result = await client.raw("PATCH", itemRoute);
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, [{ id: "check-item", label: "Completed work", done: true }]);
    const stored = await task();
    assert.equal(stored?.organizationId, orgA);
    assert.equal(stored?.checklist[0].done, true);
    assert.equal(stored?.checklist[0].secret, "hidden");
    assert.equal(typeof stored?.updatedAt, "string");
    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: "t4-check-p-a" });
    assert.ok(project?.lastActivity);
    assert.equal(await client.status("PATCH", route + "/check-item?done=false"), 200);
    assert.equal((await task())?.checklist[0].done, false);
  });

  it("separates view and edit permissions", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId: "t4-check-p-a" }, { $set: { overrides: { "task.view": "allow" } } });
    assert.equal(await client.status("GET", route), 200);
    assert.equal(await client.status("PATCH", itemRoute), 403);
    await assignments.updateOne({ projectId: "t4-check-p-a" }, { $set: { overrides: { "task.edit": "allow" } } });
    assert.equal(await client.status("GET", route), 403);
    assert.equal(await client.status("PATCH", itemRoute), 200);
  });

  it("rejects malformed and missing checklist entries, invalid boolean query", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("GET", "/tenant/tasks/t4-check-task-malformed/checklist"), 409);
    assert.equal(await client.status("PATCH", "/tenant/tasks/t4-check-task-malformed/checklist/dup?done=true"), 409);
    assert.equal(await client.status("PATCH", route + "/not-found?done=true"), 400);
    assert.equal(await client.status("PATCH", route + "/check-item"), 400);
    assert.equal(await client.status("PATCH", route + "/check-item?done=invalid"), 400);
    assert.equal((await task())?.checklist[0].done, false);
  });

  it("refuses foreign, missing, legacy, inconsistent-parent and unauthorized task access", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [id, status] of [
      ["t4-check-task-b", 404], ["t4-check-task-legacy", 404],
      ["t4-check-task-bad-parent", 404], ["t4-check-task-old-parent", 404],
      ["missing", 404], ["t4-check-task-denied", 403],
    ] as const) {
      assert.equal(await client.status("GET", "/tenant/tasks/" + id + "/checklist"), status, id);
      assert.equal(await client.status("PATCH", "/tenant/tasks/" + id + "/checklist/check-item?done=true"), status, id);
    }
    assert.equal(await client.status("GET", "/tenant/tasks/t4-check-task-archived/checklist"), 200);
    assert.equal(await client.status("PATCH", "/tenant/tasks/t4-check-task-archived/checklist/check-item?done=true"), 409);
    assert.equal((await task("t4-check-task-b"))?.checklist[0].done, false);
  });

  it("fails closed on membership revocation and an unowned assignment", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId: "t4-check-p-a" }, { $unset: { organizationId: "" } });
    assert.equal(await client.status("GET", route), 403);
    assert.equal(await client.status("PATCH", itemRoute), 403);
    await assignments.updateOne({ projectId: "t4-check-p-a" }, { $set: { organizationId: orgA } });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("GET", route), 403);
    assert.equal(await client.status("PATCH", itemRoute), 403);
  });

  it("uses independent session tenants and ignores client organization arguments", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await a.status("GET", "/tenant/tasks/t4-check-task-b/checklist"), 404);
    assert.equal(await b.status("PATCH", itemRoute + "&organizationId=" + orgA), 404);
    assert.deepEqual(await b.get("/tenant/tasks/t4-check-task-b/checklist"), [{ id: "check-item", label: "Completed work", done: false }]);
  });

  it("creates and deletes a checklist item, preserving existing embedded metadata", async () => {
    await fixtures();
    const db = requireMongoDb();
    await db.collection<AnyDoc>(COLLECTIONS.tasks).updateOne(
      { _id: "t4-check-task-a" },
      { $set: { checklist: [{ id: "check-item", label: "Completed work", done: false, secret: "preserve" }] } },
    );
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const added = await client.raw("POST", route, { label: "  Verify result  ", id: "client-id", done: true, organizationId: orgB });
    assert.equal(added.status, 201);
    assert.equal(added.data.length, 2);
    assert.deepEqual(added.data[0], { id: "check-item", label: "Completed work", done: false });
    const addedItem = added.data[1];
    assert.ok(addedItem.id.startsWith("check-"));
    assert.deepEqual({ label: addedItem.label, done: addedItem.done }, { label: "Verify result", done: false });
    const created = await task();
    assert.equal(created?.organizationId, orgA);
    assert.equal(created?.checklist[0].secret, "preserve");
    assert.equal(created?.checklist[1].id, addedItem.id);
    assert.ok(created?.updatedAt);
    const parent = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: "t4-check-p-a" });
    assert.ok(parent?.lastActivity);

    const removed = await client.raw("DELETE", route + "/" + encodeURIComponent(addedItem.id));
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.data, [{ id: "check-item", label: "Completed work", done: false }]);
    assert.equal((await task())?.checklist[0].secret, "preserve");
    assert.equal((await task())?.checklist.length, 1);
  });

  it("does not create or remove items on malformed, full, or invalid checklist data", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const payload of [{}, { label: "" }, { label: 12 }, { label: "x".repeat(201) }]) {
      assert.equal(await client.status("POST", route, payload), 400);
    }
    assert.equal(await client.status("DELETE", route + "/missing"), 404);
    assert.equal(await client.status("POST", "/tenant/tasks/t4-check-task-malformed/checklist", { label: "New" }), 409);
    assert.equal(await client.status("DELETE", "/tenant/tasks/t4-check-task-malformed/checklist/dup"), 409);
    const db = requireMongoDb();
    await db.collection<AnyDoc>(COLLECTIONS.tasks).updateOne({ _id: "t4-check-task-a" }, {
      $set: { checklist: Array.from({ length: 200 }, (_, i) => ({ id: "item-" + i, label: "Item " + i, done: false })) },
    });
    assert.equal(await client.status("POST", route, { label: "Over capacity" }), 409);
    assert.equal((await task())?.checklist.length, 200);
  });

  it("enforces task.edit independently for checklist creation and deletion", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId: "t4-check-p-a" }, { $set: { overrides: { "task.view": "allow" } } });
    assert.equal(await client.status("POST", route, { label: "Denied" }), 403);
    assert.equal(await client.status("DELETE", route + "/check-item"), 403);
    await assignments.updateOne({ projectId: "t4-check-p-a" }, { $set: { overrides: { "task.edit": "allow" } } });
    assert.equal(await client.status("POST", route, { label: "Permitted" }), 201);
    assert.equal(await client.status("DELETE", route + "/check-item"), 200);
  });

  it("rejects foreign, legacy, denied, archived and inconsistent-parent checklist mutations", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [id, status] of [
      ["t4-check-task-b", 404], ["t4-check-task-legacy", 404],
      ["t4-check-task-bad-parent", 404], ["t4-check-task-old-parent", 404],
      ["missing", 404], ["t4-check-task-denied", 403],
      ["t4-check-task-archived", 409],
    ] as const) {
      assert.equal(await client.status("POST", "/tenant/tasks/" + id + "/checklist", { label: "Not yours" }), status, id);
      assert.equal(await client.status("DELETE", "/tenant/tasks/" + id + "/checklist/check-item"), status, id);
    }
    assert.equal((await task("t4-check-task-b"))?.checklist.length, 1);
  });

  it("enforces revoked membership and independent organization sessions for item management", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await a.status("POST", "/tenant/tasks/t4-check-task-b/checklist", { label: "Cross-tenant" }), 404);
    assert.equal(await b.status("DELETE", route + "/check-item"), 404);
    assert.equal(await b.status("POST", "/tenant/tasks/t4-check-task-b/checklist", { label: "Own" }), 201);
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await a.status("POST", route, { label: "Revoked" }), 403);
    assert.equal(await a.status("DELETE", route + "/check-item"), 403);
    assert.equal((await task())?.checklist.length, 1);
  });

});
