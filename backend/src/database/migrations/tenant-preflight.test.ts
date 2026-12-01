import "../../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../../config/mongo";
import { startServer, type TestServer } from "../../test/harness";
import { COLLECTIONS } from "../collections";
import { auditTenantOwnership } from "./tenant-preflight";
import { migrationPreflightSummary } from "./tenant-preflight-types";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

describe("read-only tenant migration preflight", () => {
  it("reports legacy unowned records without changing or assigning ownership", async () => {
    const db = requireMongoDb();
    const projects = db.collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.projects);
    const before = await projects.findOne({ _id: "proj-1" });
    assert.ok(before);
    assert.equal(before.organizationId, undefined);

    const report = await auditTenantOwnership();
    const projectCounts = report.collections.find((entry) => entry.collection === COLLECTIONS.projects);
    assert.ok(projectCounts);
    assert.ok(projectCounts.missingOwner > 0);
    assert.equal(report.mode, "read-only");
    assert.equal(report.safeToMigrateAutomatically, false);
    assert.deepEqual(await projects.findOne({ _id: "proj-1" }), before);
  });

  it("counts unknown organizations, orphan memberships and inconsistent project references", async () => {
    const db = requireMongoDb();
    const orgs = db.collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.organizations);
    const projects = db.collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.projects);
    const tasks = db.collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.tasks);
    const memberships = db.collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.organizationMemberships);

    await orgs.insertOne({ _id: "t2-a", id: "t2-a" });
    await projects.insertOne({
      _id: "preflight-project", id: "preflight-project",
      key: "PREAUDIT", organizationId: "t2-a",
    });
    await tasks.insertOne({
      _id: "preflight-task", id: "preflight-task",
      projectId: "preflight-project", organizationId: "t2-b",
    });
    await memberships.insertOne({
      _id: "t2-a:missing-user", organizationId: "t2-a",
      userId: "missing-user", status: "active",
    });

    const report = await auditTenantOwnership();
    const taskCounts = report.collections.find((entry) => entry.collection === COLLECTIONS.tasks);
    assert.ok(taskCounts);
    assert.ok(taskCounts.unknownOrganization >= 1);
    assert.ok(report.orphanMemberships >= 1);
    assert.ok(report.crossTenantProjectReferences.tasks >= 1);

    // The preflight must never rewrite or remove the suspicious records.
    assert.equal((await tasks.findOne({ _id: "preflight-task" }))?.organizationId, "t2-b");
    assert.ok(await memberships.findOne({ _id: "t2-a:missing-user" }));
  });

  it("returns only aggregate counts and no customer identifiers or secret data", async () => {
    const json = migrationPreflightSummary(await auditTenantOwnership());
    assert.ok(json.includes('"safeToMigrateAutomatically": false'));
    assert.ok(json.includes('"missingOwner"'));
    assert.ok(!json.includes("riley.chen@worksphere.io"));
    assert.ok(!json.includes("user-5"));
    assert.ok(!json.includes("proj-1"));
    assert.ok(!json.includes("passwordHash"));
  });
});
