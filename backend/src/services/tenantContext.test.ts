import "../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import { insertMembership, setMembershipStatus } from "../database/repositories/memberships";
import { withTenantFilter } from "../domain/tenantScope";
import { startServer, type TestServer } from "../test/harness";
import { resolveSessionTenantScope } from "./tenantContext";

let server: TestServer;
before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

const owner = "user-5";
const other = "user-1";
const orgA = "t3-org-a";
const orgB = "t3-org-b";

async function seedMemberships(): Promise<void> {
  const organizations = requireMongoDb()
    .collection<{ _id: string; slug: string }>(COLLECTIONS.organizations);
  await organizations.insertMany([
    { _id: orgA, slug: orgA },
    { _id: orgB, slug: orgB },
  ]);
  await insertMembership({
    userId: owner,
    organizationId: orgA,
    status: "active",
    role: "member",
    createdAt: new Date().toISOString(),
  });
  await insertMembership({
    userId: owner,
    organizationId: orgB,
    status: "disabled",
    role: "viewer",
    createdAt: new Date().toISOString(),
  });
}

describe("T3 session-bound tenant context (opt-in, no route conversion)", () => {
  it("resolves only the session tenant with a currently active membership", async () => {
    await seedMemberships();
    const scope = await resolveSessionTenantScope(
      { userId: owner, organizationId: orgA }, owner,
    );
    assert.equal(scope.organizationId, orgA);
    assert.equal(scope.actorId, owner);
    assert.equal(Object.isFrozen(scope), true);
    assert.deepEqual(withTenantFilter(scope, { _id: "project-a" }), {
      $and: [{ organizationId: orgA }, { _id: "project-a" }],
    });
  });

  it("rejects legacy sessions, mismatched actors and client-selected tenants", async () => {
    await seedMemberships();
    for (const session of [
      { userId: owner },
      { userId: owner, organizationId: "" },
      { userId: owner, organizationId: orgB },
      { userId: owner, organizationId: "unknown-org" },
      { userId: owner, organizationId: " " + orgA },
    ]) {
      await assert.rejects(
        () => resolveSessionTenantScope(session, owner),
        (error: unknown) => (error as { status: number }).status === 403,
      );
    }
    await assert.rejects(
      () => resolveSessionTenantScope({ userId: owner, organizationId: orgA }, other),
      (error: unknown) => (error as { status: number }).status === 401,
    );
  });

  it("stops granting tenant scope immediately after membership revocation", async () => {
    await seedMemberships();
    const session = { userId: owner, organizationId: orgA };
    assert.equal((await resolveSessionTenantScope(session, owner)).organizationId, orgA);
    assert.equal(await setMembershipStatus(orgA, owner, "disabled"), true);
    await assert.rejects(
      () => resolveSessionTenantScope(session, owner),
      (error: unknown) => (error as { status: number }).status === 403,
    );
  });

  it("does not substitute a different membership for the selected organization", async () => {
    await seedMemberships();
    assert.equal(
      (await resolveSessionTenantScope({ userId: owner, organizationId: orgA }, owner))
        .organizationId, orgA,
    );
    await assert.rejects(
      () => resolveSessionTenantScope({ userId: other, organizationId: orgA }, other),
      (error: unknown) => (error as { status: number }).status === 403,
    );
  });
});
