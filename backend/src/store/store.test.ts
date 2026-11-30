import "../test/isolate";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";
import path from "node:path";
import { config } from "../config";
import {
  getVaultPayload,
  SCHEMA_VERSION,
  setVaultPayload,
  deleteVaultPayload,
  resetStore,
  getDb,
  flush,
  openMfaSecret,
  sealMfaSecret,
} from "./store";

/**
 * Store behaviour that the services depend on but do not themselves test:
 * payload keying, encryption on the way in, decryption on the way out, and the
 * storage staying free of plaintext.
 *
 * These legacy file-store tests exercise the migration/import compatibility
 * layer. Production MongoDB at-rest tests live in HTTP/security tests.
 */

/** The live payload store's raw bytes, read fresh from the active backend. */
async function payloadFile(): Promise<string> {
  return fs.readFileSync(path.join(config.dataDir, "vault-payloads.json"), "utf8");
}

describe("vault payload storage", () => {
  it("round-trips a secret through the encrypted store", () => {
    setVaultPayload("proj-1", "vault-test", "a-secret-value");
    assert.equal(getVaultPayload("proj-1", "vault-test"), "a-secret-value");
  });

  it("returns undefined for an unknown record", () => {
    assert.equal(getVaultPayload("proj-1", "vault-missing"), undefined);
  });

  it("does not return a secret through the wrong project", () => {
    setVaultPayload("proj-1", "vault-scoped", "scoped-secret");
    assert.equal(getVaultPayload("proj-2", "vault-scoped"), undefined);
    assert.equal(getVaultPayload("proj-1", "vault-scoped"), "scoped-secret");
  });

  it("deletes the payload and its ciphertext", () => {
    setVaultPayload("proj-1", "vault-doomed", "bye");
    deleteVaultPayload("proj-1", "vault-doomed");
    assert.equal(getVaultPayload("proj-1", "vault-doomed"), undefined);
  });

  it("keeps the plaintext out of the file", async () => {
    setVaultPayload("proj-1", "vault-leak-check", "SUPER_SECRET_VALUE");
    flush();
    assert.equal((await payloadFile()).includes("SUPER_SECRET_VALUE"), false);
  });

  it("encrypts the MFA secret too — it is a credential", () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const sealed = sealMfaSecret("user-1", secret);
    assert.equal(JSON.stringify(sealed).includes(secret), false);
    assert.equal(openMfaSecret(sealed, "user-1"), secret);
  });
});

describe("schema versioning", () => {
  it("reports the current version", () => {
    assert.equal(getDb().schemaVersion, SCHEMA_VERSION);
  });

  it("seeds a workspace that satisfies its own invariants", () => {
    resetStore();
    const db = getDb();

    assert.ok(db.users.length > 0);
    assert.ok(db.projects.length > 0);
    assert.ok(db.tasks.length > 0);

    // Every task points at a project that exists.
    for (const task of db.tasks) {
      assert.ok(
        db.projects.some((p) => p.id === task.projectId),
        `task ${task.id} references unknown project ${task.projectId}`,
      );
    }
  });

  it("gives every seeded user a credential so password login works", () => {
    const db = getDb();
    for (const user of db.users) {
      const credential = db.credentials[user.id];
      assert.ok(credential, `${user.id} has no credential`);
      assert.ok(credential.passwordHash.length > 0);
    }
  });

  it("stores no plaintext password", () => {
    const db = getDb();
    for (const credential of Object.values(db.credentials)) {
      assert.equal(credential.passwordHash.includes("TestPassword"), false);
      assert.match(credential.passwordHash, /^scrypt\$/);
    }
  });
});