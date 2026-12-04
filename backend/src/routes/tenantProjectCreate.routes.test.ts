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

const orgA = "t4-project-create-a";
const orgB = "t4-project-create-b";
const actorId = ADMIN.userId;
const route = "/tenant/projects";

async function fixtures(roleA: "admin" | "project_manager" | "member" | "viewer" = "admin") {
  const db = requireMongoDb();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, slug: orgA }, { _id: orgB, slug: orgB },
  ]);
  const createdAt = new Date().toISOString();
  await insertMembership({ organizationId: orgA, userId: actorId, role: roleA, status: "active", createdAt });
  await insertMembership({ organizationId: orgB, userId: actorId, role: "member", status: "active", createdAt });
}

async function project(key: string) {
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).findOne({ key });
}

describe("T4 tenant project creation", () => {
  it("requires authentication and an active selected organization", async () => {
    await fixtures();
    assert.equal(await server.anonymous().status("POST", route, { name: "Alpha", key: "T4PCA" }), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("POST", route, { name: "Alpha", key: "T4PCA" }), 403);
    assert.equal(await project("T4PCA"), null);
  });

  it("provisions tenant-owned project with creator assignment and safe response atomically", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    const result = await client.raw("POST", route, {
      key: "t4pca", name: "  Tenant Project  ", description: "Description",
      iconColor: "#123456", status: "active", startDate: "2027-01-01", targetDate: "2027-03-01",
      organizationId: orgB, managerId: "user-2", memberIds: ["user-2"], projectGit: { token: "wrong" },
    });
    assert.equal(result.status, 201);
    assert.deepEqual(result.data, { id: result.data.id, key: "T4PCA", name: "Tenant Project", status: "active" });
    const stored = await project("T4PCA");
    assert.equal(stored?.organizationId, orgA);
    assert.equal(stored?.managerId, actorId);
    assert.deepEqual(stored?.memberIds, [actorId]);
    assert.equal(stored?.description, "Description");
    assert.equal(stored?.iconColor, "#123456");
    assert.equal(stored?.startDate, "2027-01-01");
    assert.equal(stored?.targetDate, "2027-03-01");
    assert.equal(stored?.projectGit, undefined);
    const roles = await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments)
      .find({ projectId: result.data.id }).toArray();
    assert.equal(roles.length, 1);
    assert.equal(roles[0].organizationId, orgA);
    assert.equal(roles[0].userId, actorId);
    assert.equal(roles[0].overrides["project.edit"], "allow");
    assert.equal(roles[0].overrides["task.create"], "allow");
    assert.equal(roles[0].overrides["task.assign"], "allow");
    assert.equal(await client.status("POST", route, { name: "Duplicate", key: "T4PCA" }), 409);
    assert.equal(await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).countDocuments({ key: "T4PCA" }), 1);
  });

  it("allows project managers but denies members and viewers, even if global roles are admin", async () => {
    await fixtures("project_manager");
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("POST", route, { name: "Project Manager Project", key: "T4PCM" }), 201);
    const memberships = requireMongoDb().collection<AnyDoc>(COLLECTIONS.organizationMemberships);
    await memberships.updateOne({ organizationId: orgA, userId: actorId }, { $set: { role: "member" } });
    assert.equal(await client.status("POST", route, { name: "Not authorized", key: "T4PCN" }), 403);
    await memberships.updateOne({ organizationId: orgA, userId: actorId }, { $set: { role: "viewer" } });
    assert.equal(await client.status("POST", route, { name: "Still forbidden", key: "T4PCV" }), 403);
    assert.equal(await project("T4PCN"), null);
    assert.equal(await project("T4PCV"), null);
  });

  it("denies project creation in a selected organization without an approved creator role", async () => {
    await fixtures();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal(await b.status("POST", route, { name: "Foreign attempt", key: "T4PCF", organizationId: orgA }), 403);
    assert.equal(await a.status("POST", route, { name: "Own project", key: "T4PCO", organizationId: orgB }), 201);
    assert.equal((await project("T4PCO"))?.organizationId, orgA);
    assert.equal(await project("T4PCF"), null);
  });

  it("rejects duplicates across organizations and legacy projects without disclosing project contents", async () => {
    await fixtures();
    const db = requireMongoDb();
    await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
      { _id: "t4-existing-foreign", id: "t4-existing-foreign", organizationId: orgB, key: "T4PCF", name: "Secret" },
      { _id: "t4-existing-legacy", id: "t4-existing-legacy", key: "T4PCL", name: "Legacy" },
    ]);
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("POST", route, { name: "Duplicate", key: "T4PCF" }), 409);
    assert.equal(await client.status("POST", route, { name: "Duplicate", key: "T4PCL" }), 409);
    assert.equal(await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments)
      .countDocuments({ projectId: { $in: ["t4-existing-foreign", "t4-existing-legacy"] } }), 0);
  });

  it("rejects invalid project identifiers and malformed data without writes", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const payload of [
      {}, { name: "A", key: "a" }, { name: "A", key: "BAD-KEY" },
      { name: "A", key: "1START" }, { name: "A", key: "TOOLONGPROJECTKEY17" },
      { name: "A", key: "VALID1", status: "archived" },
      { name: "", key: "VALID2" }, { name: 10, key: "VALID3" },
    ]) {
      assert.equal(await client.status("POST", route, payload), 400);
    }
    assert.equal(await project("VALID1"), null);
  });

  it("blocks disabled memberships without leaving partial project or assignment records", async () => {
    await fixtures();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    await setMembershipStatus(orgA, actorId, "disabled");
    assert.equal(await client.status("POST", route, { name: "Revoked", key: "T4PCR" }), 403);
    assert.equal(await project("T4PCR"), null);
    assert.equal(await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments)
      .countDocuments({ organizationId: orgA }), 0);
  });
});
