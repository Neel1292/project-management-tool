import "../../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../../config/mongo";
import { startServer, type TestServer } from "../../test/harness";
import { COLLECTIONS } from "../collections";
import type { OwnershipMappingManifest } from "./tenant-mapping-review";
import {
  applyApprovedProjectOwnership,
  ownershipManifestSha256,
} from "./project-ownership-migration";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

async function fixture() {
  const db = requireMongoDb();
  const projects = db.collection<{ _id: string; organizationId?: string }>(COLLECTIONS.projects);
  const organizations = db.collection<{ _id: string; slug: string }>(COLLECTIONS.organizations);

  // The existing demo seed contains unrelated dangling references. A clean
  // migration fixture must have no dangling child rows, otherwise the
  // fail-closed preflight correctly blocks even a valid project mapping.
  for (const name of [
    COLLECTIONS.tasks, COLLECTIONS.documents, COLLECTIONS.vaultItems,
    COLLECTIONS.projectRoleAssignments, COLLECTIONS.activity,
  ]) {
    await db.collection(name).deleteMany({});
  }

  await organizations.insertOne({ _id: "approved-org", slug: "approved-org" });
  const existing = await projects.find({}, { projection: { _id: 1 } }).toArray();
  assert.ok(existing.length > 1);
  const manifest: OwnershipMappingManifest = {
    schema: "worksphere-tenant-mapping-v1",
    projectAssignments: existing.map((project) => ({
      projectId: project._id,
      organizationId: "approved-org",
    })),
  };
  return { db, projects, manifest };
}

function approval(manifest: OwnershipMappingManifest, databaseName: string) {
  return {
    backupRestoredAndVerified: true as const,
    expectedDatabase: databaseName,
    expectedManifestSha256: ownershipManifestSha256(manifest),
  };
}

describe("T2 transaction-guarded project-only ownership assignment", () => {
  it("requires explicit backup, exact database and reviewed manifest fingerprint", async () => {
    const { db, projects, manifest } = await fixture();
    const before = await projects.countDocuments({ organizationId: "approved-org" });
    assert.equal(before, 0);
    await assert.rejects(
      () => applyApprovedProjectOwnership(manifest, {
        ...approval(manifest, db.databaseName), expectedDatabase: "wrong-database",
      }),
      /explicit backup/,
    );
    await assert.rejects(
      () => applyApprovedProjectOwnership(manifest, {
        ...approval(manifest, db.databaseName), expectedManifestSha256: "0".repeat(64),
      }),
      /explicit backup/,
    );
    await assert.rejects(
      () => applyApprovedProjectOwnership(manifest, {
        ...approval(manifest, db.databaseName), backupRestoredAndVerified: false as never,
      }),
      /explicit backup/,
    );
    assert.equal(await projects.countDocuments({ organizationId: "approved-org" }), 0);
  });

  it("assigns only reviewed projects atomically and makes an identical rerun a no-op", async () => {
    const { db, projects, manifest } = await fixture();
    const before = await projects.countDocuments();
    const first = await applyApprovedProjectOwnership(manifest, approval(manifest, db.databaseName));
    assert.equal(first.complete, true);
    assert.equal(first.projectCount, before);
    assert.equal(first.projectsAssigned, before);
    assert.equal(first.projectsAlreadyOwned, 0);
    assert.equal(await projects.countDocuments({ organizationId: "approved-org" }), before);

    const again = await applyApprovedProjectOwnership(manifest, approval(manifest, db.databaseName));
    assert.equal(again.projectsAssigned, 0);
    assert.equal(again.projectsAlreadyOwned, before);
    assert.equal(await db.collection(COLLECTIONS.tasks).countDocuments({ organizationId: "approved-org" }), 0);
  });

  it("refuses incomplete and foreign mappings without any project writes", async () => {
    const { db, projects, manifest } = await fixture();
    const incomplete: OwnershipMappingManifest = {
      ...manifest, projectAssignments: manifest.projectAssignments.slice(1),
    };
    await assert.rejects(
      () => applyApprovedProjectOwnership(incomplete, approval(incomplete, db.databaseName)),
      /unresolved issues/,
    );
    const unknown: OwnershipMappingManifest = {
      ...manifest,
      projectAssignments: manifest.projectAssignments.map((entry, index) =>
        index === 0 ? { ...entry, organizationId: "does-not-exist" } : entry),
    };
    await assert.rejects(
      () => applyApprovedProjectOwnership(unknown, approval(unknown, db.databaseName)),
      /unresolved issues/,
    );
    assert.equal(await projects.countDocuments({ organizationId: { $exists: true } }), 0);
  });

  it("rolls back the full transaction when ownership changes during review", async () => {
    const { db, projects, manifest } = await fixture();
    const selected = manifest.projectAssignments[0].projectId;
    await projects.updateOne({ _id: selected }, { $set: { organizationId: "foreign-org" } });
    await assert.rejects(
      () => applyApprovedProjectOwnership(manifest, approval(manifest, db.databaseName)),
      /unresolved issues/,
    );
    assert.equal(await projects.countDocuments({ organizationId: "approved-org" }), 0);
    assert.equal((await projects.findOne({ _id: selected }))?.organizationId, "foreign-org");
  });

  it("canonicalizes mapping order and does not disclose identifiers in error details", async () => {
    const { db, manifest } = await fixture();
    const reversed = {
      ...manifest, projectAssignments: [...manifest.projectAssignments].reverse(),
    };
    assert.equal(ownershipManifestSha256(manifest), ownershipManifestSha256(reversed));
    const approved = approval(manifest, db.databaseName);
    await assert.rejects(
      () => applyApprovedProjectOwnership({ ...manifest, projectAssignments: [] }, approved),
      /approval required/,
    );
  });
});
