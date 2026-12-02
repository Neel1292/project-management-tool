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

const orgA = "t4-org-a";
const orgB = "t4-org-b";
const actorId = ADMIN.userId;

async function seedTenantRecords() {
  const db = requireMongoDb();
  await db.collection<AnyDoc>(COLLECTIONS.organizations).insertMany([
    { _id: orgA, id: orgA, slug: orgA },
    { _id: orgB, id: orgB, slug: orgB },
  ]);
  const createdAt = new Date().toISOString();
  for (const organizationId of [orgA, orgB]) {
    await insertMembership({
      userId: actorId, organizationId, role: "member", status: "active", createdAt,
    });
  }
  await db.collection<AnyDoc>(COLLECTIONS.projects).insertMany([
    { _id: "t4-p-a", id: "t4-p-a", organizationId: orgA, key: "T4PROJA", name: "A project", status: "active" },
    { _id: "t4-p-b", id: "t4-p-b", organizationId: orgB, key: "T4PROJB", name: "B project", status: "active" },
    { _id: "t4-p-legacy", id: "t4-p-legacy", key: "T4LEGACY", name: "Legacy project" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.tasks).insertMany([
    { _id: "t4-t-a", id: "t4-t-a", organizationId: orgA, projectId: "t4-p-a", key: "T4A-1", title: "A task", status: "todo" },
    { _id: "t4-t-b", id: "t4-t-b", organizationId: orgB, projectId: "t4-p-b", key: "T4B-1", title: "B task", status: "todo" },
    { _id: "t4-t-cross", id: "t4-t-cross", organizationId: orgA, projectId: "t4-p-b", key: "T4C-1", title: "Bad parent", status: "todo" },
  ]);
  await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).insertMany([
    { _id: "t4-p-a:user-5", organizationId: orgA, projectId: "t4-p-a", userId: actorId, roleId: "developer", overrides: { "project.view": "allow", "task.view": "allow" } },
    { _id: "t4-p-b:user-5", organizationId: orgB, projectId: "t4-p-b", userId: actorId, roleId: "developer", overrides: { "project.view": "allow", "task.view": "allow" } },
  ]);
}

describe("T4 opt-in tenant HTTP read surface", () => {
  it("requires sign-in and selected, active organization", async () => {
    await seedTenantRecords();
    assert.equal(await server.anonymous().status("GET", "/tenant/projects/t4-p-a"), 401);
    const client = await server.clientFor(ADMIN.email);
    assert.equal(await client.status("GET", "/tenant/projects/t4-p-a"), 403);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.deepEqual(await client.get("/tenant/projects/t4-p-a"), {
      id: "t4-p-a", key: "T4PROJA", name: "A project", status: "active",
    });
    assert.deepEqual(await client.get("/tenant/tasks/t4-t-a"), {
      id: "t4-t-a", projectId: "t4-p-a", key: "T4A-1", title: "A task", status: "todo",
    });
  });

  it("does not disclose foreign, legacy, or cross-parent records even with forged query values", async () => {
    await seedTenantRecords();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    for (const path of [
      "/tenant/projects/t4-p-b",
      "/tenant/projects/t4-p-legacy",
      "/tenant/projects/t4-p-b?organizationId=" + orgA,
      "/tenant/tasks/t4-t-b",
      "/tenant/tasks/t4-t-cross",
    ]) {
      const response = await client.raw("GET", path);
      assert.equal(response.status, 404, path);
      assert.equal(JSON.stringify(response.data).includes("B project"), false);
      assert.equal(JSON.stringify(response.data).includes("B task"), false);
    }
  });

  it("rechecks the membership after revocation on the same bearer session", async () => {
    await seedTenantRecords();
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal((await client.raw("GET", "/tenant/projects/t4-p-a")).status, 200);
    assert.equal(await setMembershipStatus(orgA, actorId, "disabled"), true);
    assert.equal(await client.status("GET", "/tenant/projects/t4-p-a"), 403);
    assert.equal(await client.status("GET", "/tenant/tasks/t4-t-a"), 403);
  });

  it("keeps two independently selected sessions isolated", async () => {
    await seedTenantRecords();
    const a = await server.clientFor(ADMIN.email);
    const b = await server.clientFor(ADMIN.email);
    await a.post("/auth/active-organization", { organizationId: orgA });
    await b.post("/auth/active-organization", { organizationId: orgB });
    assert.equal((await a.raw("GET", "/tenant/projects/t4-p-a")).status, 200);
    assert.equal((await a.raw("GET", "/tenant/projects/t4-p-b")).status, 404);
    assert.equal((await b.raw("GET", "/tenant/projects/t4-p-b")).status, 200);
    assert.equal((await b.raw("GET", "/tenant/projects/t4-p-a")).status, 404);
  });

  it("denies without an explicit project permission, regardless of legacy global role", async () => {
    await seedTenantRecords();
    await requireMongoDb().collection<AnyDoc>(COLLECTIONS.projectRoleAssignments)
      .updateOne({ projectId: "t4-p-a", userId: actorId }, { $set: { overrides: {} } });
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/active-organization", { organizationId: orgA });
    assert.equal(await client.status("GET", "/tenant/projects/t4-p-a"), 403);
  });
});
