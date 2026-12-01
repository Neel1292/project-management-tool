import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scopeFromVerifiedMembership, withTenantFilter } from "./tenantScope";

const member = { organizationId: "org-a", userId: "user-1", status: "active" as const };

describe("tenant-scoped repository contract (T1; not yet live)", () => {
  it("creates an immutable scope only for an active matching membership", () => {
    const scope = scopeFromVerifiedMembership("user-1", "org-a", member);
    assert.equal(scope.organizationId, "org-a");
    assert.equal(scope.actorId, "user-1");
    assert.equal(Object.isFrozen(scope), true);
  });

  it("fails closed for missing, disabled, invited, foreign or mismatched membership", () => {
    for (const value of [
      null,
      undefined,
      { ...member, status: "invited" as const },
      { ...member, status: "disabled" as const },
      { ...member, organizationId: "org-b" },
      { ...member, userId: "user-2" },
    ]) {
      assert.throws(() => scopeFromVerifiedMembership("user-1", "org-a", value), /Active tenant membership/);
    }
    assert.throws(() => scopeFromVerifiedMembership("", "org-a", member));
    assert.throws(() => scopeFromVerifiedMembership("user-1", "", member));
  });

  it("cannot let caller filters override the organization boundary", () => {
    const scope = scopeFromVerifiedMembership("user-1", "org-a", member);
    const injected = {
      $or: [{ organizationId: "org-b" }, { status: "active" }],
      organizationId: "org-b",
    };
    assert.deepEqual(withTenantFilter(scope, injected), {
      $and: [{ organizationId: "org-a" }, injected],
    });
    assert.deepEqual(withTenantFilter(scope, { _id: "foreign-id" }), {
      $and: [{ organizationId: "org-a" }, { _id: "foreign-id" }],
    });
  });

  it("never accepts an unvalidated shape as a scope", () => {
    assert.throws(() => withTenantFilter({ organizationId: "org-a", actorId: "user-1" } as never));
    assert.throws(() => withTenantFilter({ organizationId: "", actorId: "user-1" } as never));
    assert.throws(() => withTenantFilter(undefined as never));
  });
});
