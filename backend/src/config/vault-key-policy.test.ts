import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { validateProductionVaultKey } from "./vault-key-policy";

describe("production vault key startup policy", () => {
  it("rejects a missing key in production", () => {
    assert.throws(() => validateProductionVaultKey("production", ""), /VAULT_MASTER_KEY/);
    assert.throws(() => validateProductionVaultKey("production", "  "), /VAULT_MASTER_KEY/);
  });

  it("rejects a malformed or incorrectly sized production key", () => {
    assert.throws(() => validateProductionVaultKey("production", "bad-key"), /32 bytes/);
    assert.throws(() => validateProductionVaultKey("production", Buffer.alloc(16).toString("base64")), /32 bytes/);
  });

  it("accepts 32-byte base64 and hexadecimal keys", () => {
    const bytes = Buffer.alloc(32, 0x61);
    assert.doesNotThrow(() => validateProductionVaultKey("production", bytes.toString("base64")));
    assert.doesNotThrow(() => validateProductionVaultKey("production", bytes.toString("hex")));
  });

  it("keeps local development and isolated tests free of a required key", () => {
    for (const env of ["development", "test"]) {
      assert.doesNotThrow(() => validateProductionVaultKey(env, ""));
    }
  });
});
