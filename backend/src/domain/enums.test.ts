import "../test/isolate";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { ACCOUNT_TYPES, ORG_ROLES, SENIOR_ORG_ROLES } from "./enums";

/**
 * Signup enum invariants (signup plan §4/§6).
 *
 * The allowlists are security decisions expressed as data: what signup may
 * offer, and what it may grant. These assertions make a widening of either
 * list a deliberate act — it fails here first and has to be reviewed as a
 * privilege change, not absorbed as a refactor.
 */

describe("ACCOUNT_TYPES", () => {
  it("is exactly individual | organization — an explicit choice, never inferred", () => {
    assert.deepEqual([...ACCOUNT_TYPES], ["individual", "organization"]);
  });
});

describe("SENIOR_ORG_ROLES", () => {
  it("is exactly the two organization-level roles — no more", () => {
    // Exact, not "contains": adding `team_lead` here would let public signup
    // grant an org role the brief never authorized.
    assert.deepEqual([...SENIOR_ORG_ROLES], ["admin", "project_manager"]);
  });

  it("only grants roles that actually exist", () => {
    for (const role of SENIOR_ORG_ROLES) {
      assert.ok(
        (ORG_ROLES as readonly string[]).includes(role),
        `${role} must be a real org role`,
      );
    }
  });

  it("never overlaps the roles Individual signup forces on everyone", () => {
    // Individual accounts are always `member`; the senior allowlist must not
    // quietly include it, or the two account types stop differing.
    assert.equal((SENIOR_ORG_ROLES as readonly string[]).includes("member"), false);
  });
});
