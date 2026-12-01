import "../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import { insertMembership, setMembershipStatus } from "../database/repositories/memberships";
import { startServer, type TestServer } from "../test/harness";
import { resolveSessionTenantScope } from "./tenantContext";
import { listSelectableOrganizations, selectActiveOrganization } from "./organizationSelection";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

const userId = "user-5";
const orgA = "selector-org-a";
const orgB = "selector-org-b";

async function fixtures() {
  const db = requireMongoDb();
  const orgs = db.collection<{ _id: string; slug: string }>(COLLECTIONS.organizations);
  await orgs.insertMany([{ _id: orgA, slug: orgA }, { _id: orgB, slug: orgB }]);
  const createdAt = new Date().toISOString();
  await insertMembership({ organizationId: orgA, userId, status: "active", role: "member", createdAt });
  await insertMembership({ organizationId: orgB, userId, status: "disabled", role: "viewer", createdAt });

  const sessions = db.collection<{
    _id: string; id: string; userId: string; organizationId?: string; expiresAt: Date;
  }>(COLLECTIONS.authSessions);
  const id = "t3-selected-session";
  await sessions.insertOne({
    _id: id, id, userId, expiresAt: new Date(Date.now() + 3_600_000),
  });
  return { sessions, id };
}

describe("T3 authenticated organization selection", () => {
  it("lists only active actor memberships and selects the exact session", async () => {
    const { sessions, id } = await fixtures();
    assert.deepEqual(await listSelectableOrganizations(userId), [
      { organizationId: orgA, role: "member" },
    ]);
    const result = await selectActiveOrganization({ id, userId }, userId, orgA);
    assert.deepEqual(result, { organizationId: orgA });
    assert.equal((await sessions.findOne({ _id: id }))?.organizationId, orgA);
    assert.equal(
      (await resolveSessionTenantScope({ userId, organizationId: orgA }, userId)).organizationId,
      orgA,
    );
    assert.deepEqual(await listSelectableOrganizations("user-1"), []);
  });

  it("rejects disabled, foreign, nonexistent memberships without changing session", async () => {
    const { sessions, id } = await fixtures();
    for (const orgId of [orgB, "does-not-exist", "  " + orgA]) {
      await assert.rejects(
        () => selectActiveOrganization({ id, userId }, userId, orgId),
        (error: unknown) => (error as { status: number }).status === 403,
      );
    }
    assert.equal((await sessions.findOne({ _id: id }))?.organizationId, undefined);
  });

  it("rejects mismatched actor, revoked membership and expired sessions", async () => {
    const { sessions, id } = await fixtures();
    await assert.rejects(
      () => selectActiveOrganization({ id, userId }, "user-1", orgA),
      (error: unknown) => (error as { status: number }).status === 401,
    );
    await setMembershipStatus(orgA, userId, "disabled");
    await assert.rejects(
      () => selectActiveOrganization({ id, userId }, userId, orgA),
      (error: unknown) => (error as { status: number }).status === 403,
    );
    await setMembershipStatus(orgA, userId, "active");
    await sessions.updateOne({ _id: id }, { $set: { expiresAt: new Date(Date.now() - 60_000) } });
    await assert.rejects(
      () => selectActiveOrganization({ id, userId }, userId, orgA),
      (error: unknown) => (error as { status: number }).status === 401,
    );
  });

  it("rejects stale concurrent selection rather than overwriting it", async () => {
    const { sessions, id } = await fixtures();
    await selectActiveOrganization({ id, userId }, userId, orgA);
    await assert.rejects(
      () => selectActiveOrganization({ id, userId }, userId, orgA),
      (error: unknown) => (error as { status: number }).status === 401,
    );
    assert.equal((await sessions.findOne({ _id: id }))?.organizationId, orgA);
  });
});
