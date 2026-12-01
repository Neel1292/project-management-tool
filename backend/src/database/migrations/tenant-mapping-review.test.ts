import "../../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../../config/mongo";
import { startServer, type TestServer } from "../../test/harness";
import { COLLECTIONS } from "../collections";
import { parseOwnershipManifest, reviewOwnershipMapping } from "./tenant-mapping-review";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

describe("explicit legacy ownership mapping review", () => {
  it("rejects malformed, ambiguous or expanded manifest shapes", () => {
    const valid = { schema: "worksphere-tenant-mapping-v1", projectAssignments: [] };
    assert.deepEqual(parseOwnershipManifest(valid), valid);
    for (const value of [
      null,
      {},
      { ...valid, schema: "unknown" },
      { ...valid, projectAssignments: [{ projectId: "id", organizationId: "org", admin: true }] },
      { ...valid, projectAssignments: [{ projectId: "", organizationId: "org" }] },
      { ...valid, projectAssignments: [{ projectId: "id", organizationId: "  " }] },
      { ...valid, extra: true },
    ]) {
      assert.throws(() => parseOwnershipManifest(value), /Invalid tenant/);
    }
  });

  it("reports incomplete mappings, unknown organizations and duplicate mappings without writes", async () => {
    const db = requireMongoDb();
    const projects = db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.projects);
    const first = await projects.findOne({}, { projection: { _id: 1 } });
    assert.ok(first);
    const before = await projects.findOne({ _id: first._id });
    const report = await reviewOwnershipMapping({
      schema: "worksphere-tenant-mapping-v1",
      projectAssignments: [
        { projectId: first._id, organizationId: "unknown-org" },
        { projectId: first._id, organizationId: "unknown-org" },
        { projectId: "unknown-project", organizationId: "unknown-org" },
      ],
    });
    assert.equal(report.mode, "read-only");
    assert.equal(report.duplicateMappings, 1);
    assert.equal(report.unknownProjects, 1);
    assert.ok(report.unknownOrganizations >= 1);
    assert.ok(report.mappedProjects >= 1);
    assert.ok(report.missingMappings > 0);
    assert.equal(report.readyForWriteMigration, false);
    assert.deepEqual(await projects.findOne({ _id: first._id }), before);
    const text = JSON.stringify(report);
    assert.ok(!text.includes(first._id));
    assert.ok(!text.includes("unknown-org"));
  });

  it("detects conflict with existing ownership without rewriting it", async () => {
    const db = requireMongoDb();
    const organizations = db.collection<{ _id: string; slug: string }>(COLLECTIONS.organizations);
    const projects = db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.projects);
    const first = await projects.findOne({}, { projection: { _id: 1 } });
    assert.ok(first);
    await organizations.insertOne({ _id: "mapping-org-a", slug: "mapping-org-a" });
    await organizations.insertOne({ _id: "mapping-org-b", slug: "mapping-org-b" });
    await projects.updateOne({ _id: first._id }, { $set: { organizationId: "mapping-org-a" } });

    const result = await reviewOwnershipMapping({
      schema: "worksphere-tenant-mapping-v1",
      projectAssignments: [{ projectId: first._id, organizationId: "mapping-org-b" }],
    });
    assert.equal(result.existingOwnerConflicts, 1);
    assert.equal((await projects.findOne({ _id: first._id }))?.organizationId, "mapping-org-a");
    assert.equal(result.readyForWriteMigration, false);
  });
});
