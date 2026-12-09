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

const orgA = "t4-project-delete-a";
const orgB = "t4-project-delete-b";
const actorId = ADMIN.userId;
const memberId = DEVELOPER.userId;
const projectId = "t4-project-delete-p-a";
const route = "/tenant/projects/" + projectId;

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
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: projectId, id: projectId, key: "T4PDA", organizationId: orgA, status: "archived", managerId: actorId, memberIds: [actorId, memberId] },
    { _id: "t4-project-delete-active", id: "t4-project-delete-active", key: "T4PDC", organizationId: orgA, status: "active", managerId: actorId, memberIds: [actorId] },
    { _id: "t4-project-delete-denied", id: "t4-project-delete-denied", key: "T4PDD", organizationId: orgA, status: "archived", managerId: actorId, memberIds: [actorId] },
    { _id: "t4-project-delete-foreign", id: "t4-project-delete-foreign", key: "T4PDB", organizationId: orgB, status: "archived", managerId: actorId, memberIds: [actorId] },
    { _id: "t4-project-delete-legacy", id: "t4-project-delete-legacy", key: "T4PDL", status: "archived", managerId: actorId, memberIds: [actorId] },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: projectId + ":" + actorId, organizationId: orgA, projectId, userId: actorId, roleId: "project_manager", overrides: { "project.delete": "allow" } },
    { _id: projectId + ":" + memberId, organizationId: orgA, projectId, userId: memberId, roleId: "developer", overrides: { "project.view": "allow" } },
    { _id: "t4-project-delete-active:" + actorId, organizationId: orgA, projectId: "t4-project-delete-active", userId: actorId, roleId: "project_manager", overrides: { "project.delete": "allow" } },
    { _id: "t4-project-delete-denied:" + actorId, organizationId: orgA, projectId: "t4-project-delete-denied", userId: actorId, roleId: "project_manager", overrides: { "project.delete": "deny" } },
    { _id: "t4-project-delete-foreign:" + actorId, organizationId: orgB, projectId: "t4-project-delete-foreign", userId: actorId, roleId: "project_manager", overrides: { "project.delete": "allow" } },
  ]);
}
async function stored(id = projectId) {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: id });
}
async function assignments() {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).find({ projectId }).toArray();
}
async function authorizedClient() {
  const client = await server.clientFor(ADMIN.email);
  await client.post("/auth/active-organization", { organizationId: orgA });
  return client;
}

describe("T4 tenant project deletion", () => {
  it("requires login and a selected tenant", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("DELETE", route), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("DELETE", route), 403);
    assert.ok(await stored());
  });

  it("deletes only archived dependency-free projects and owned grants", async () => {
    await fixtures();
    const client = await authorizedClient();
    assert.equal(await client.status("DELETE", route), 204);
    assert.equal(await stored(), null);
    assert.deepEqual(await assignments(), []);
    assert.equal(await client.status("DELETE", route), 404);
    assert.ok(await stored("t4-project-delete-foreign"));
    assert.equal((await requireMongoDb().collection<AnyDoc>(COLLECTIONS.organizationMemberships)
      .findOne({ organizationId: orgA, userId: memberId }))?.status, "active");
  });

  it("refuses nonarchived, foreign, unowned, unauthorized and missing projects", async () => {
    await fixtures();
    const client = await authorizedClient();
    for (const [id, expected] of [
      ["t4-project-delete-active", 409], ["t4-project-delete-foreign", 404],
      ["t4-project-delete-legacy", 404], ["t4-project-delete-denied", 403],
      ["missing-project", 404],
    ] as const) {
      assert.equal(await client.status("DELETE", "/tenant/projects/" + id), expected, id);
    }
    assert.ok(await stored());
  });

  it("refuses assigned tasks with owned, foreign and legacy provenance", async () => {
    for (const owner of [orgA, orgB, undefined]) {
      await server.reset();
      await fixtures();
      await requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks).insertOne({
        _id: "t4-project-delete-task", id: "t4-project-delete-task",
        key: "T4PD-T1", projectId, ...(owner ? { organizationId: owner } : {}),
      });
      const client = await authorizedClient();
      assert.equal(await client.status("DELETE", route), 409);
      assert.ok(await stored());
      assert.equal((await assignments()).length, 2);
    }
  });

  it("refuses comments, documents, activity, notifications and legacy user references", async () => {
    for (const name of [
      COLLECTIONS.taskComments, COLLECTIONS.documents,
      COLLECTIONS.activity, COLLECTIONS.notifications,
    ]) {
      await server.reset();
      await fixtures();
      await requireMongoDb().collection<AnyDoc>(name).insertOne({
        _id: "t4-project-delete-dependent", projectId, organizationId: orgA,
      });
      const client = await authorizedClient();
      assert.equal(await client.status("DELETE", route), 409, name);
      assert.ok(await stored());
    }
    await server.reset();
    await fixtures();
    await requireMongoDb().collection<AnyDoc>(COLLECTIONS.users).updateOne(
      { _id: actorId }, { $addToSet: { projectIds: projectId } },
    );
    const client = await authorizedClient();
    assert.equal(await client.status("DELETE", route), 409);
    assert.ok(await stored());
  });

  it("refuses foreign and unowned role records instead of deleting them", async () => {
    for (const owner of [orgB, undefined]) {
      await server.reset();
      await fixtures();
      await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).updateOne(
        { projectId, userId: memberId },
        owner ? { $set: { organizationId: owner } } : { $unset: { organizationId: "" } },
      );
      const client = await authorizedClient();
      assert.equal(await client.status("DELETE", route), 409);
      assert.equal((await assignments()).length, 2);
      assert.ok(await stored());
    }
  });

  it("refuses manager mismatch, roster damage and permission revocation", async () => {
    await fixtures();
    const client = await authorizedClient();
    const db = requireMongoDb();
    await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne({ _id: projectId }, { $set: { managerId: memberId } });
    assert.equal(await client.status("DELETE", route), 403);
    await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      { _id: projectId }, { $set: { managerId: actorId, memberIds: [actorId] } },
    );
    assert.equal(await client.status("DELETE", route), 409);
    await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne({ _id: projectId }, { $set: { memberIds: [actorId, memberId] } });
    await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).updateOne(
      { projectId, userId: actorId }, { $set: { overrides: { "project.view": "allow" } } },
    );
    assert.equal(await client.status("DELETE", route), 403);
    assert.ok(await stored());
  });

  it("denies revoked membership and independently selected foreign tenant", async () => {
    await fixtures();
    const a = await authorizedClient();
    const b = await server.clientFor(ADMIN.email);
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await b.status("DELETE", route + "?organizationId=" + orgA), 404);
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await a.status("DELETE", route), 403);
    assert.ok(await stored());
  });
});
