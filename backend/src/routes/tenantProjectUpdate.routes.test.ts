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

const orgA = "t4-project-edit-a";
const orgB = "t4-project-edit-b";
const actorId = ADMIN.userId;
const route = "/tenant/projects/t4-project-edit-p-a";

async function fixtures() {
  const db = requireMongoDb();
  const createdAt = new Date().toISOString();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA }, { _id: orgB, slug: orgB },
  ]);
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({ organizationId, userId: actorId, role: "member", status: "active", createdAt });
  }
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: "t4-project-edit-p-a", id: "t4-project-edit-p-a", organizationId: orgA, key: "T4PEA", name: "Original", description: "Start", status: "active", managerId: actorId, memberIds: [actorId], lastActivity: "" },
    { _id: "t4-project-edit-p-denied", id: "t4-project-edit-p-denied", organizationId: orgA, key: "T4PED", name: "Denied", status: "active" },
    { _id: "t4-project-edit-p-archived", id: "t4-project-edit-p-archived", organizationId: orgA, key: "T4PEC", name: "Archived", status: "archived" },
    { _id: "t4-project-edit-p-b", id: "t4-project-edit-p-b", organizationId: orgB, key: "T4PEB", name: "Foreign", status: "active" },
    { _id: "t4-project-edit-p-legacy", id: "t4-project-edit-p-legacy", key: "T4PEL", name: "Legacy", status: "active" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-project-edit-p-a:user-5", organizationId: orgA, projectId: "t4-project-edit-p-a", userId: actorId, roleId: "developer", overrides: { "project.edit": "allow" } },
    { _id: "t4-project-edit-p-denied:user-5", organizationId: orgA, projectId: "t4-project-edit-p-denied", userId: actorId, roleId: "developer", overrides: { "project.edit": "deny", "project.view": "allow" } },
    { _id: "t4-project-edit-p-archived:user-5", organizationId: orgA, projectId: "t4-project-edit-p-archived", userId: actorId, roleId: "developer", overrides: { "project.edit": "allow" } },
    { _id: "t4-project-edit-p-b:user-5", organizationId: orgB, projectId: "t4-project-edit-p-b", userId: actorId, roleId: "developer", overrides: { "project.edit": "allow" } },
  ]);
}
async function stored(id = "t4-project-edit-p-a") {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).findOne({ _id: id });
}

describe("T4 tenant project updates", () => {
  it("requires authentication and a selected organization", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("PATCH", route, { name: "Unauthenticated" }), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("PATCH", route, { name: "No tenant" }), 403);
    assert.equal((await stored())?.name, "Original");
  });

  it("edits allowlisted project fields without changing tenant ownership or privileged fields", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const response = await client.raw("PATCH", route, {
      name: "  Renamed project  ", description: "Notes", status: "on_hold", iconColor: "#123456",
      startDate: "2026-12-12", targetDate: "2027-01-15",
      organizationId: orgB, key: "HACK", managerId: "user-2", memberIds: ["user-2"], projectGit: { token: "secret" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(response.data, { id: "t4-project-edit-p-a", key: "T4PEA", name: "Renamed project", status: "on_hold" });
    const project = await stored();
    assert.equal(project?.organizationId, orgA);
    assert.equal(project?.key, "T4PEA");
    assert.equal(project?.managerId, actorId);
    assert.deepEqual(project?.memberIds, [actorId]);
    assert.equal(project?.projectGit, undefined);
    assert.equal(project?.name, "Renamed project");
    assert.equal(project?.description, "Notes");
    assert.equal(project?.status, "on_hold");
    assert.equal(project?.startDate, "2026-12-12");
    assert.equal(project?.targetDate, "2027-01-15");
    assert.ok(project?.lastActivity);
  });

  it("keeps archived projects read-only except for status-only restoration", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const archived = "/tenant/projects/t4-project-edit-p-archived";
    assert.equal(await client.status("PATCH", archived, { name: "Forbidden" }), 409);
    assert.equal(await client.status("PATCH", archived, { status: "active", name: "Forbidden" }), 409);
    assert.equal(await client.status("PATCH", archived, { status: "archived" }), 409);
    assert.equal(await client.status("PATCH", archived, { status: "active" }), 200);
    assert.equal((await stored("t4-project-edit-p-archived"))?.status, "active");
    assert.equal(await client.status("PATCH", archived, { name: "Restored" }), 200);
    assert.equal((await stored("t4-project-edit-p-archived"))?.name, "Restored");
  });

  it("rejects invalid or empty changes without writes", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const payload of [{}, { name: 12 }, { status: "invalid" }, { name: "x".repeat(201) }, { description: ["array"] }]) {
      assert.equal(await client.status("PATCH", route, payload), 400);
    }
    assert.equal((await stored())?.name, "Original");
  });

  it("denies missing, legacy, cross-tenant and unassigned projects", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const [id, code] of [
      ["t4-project-edit-p-b", 404], ["t4-project-edit-p-legacy", 404],
      ["missing", 404], ["t4-project-edit-p-denied", 403],
    ] as const) {
      assert.equal(await client.status("PATCH", "/tenant/projects/" + id, { name: "Denied" }), code, id);
    }
    assert.equal((await stored("t4-project-edit-p-b"))?.name, "Foreign");
  });

  it("fails closed on unowned assignment and membership revocation", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const assignments = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments);
    await assignments.updateOne({ projectId: "t4-project-edit-p-a" }, { $unset: { organizationId: "" } });
    assert.equal(await client.status("PATCH", route, { name: "No assignment" }), 403);
    await assignments.updateOne({ projectId: "t4-project-edit-p-a" }, { $set: { organizationId: orgA } });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("PATCH", route, { name: "Revoked" }), 403);
    assert.equal((await stored())?.name, "Original");
  });

  it("uses independently selected session organizations, never the body tenant ID", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await a.status("PATCH", "/tenant/projects/t4-project-edit-p-b", { name: "Foreign" }), 404);
    assert.equal(await b.status("PATCH", route, { name: "Foreign" }), 404);
    assert.equal(await b.status("PATCH", "/tenant/projects/t4-project-edit-p-b", { name: "Own tenant", organizationId: orgA }), 200);
    assert.equal((await stored("t4-project-edit-p-b"))?.name, "Own tenant");
    assert.equal((await stored())?.name, "Original");
  });
});
