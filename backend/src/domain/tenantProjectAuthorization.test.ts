import "../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import { scopeFromVerifiedMembership } from "./tenantScope";
import { authorizeTenantProject, authorizeTenantTask } from "./tenantProjectAuthorization";
import { startServer, type TestServer } from "../test/harness";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

const orgA = "t3-project-a";
const orgB = "t3-project-b";
const actorId = "user-5";
const scopeA = () => scopeFromVerifiedMembership(actorId, orgA, {
  userId: actorId, organizationId: orgA, status: "active",
});

async function insert(collection: string, records: Record<string, unknown>[]) {
  await requireMongoDb().collection(collection).insertMany(records);
}

async function seed() {
  await insert(COLLECTIONS.projects, [
    { _id: "p-a", id: "p-a", organizationId: orgA, key: "T3A" },
    { _id: "p-b", id: "p-b", organizationId: orgB, key: "T3B" },
    { _id: "p-legacy", id: "p-legacy", key: "LEGACY" },
  ]);
  await insert(COLLECTIONS.tasks, [
    { _id: "t-a", id: "t-a", projectId: "p-a", organizationId: orgA, key: "T3A-1" },
    { _id: "t-b", id: "t-b", projectId: "p-b", organizationId: orgB, key: "T3B-1" },
    { _id: "t-legacy", id: "t-legacy", projectId: "p-a", key: "T3A-2" },
    { _id: "t-cross", id: "t-cross", projectId: "p-b", organizationId: orgA, key: "T3B-2" },
  ]);
  await insert(COLLECTIONS.projectRoleAssignments, [
    {
      _id: "p-a:user-5", projectId: "p-a", userId: actorId,
      organizationId: orgA, roleId: "developer",
      overrides: { "project.view": "allow", "task.view": "allow" },
    },
    {
      _id: "p-b:user-5", projectId: "p-b", userId: actorId,
      organizationId: orgB, roleId: "developer",
      overrides: { "project.view": "allow", "task.view": "allow" },
    },
  ]);
}

async function expectStatus(fn: () => Promise<unknown>, status: number) {
  await assert.rejects(fn, (error: unknown) =>
    typeof error === "object" && error !== null &&
    "status" in error && error.status === status);
}

describe("T3 opt-in tenant project/task authorization", () => {
  it("only returns matching tenant-owned projects and assignments", async () => {
    await seed();
    const result = await authorizeTenantProject(scopeA(), "p-a", "project.view");
    assert.equal(result.project.id, "p-a");
    assert.equal((result.assignment as unknown as { organizationId: string }).organizationId, orgA);
    await expectStatus(() => authorizeTenantProject(scopeA(), "p-b", "project.view"), 404);
    await expectStatus(() => authorizeTenantProject(scopeA(), "p-legacy", "project.view"), 404);
  });

  it("does not reveal foreign, unowned or mismatched-parent tasks", async () => {
    await seed();
    const result = await authorizeTenantTask(scopeA(), "t-a", "task.view");
    assert.equal(result.task.id, "t-a");
    for (const id of ["t-b", "t-legacy", "t-cross"]) {
      await expectStatus(() => authorizeTenantTask(scopeA(), id, "task.view"), 404);
    }
  });

  it("fails closed on unowned assignments, absent overrides and org actions", async () => {
    await seed();
    await expectStatus(() => authorizeTenantProject(scopeA(), "p-a", "security.manage"), 403);
    await expectStatus(() => authorizeTenantProject(scopeA(), "p-a", "task.delete"), 403);
    await requireMongoDb().collection(COLLECTIONS.projectRoleAssignments)
      .updateOne({ projectId: "p-a", userId: actorId }, { $unset: { organizationId: "" } });
    await expectStatus(() => authorizeTenantProject(scopeA(), "p-a", "project.view"), 403);
  });

  it("cannot use a forged or unverified tenant scope", async () => {
    await seed();
    await assert.rejects(
      () => authorizeTenantProject(
        { organizationId: orgB, actorId } as ReturnType<typeof scopeA>,
        "p-b", "project.view",
      ),
      /Validated tenant scope is required/,
    );
  });

  it("does not modify tenant records on denied access", async () => {
    await seed();
    const beforeCount = await requireMongoDb().collection(COLLECTIONS.tasks).countDocuments();
    await expectStatus(() => authorizeTenantTask(scopeA(), "t-b", "task.view"), 404);
    assert.equal(await requireMongoDb().collection(COLLECTIONS.tasks).countDocuments(), beforeCount);
  });
});
