import "../../test/isolate";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { requireMongoDb } from "../../config/mongo";
import { scopeFromVerifiedMembership } from "../../domain/tenantScope";
import { startServer, type TestServer } from "../../test/harness";
import { COLLECTIONS } from "../collections";
import { findActiveMembership, insertMembership, setMembershipStatus } from "./memberships";
import {
  countForTenant, deleteForTenant, findForTenant, findOneForTenant,
  insertForTenant, updateForTenant,
} from "./tenantRepo";

let server: TestServer;
const a = { organizationId: "t2-org-a", userId: "t2-user-a", status: "active" as const };
const b = { organizationId: "t2-org-b", userId: "t2-user-b", status: "active" as const };
const scopeA = scopeFromVerifiedMembership(a.userId, a.organizationId, a);
const scopeB = scopeFromVerifiedMembership(b.userId, b.organizationId, b);

before(async () => { server = await startServer(); });
after(async () => { await server.close(); });
beforeEach(async () => { await server.reset(); });

describe("T2 membership and scoped repository integration", () => {
  it("enforces one membership per organization/user pair at MongoDB index", async () => {
    const row = { ...a, role: "member" as const, createdAt: new Date().toISOString() };
    await insertMembership(row);
    assert.equal((await findActiveMembership(a.organizationId, a.userId))?.role, "member");
    await assert.rejects(() => insertMembership({ ...row, role: "admin" }), /duplicate key/i);

    // One identity can belong to another organization: tenant is part of the key.
    await insertMembership({ ...row, organizationId: b.organizationId });
    assert.ok(await findActiveMembership(b.organizationId, a.userId));
    assert.equal(await findActiveMembership(b.organizationId, b.userId), null);

    assert.equal(await setMembershipStatus(a.organizationId, a.userId, "disabled"), true);
    assert.equal(await findActiveMembership(a.organizationId, a.userId), null);
    assert.ok(await findActiveMembership(b.organizationId, a.userId));
  });

  it("keeps reads, counts, updates and deletes within the verified organization", async () => {
    await insertForTenant(scopeA, COLLECTIONS.projects, { id: "t2-proj-a", key: "T2A", name: "A" });
    await insertForTenant(scopeB, COLLECTIONS.projects, { id: "t2-proj-b", key: "T2B", name: "B" });

    assert.deepEqual((await findForTenant<{ id: string }>(scopeA, COLLECTIONS.projects)).map(x => x.id), ["t2-proj-a"]);
    assert.equal(await countForTenant(scopeB, COLLECTIONS.projects), 1);
    assert.equal(await findOneForTenant(scopeA, COLLECTIONS.projects, { _id: "t2-proj-b" }), null);
    assert.equal(await findOneForTenant(scopeA, COLLECTIONS.projects, {
      $or: [{ organizationId: b.organizationId }, { _id: "t2-proj-b" }],
    }), null);

    assert.equal(await updateForTenant(scopeA, COLLECTIONS.projects,
      { _id: "t2-proj-b" }, { name: "stolen" }), 0);
    assert.equal(await updateForTenant(scopeA, COLLECTIONS.projects,
      { _id: "t2-proj-a" }, { name: "updated" }), 1);
    await assert.rejects(() => updateForTenant(scopeA, COLLECTIONS.projects,
      { _id: "t2-proj-a" }, { organizationId: b.organizationId }), /ownership/);

    await deleteForTenant(scopeA, COLLECTIONS.projects, { _id: "t2-proj-b" });
    assert.equal(await countForTenant(scopeB, COLLECTIONS.projects), 1);
    await deleteForTenant(scopeA, COLLECTIONS.projects, { _id: "t2-proj-a" });
    assert.equal(await countForTenant(scopeA, COLLECTIONS.projects), 0);
    assert.equal(await countForTenant(scopeB, COLLECTIONS.projects), 1);
  });

  it("prevents ownership forging and excludes legacy unowned records", async () => {
    await assert.rejects(() => insertForTenant(scopeA, COLLECTIONS.projects, {
      id: "t2-forged", key: "T2F", organizationId: b.organizationId,
    }), /ownership/);
    await assert.rejects(() => insertForTenant({ organizationId: a.organizationId, actorId: a.userId } as never,
      COLLECTIONS.projects, { id: "t2-unverified", key: "T2U" }), /Validated tenant scope/);
    const projects = requireMongoDb().collection<{ _id: string; [key: string]: unknown }>(COLLECTIONS.projects);
    await projects.insertOne({ _id: "t2-legacy", id: "t2-legacy", key: "T2LEGACY" });
    assert.equal(await findOneForTenant(scopeA, COLLECTIONS.projects, { _id: "t2-legacy" }), null);
    assert.equal(await findOneForTenant(scopeB, COLLECTIONS.projects, { _id: "t2-legacy" }), null);
    assert.equal(await projects.countDocuments({ _id: "t2-forged" }), 0);
  });
});
