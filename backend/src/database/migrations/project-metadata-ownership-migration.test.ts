import "../../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../../config/mongo";
import { startServer, type TestServer } from "../../test/harness";
import { COLLECTIONS } from "../collections";
import type { OwnershipMappingManifest } from "./tenant-mapping-review";
import { ownershipManifestSha256 } from "./project-ownership-migration";
import {
  applyApprovedProjectMetadataOwnership,
  MAX_METADATA_ROWS_PER_TRANSACTION,
} from "./project-metadata-ownership-migration";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

async function fixture() {
  const db = requireMongoDb();
  const projects = db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.projects);
  const rows = await projects.find({}, { projection: { _id: 1 } }).toArray();
  assert.ok(rows.length >= 2);
  const organizations = db.collection<{ _id: string; slug: string }>(COLLECTIONS.organizations);
  await organizations.insertMany([
    { _id: "metadata-org-a", slug: "metadata-org-a" },
    { _id: "metadata-org-b", slug: "metadata-org-b" },
  ]);
  const assignments = rows.map((row, i) => ({
    projectId: row._id,
    organizationId: i === 0 ? "metadata-org-a" : "metadata-org-b",
  }));
  for (const entry of assignments) {
    await projects.updateOne({ _id: entry.projectId }, {
      $set: { organizationId: entry.organizationId },
    });
  }
  await db.collection(COLLECTIONS.documents).deleteMany({});
  await db.collection(COLLECTIONS.activity).deleteMany({});

  const manifest: OwnershipMappingManifest = {
    schema: "worksphere-tenant-mapping-v1",
    projectAssignments: assignments,
  };
  const approval = {
    backupRestoredAndVerified: true as const,
    expectedDatabase: db.databaseName,
    expectedManifestSha256: ownershipManifestSha256(manifest),
  };
  return { db, manifest, approval, first: rows[0]._id, second: rows[1]._id };
}

describe("T2 project document and activity metadata ownership", () => {
  it("assigns only project-linked rows while keeping explicit organization documents unchanged", async () => {
    const { db, manifest, approval, first, second } = await fixture();
    const documents = db.collection<{ _id: string; projectId: string | null; organizationId?: string }>(COLLECTIONS.documents);
    const activity = db.collection<{ _id: string; projectId: string; organizationId?: string }>(COLLECTIONS.activity);
    await documents.insertMany([
      { _id: "metadata-doc-a", projectId: first },
      { _id: "metadata-doc-b", projectId: second },
      { _id: "metadata-org-doc", projectId: null, organizationId: "metadata-org-a" },
    ]);
    await activity.insertOne({ _id: "metadata-activity-b", projectId: second });

    const result = await applyApprovedProjectMetadataOwnership(manifest, approval);
    assert.equal(result.projectLinkedAssigned, 3);
    assert.equal(result.organizationDocumentsVerified, 1);
    assert.equal((await documents.findOne({ _id: "metadata-doc-a" }))?.organizationId, "metadata-org-a");
    assert.equal((await documents.findOne({ _id: "metadata-doc-b" }))?.organizationId, "metadata-org-b");
    assert.equal((await activity.findOne({ _id: "metadata-activity-b" }))?.organizationId, "metadata-org-b");
    assert.equal((await documents.findOne({ _id: "metadata-org-doc" }))?.organizationId, "metadata-org-a");

    const repeated = await applyApprovedProjectMetadataOwnership(manifest, approval);
    assert.equal(repeated.projectLinkedAssigned, 0);
    assert.equal(repeated.projectLinkedAlreadyOwned, 3);
    assert.equal(repeated.organizationDocumentsVerified, 1);
  });

  it("rejects unowned organization-level documents without writing valid project rows", async () => {
    const { db, manifest, approval, first } = await fixture();
    const documents = db.collection<{ _id: string; projectId: string | null; organizationId?: string }>(COLLECTIONS.documents);
    await documents.insertMany([
      { _id: "metadata-good", projectId: first },
      { _id: "metadata-unowned", projectId: null },
    ]);
    await assert.rejects(
      () => applyApprovedProjectMetadataOwnership(manifest, approval),
      /unowned organization document/,
    );
    assert.equal((await documents.findOne({ _id: "metadata-good" }))?.organizationId, undefined);
  });

  it("rolls back document writes when activity has a foreign project or conflicting owner", async () => {
    const { db, manifest, approval, first } = await fixture();
    const documents = db.collection<{ _id: string; projectId: string; organizationId?: string }>(COLLECTIONS.documents);
    const activity = db.collection<{ _id: string; projectId: string; organizationId?: string }>(COLLECTIONS.activity);
    await documents.insertOne({ _id: "metadata-valid", projectId: first });
    await activity.insertOne({ _id: "metadata-orphan", projectId: "unknown-project" });
    await assert.rejects(
      () => applyApprovedProjectMetadataOwnership(manifest, approval),
      /unresolved project reference/,
    );
    assert.equal((await documents.findOne({ _id: "metadata-valid" }))?.organizationId, undefined);

    await activity.deleteMany({});
    await activity.insertOne({
      _id: "metadata-foreign", projectId: first, organizationId: "metadata-org-b",
    });
    await assert.rejects(
      () => applyApprovedProjectMetadataOwnership(manifest, approval),
      /conflicting owner/,
    );
    assert.equal((await documents.findOne({ _id: "metadata-valid" }))?.organizationId, undefined);
  });

  it("rejects unverified parents and approval mismatches", async () => {
    const { db, manifest, approval, first } = await fixture();
    await db.collection<{ _id: string; projectId: string }>(COLLECTIONS.activity)
      .insertOne({ _id: "metadata-unchanged", projectId: first });
    await assert.rejects(
      () => applyApprovedProjectMetadataOwnership(manifest, {
        ...approval, expectedDatabase: "wrong-db",
      }),
      /approval required/,
    );
    await db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.projects)
      .updateOne({ _id: first }, { $set: { organizationId: "foreign" } });
    await assert.rejects(
      () => applyApprovedProjectMetadataOwnership(manifest, approval),
      /unverified parent ownership/,
    );
    assert.equal((await db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.activity)
      .findOne({ _id: "metadata-unchanged" }))?.organizationId, undefined);
  });

  it("rejects an excessive row count before commit", async () => {
    const { db, manifest, approval, first } = await fixture();
    const activity = db.collection<{ _id: string; projectId: string }>(COLLECTIONS.activity);
    await activity.insertMany(Array.from({ length: MAX_METADATA_ROWS_PER_TRANSACTION + 1 }, (_, i) => ({
      _id: `metadata-bounded-${i}`, projectId: first,
    })));
    await assert.rejects(
      () => applyApprovedProjectMetadataOwnership(manifest, approval),
      /transaction row limit exceeded/,
    );
    assert.equal(await activity.countDocuments({ organizationId: { $exists: true } }), 0);
  });
});
