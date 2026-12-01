import "../../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../../config/mongo";
import { startServer, type TestServer } from "../../test/harness";
import { COLLECTIONS } from "../collections";
import type { OwnershipMappingManifest } from "./tenant-mapping-review";
import {
  applyApprovedProjectChildOwnership,
  MAX_CHILD_ROWS_PER_TRANSACTION,
  PROJECT_CHILD_COLLECTIONS,
} from "./project-child-ownership-migration";
import { ownershipManifestSha256 } from "./project-ownership-migration";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

async function fixture() {
  const db = requireMongoDb();
  const projects = db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.projects);
  const all = await projects.find({}, { projection: { _id: 1 } }).toArray();
  assert.ok(all.length > 1);

  // This is a disposable test DB, not a production migration. Prepare only
  // already-approved project ownership and isolated child fixtures.
  const assignments = all.map((p) => ({
    projectId: p._id, organizationId: p._id === all[0]._id ? "t2-org-a" : "t2-org-b",
  }));
  for (const row of assignments) {
    await projects.updateOne({ _id: row.projectId }, { $set: { organizationId: row.organizationId } });
  }
  for (const name of PROJECT_CHILD_COLLECTIONS) {
    await db.collection(name).deleteMany({});
  }

  const manifest: OwnershipMappingManifest = {
    schema: "worksphere-tenant-mapping-v1",
    projectAssignments: assignments,
  };
  const approval = {
    backupRestoredAndVerified: true as const,
    expectedDatabase: db.databaseName,
    expectedManifestSha256: ownershipManifestSha256(manifest),
  };
  return { db, manifest, approval, first: all[0]._id, second: all[1]._id };
}

describe("T2 project-child transactional ownership", () => {
  it("migrates project-linked rows atomically, preserving ownership across different tenants", async () => {
    const { db, manifest, approval, first, second } = await fixture();
    await db.collection<{ _id: string; projectId: string; key: string }>(COLLECTIONS.tasks)
      .insertMany([{ _id: "child-task-a", key: "T2-CHILD-A", projectId: first }, { _id: "child-task-b", key: "T2-CHILD-B", projectId: second }]);
    await db.collection<{ _id: string; projectId: string }>(COLLECTIONS.taskComments)
      .insertOne({ _id: "child-comment-a", projectId: first });
    await db.collection<{ _id: string; projectId: string }>(COLLECTIONS.vaultItems)
      .insertOne({ _id: "child-vault-b", projectId: second });
    await db.collection<{ _id: string; projectId: string }>(COLLECTIONS.projectRoleAssignments)
      .insertOne({ _id: "child-role-a", projectId: first });

    const result = await applyApprovedProjectChildOwnership(manifest, approval);
    assert.equal(result.projectsVerified, manifest.projectAssignments.length);
    assert.equal(result.rowsAssigned, 5);
    assert.equal(result.rowsAlreadyOwned, 0);
    const taskA = await db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.tasks).findOne({ _id: "child-task-a" });
    const taskB = await db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.tasks).findOne({ _id: "child-task-b" });
    assert.equal(taskA?.organizationId, "t2-org-a");
    assert.equal(taskB?.organizationId, "t2-org-b");
    assert.equal((await db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.taskComments).findOne({ _id: "child-comment-a" }))?.organizationId, "t2-org-a");
    assert.equal((await db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.vaultItems).findOne({ _id: "child-vault-b" }))?.organizationId, "t2-org-b");

    const repeat = await applyApprovedProjectChildOwnership(manifest, approval);
    assert.equal(repeat.rowsAssigned, 0);
    assert.equal(repeat.rowsAlreadyOwned, 5);
  });

  it("rejects missing, orphaned or conflicting child ownership and rolls back earlier collection writes", async () => {
    const { db, manifest, approval, first } = await fixture();
    const tasks = db.collection<{ _id: string; projectId: string; organizationId?: string }>(COLLECTIONS.tasks);
    const comments = db.collection<{ _id: string; projectId: string; organizationId?: string }>(COLLECTIONS.taskComments);
    await tasks.insertOne({ _id: "child-good", projectId: first });
    await comments.insertOne({ _id: "child-bad", projectId: "missing-project" });
    await assert.rejects(
      () => applyApprovedProjectChildOwnership(manifest, approval),
      /orphaned or missing project reference/,
    );
    assert.equal((await tasks.findOne({ _id: "child-good" }))?.organizationId, undefined);

    await comments.deleteMany({});
    await comments.insertOne({ _id: "child-conflict", projectId: first, organizationId: "foreign-org" });
    await assert.rejects(
      () => applyApprovedProjectChildOwnership(manifest, approval),
      /conflicting child owner/,
    );
    assert.equal((await tasks.findOne({ _id: "child-good" }))?.organizationId, undefined);
  });

  it("refuses unapproved, incomplete or stale parent ownership without changes", async () => {
    const { db, manifest, approval, first } = await fixture();
    const tasks = db.collection<{ _id: string; projectId: string; organizationId?: string }>(COLLECTIONS.tasks);
    await tasks.insertOne({ _id: "child-unmodified", projectId: first });
    await assert.rejects(
      () => applyApprovedProjectChildOwnership(manifest, { ...approval, expectedDatabase: "other" }),
      /approval required/,
    );
    await assert.rejects(
      () => applyApprovedProjectChildOwnership(
        { ...manifest, projectAssignments: manifest.projectAssignments.slice(1) },
        { ...approval, expectedManifestSha256: ownershipManifestSha256({
          ...manifest, projectAssignments: manifest.projectAssignments.slice(1),
        }) },
      ),
      /incomplete or duplicated/,
    );
    await db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.projects).updateOne({ _id: first }, { $set: { organizationId: "foreign" } });
    await assert.rejects(
      () => applyApprovedProjectChildOwnership(manifest, approval),
      /parent ownership is not verified/,
    );
    assert.equal((await tasks.findOne({ _id: "child-unmodified" }))?.organizationId, undefined);
  });

  it("rejects oversized migrations before committing any rows", async () => {
    const { db, manifest, approval, first } = await fixture();
    const collection = db.collection<{ _id: string; projectId: string }>(COLLECTIONS.tasks);
    await collection.insertMany(Array.from({ length: MAX_CHILD_ROWS_PER_TRANSACTION + 1 }, (_, i) =>
      ({ _id: `bounded-${i}`, key: `T2-BOUNDED-${i}`, projectId: first })));
    await assert.rejects(
      () => applyApprovedProjectChildOwnership(manifest, approval),
      /transaction row limit exceeded/,
    );
    assert.equal(await collection.countDocuments({ organizationId: { $exists: true } }), 0);
  });
});
