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

const orgA = "t4-tasks-a";
const orgB = "t4-tasks-b";
const actorId = ADMIN.userId;

async function fixtures() {
  const db = requireMongoDb();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA },
    { _id: orgB, slug: orgB },
  ]);
  const createdAt = new Date().toISOString();
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({ organizationId, userId: actorId, status: "active", role: "member", createdAt });
  }
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: "t4-tasks-p-a", organizationId: orgA, key: "T4TPA" },
    { _id: "t4-tasks-p-denied", organizationId: orgA, key: "T4TPD" },
    { _id: "t4-tasks-p-b", organizationId: orgB, key: "T4TPB" },
    { _id: "t4-tasks-p-legacy", key: "T4TPL" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.tasks).insertMany([
    { _id: "t4-tasks-a1", organizationId: orgA, projectId: "t4-tasks-p-a", key: "T4TA1", title: "Allowed first", status: "todo", comments: [{ body: "private-body" }] },
    { _id: "t4-tasks-a2", organizationId: orgA, projectId: "t4-tasks-p-a", key: "T4TA2", title: "Allowed second", status: "done" },
    { _id: "t4-tasks-denied", organizationId: orgA, projectId: "t4-tasks-p-denied", key: "T4TAD", title: "Denied task", status: "todo" },
    { _id: "t4-tasks-b1", organizationId: orgB, projectId: "t4-tasks-p-b", key: "T4TB1", title: "Foreign task", status: "todo" },
    { _id: "t4-tasks-legacy", projectId: "t4-tasks-p-a", key: "T4TAL", title: "Unowned task", status: "todo" },
    { _id: "t4-tasks-bad-parent", organizationId: orgA, projectId: "t4-tasks-p-b", key: "T4TAB", title: "Foreign parent", status: "todo" },
    { _id: "t4-tasks-legacy-parent", organizationId: orgA, projectId: "t4-tasks-p-legacy", key: "T4TAP", title: "Unowned parent", status: "todo" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-tasks-p-a:user-5", organizationId: orgA, projectId: "t4-tasks-p-a", userId: actorId, roleId: "developer", overrides: { "task.view": "allow" } },
    { _id: "t4-tasks-p-denied:user-5", organizationId: orgA, projectId: "t4-tasks-p-denied", userId: actorId, roleId: "developer", overrides: { "task.view": "deny" } },
    { _id: "t4-tasks-p-b:user-5", organizationId: orgB, projectId: "t4-tasks-p-b", userId: actorId, roleId: "developer", overrides: { "task.view": "allow" } },
  ]);
}

describe("T4 tenant task directory", () => {
  it("denies unauthenticated or unselected sessions", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("GET", "/tenant/tasks"), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("GET", "/tenant/tasks"), 403);
  });

  it("lists only authorized tasks and paginates after authorization", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.deepEqual(await client.get("/tenant/tasks?limit=1&offset=0"), [
      { id: "t4-tasks-a1", projectId: "t4-tasks-p-a", key: "T4TA1", title: "Allowed first", status: "todo" },
    ]);
    assert.deepEqual(await client.get("/tenant/tasks?limit=1&offset=1"), [
      { id: "t4-tasks-a2", projectId: "t4-tasks-p-a", key: "T4TA2", title: "Allowed second", status: "done" },
    ]);
    assert.deepEqual(await client.get("/tenant/tasks?limit=1&offset=2"), []);
    const json = JSON.stringify(await client.get("/tenant/tasks"));
    for (const forbiddenText of ["private-body", "Denied task", "Foreign task", "Unowned task", "Foreign parent", "Unowned parent"]) {
      assert.equal(json.includes(forbiddenText), false, forbiddenText);
    }
  });

  it("supports project filtering without honoring a forged organization selector", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal((await client.get<unknown[]>("/tenant/tasks?projectId=t4-tasks-p-a")).length, 2);
    assert.deepEqual(await client.get("/tenant/tasks?projectId=t4-tasks-p-b"), []);
    assert.deepEqual(await client.get("/tenant/tasks?projectId=t4-tasks-p-denied"), []);
    assert.equal((await client.get<unknown[]>("/tenant/tasks?organizationId=" + orgB)).length, 2);
  });

  it("fails closed when role assignment is unowned or its explicit permission is removed", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId: "t4-tasks-p-a", userId: actorId }, { $unset: { organizationId: "" } });
    assert.deepEqual(await client.get("/tenant/tasks"), []);
    await assignments.updateOne({ projectId: "t4-tasks-p-a", userId: actorId }, {
      $set: { organizationId: orgA, overrides: { "task.view": "deny" } },
    });
    assert.deepEqual(await client.get("/tenant/tasks"), []);
  });

  it("keeps separate sessions isolated and revocation effective on the next request", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.deepEqual((await a.get<Array<{ id: string }>>("/tenant/tasks")).map(t => t.id), ["t4-tasks-a1", "t4-tasks-a2"]);
    assert.deepEqual((await b.get<Array<{ id: string }>>("/tenant/tasks")).map(t => t.id), ["t4-tasks-b1"]);
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await a.status("GET", "/tenant/tasks"), 403);
    assert.deepEqual((await b.get<Array<{ id: string }>>("/tenant/tasks")).map(t => t.id), ["t4-tasks-b1"]);
  });

  it("enforces bounded pagination and invalid query rejection", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal((await client.get<unknown[]>("/tenant/tasks?limit=0")).length, 1);
    assert.equal(await client.status("GET", "/tenant/tasks?limit=-1"), 400);
    assert.equal(await client.status("GET", "/tenant/tasks?offset=-1"), 400);
  });
});
