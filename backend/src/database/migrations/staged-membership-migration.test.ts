import "../../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../../config/mongo";
import { startServer, type TestServer } from "../../test/harness";
import { COLLECTIONS } from "../collections";
import {
  parseMembershipManifest,
  stagedMembershipSha256,
  stageApprovedMemberships,
  type MembershipManifest,
} from "./staged-membership-migration";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

async function setup() {
  const db = requireMongoDb();
  const user = await db.collection<{ _id: string }>(COLLECTIONS.users)
    .findOne({}, { projection: { _id: 1 } });
  assert.ok(user);
  const organizations = db.collection<{ _id: string; slug: string }>(COLLECTIONS.organizations);
  await organizations.insertMany([
    { _id: "stage-org-a", slug: "stage-org-a" },
    { _id: "stage-org-b", slug: "stage-org-b" },
  ]);
  const manifest: MembershipManifest = {
    schema: "worksphere-staged-memberships-v1",
    memberships: [
      { organizationId: "stage-org-a", userId: user._id, role: "member" },
      { organizationId: "stage-org-b", userId: user._id, role: "viewer" },
    ],
  };
  return {
    db,
    manifest,
    approval: {
      backupRestoredAndVerified: true as const,
      expectedDatabase: db.databaseName,
      expectedManifestSha256: stagedMembershipSha256(manifest),
    },
  };
}

describe("T2 staged non-privileged organization memberships", () => {
  it("strictly validates manifest fields, identifiers, roles and duplicates", () => {
    const valid = {
      schema: "worksphere-staged-memberships-v1",
      memberships: [{ organizationId: "org-1", userId: "u-1", role: "member" }],
    };
    assert.deepEqual(parseMembershipManifest(valid), valid);
    for (const invalid of [
      null, {}, { ...valid, surprise: true },
      { ...valid, memberships: [] },
      { ...valid, memberships: [...valid.memberships, ...valid.memberships] },
      { ...valid, memberships: [{ ...valid.memberships[0], role: "admin" }] },
      { ...valid, memberships: [{ ...valid.memberships[0], role: "project_manager" }] },
      { ...valid, memberships: [{ ...valid.memberships[0], organizationId: "bad:id" }] },
      { ...valid, memberships: [{ ...valid.memberships[0], userId: " " }] },
      { ...valid, memberships: [{ ...valid.memberships[0], hiddenField: "x" }] },
    ]) {
      assert.throws(() => parseMembershipManifest(invalid), /Invalid staged|Duplicate staged/);
    }
  });

  it("creates disabled memberships for two tenants and repeats without granting access", async () => {
    const { db, manifest, approval } = await setup();
    const userBefore = await db.collection<{ _id: string }>(COLLECTIONS.users).findOne({ _id: manifest.memberships[0].userId });
    const result = await stageApprovedMemberships(manifest, approval);
    assert.deepEqual(result, {
      mode: "disabled-memberships-only", staged: 2, alreadyStaged: 0, checked: 2,
    });
    const records = await db.collection(COLLECTIONS.organizationMemberships)
      .find({ userId: manifest.memberships[0].userId }).toArray();
    assert.equal(records.length, 2);
    assert.ok(records.every(r => r.status === "disabled"));
    assert.deepEqual(new Set(records.map(r => r.role)), new Set(["member", "viewer"]));
    const again = await stageApprovedMemberships(manifest, approval);
    assert.equal(again.staged, 0);
    assert.equal(again.alreadyStaged, 2);
    assert.deepEqual(await db.collection<{ _id: string }>(COLLECTIONS.users).findOne({ _id: manifest.memberships[0].userId }), userBefore);
  });

  it("refuses a missing user or tenant and rolls back earlier inserts", async () => {
    const { db, manifest, approval } = await setup();
    const broken: MembershipManifest = {
      ...manifest,
      memberships: [
        manifest.memberships[0],
        { organizationId: "stage-org-b", userId: "nonexistent-user", role: "viewer" },
      ],
    };
    await assert.rejects(
      () => stageApprovedMemberships(broken, {
        ...approval, expectedManifestSha256: stagedMembershipSha256(broken),
      }),
      /user or organization is missing/,
    );
    assert.equal(await db.collection(COLLECTIONS.organizationMemberships).countDocuments(), 0);
  });

  it("rejects an active or differently privileged existing membership, without modifying it", async () => {
    const { db, manifest, approval } = await setup();
    const first = manifest.memberships[0];
    const collection = db.collection<{ _id: string; organizationId: string; userId: string; role: string; status: string }>(
      COLLECTIONS.organizationMemberships,
    );
    await collection.insertOne({
      _id: `${first.organizationId}:${first.userId}`,
      ...first,
      role: "admin",
      status: "active",
    });
    await assert.rejects(() => stageApprovedMemberships(manifest, approval), /existing membership conflicts/);
    assert.equal((await collection.findOne({ organizationId: first.organizationId, userId: first.userId }))?.role, "admin");
    assert.equal(await collection.countDocuments(), 1);
  });

  it("rejects wrong database, bad hash and fake backup assertion", async () => {
    const { db, manifest, approval } = await setup();
    await assert.rejects(
      () => stageApprovedMemberships(manifest, { ...approval, expectedDatabase: "wrong-database" }),
      /approval required/,
    );
    await assert.rejects(
      () => stageApprovedMemberships(manifest, { ...approval, expectedManifestSha256: "0".repeat(64) }),
      /approval required/,
    );
    await assert.rejects(
      () => stageApprovedMemberships(manifest, { ...approval, backupRestoredAndVerified: false as never }),
      /approval required/,
    );
    assert.equal(await db.collection(COLLECTIONS.organizationMemberships).countDocuments(), 0);
    assert.equal(
      stagedMembershipSha256(manifest),
      stagedMembershipSha256({
        ...manifest,
        memberships: [...manifest.memberships].reverse(),
      }),
    );
  });
});
