import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { assertAutoSeedAllowed, assertManualResetAllowed } from "./seed-policy";

describe("seed policy", () => {
  it("rejects automatic demo seeding in production", () => {
    assert.throws(() => assertAutoSeedAllowed("production"), /production/);
  });

  it("rejects manual destructive reset in production", () => {
    assert.throws(() => assertManualResetAllowed("production"), /production/);
  });

  it("allows the fixture workflow in isolated test and development environments", () => {
    for (const env of ["test", "development"]) {
      assert.doesNotThrow(() => assertAutoSeedAllowed(env));
      assert.doesNotThrow(() => assertManualResetAllowed(env));
    }
  });
});
