import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { validateProductionFixtureCredentials } from "./production-secrets-policy";

describe("production fixture credential policy", () => {
  it("rejects non-empty seed passwords in production", () => {
    for (const password of ["known-demo-password", "  demo  "]) {
      assert.throws(
        () => validateProductionFixtureCredentials("production", password),
        /SEED_PASSWORD must be unset in production/,
      );
    }
  });

  it("permits an unset seed password in production", () => {
    assert.doesNotThrow(() => validateProductionFixtureCredentials("production", ""));
    assert.doesNotThrow(() => validateProductionFixtureCredentials("production", "   "));
  });

  it("preserves development and isolated-test fixtures", () => {
    for (const environment of ["development", "test"]) {
      assert.doesNotThrow(() =>
        validateProductionFixtureCredentials(environment, "development-only-password"),
      );
    }
  });
});
