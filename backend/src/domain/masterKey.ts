import fs from "node:fs";
import path from "node:path";

import { randomBytes } from "node:crypto";

import { config } from "../config";

/**
 * Where the master key (KEK) comes from.
 *
 * This is the only module that knows how key material is obtained. Everything
 * else asks for `getMasterKey()` and receives a 32-byte Buffer.
 *
 * Three sources, in priority order:
 *
 * ```
 *   1. VAULT_MASTER_KEY env var   — base64 or 64 hex chars, 32 bytes.
 *                                    What production should use.
 *   2. DATA_DIR/master.key file   — generated on first run.
 *                                    Development convenience ONLY.
 *   3. nothing                    — production refuses to boot, because
 *                                    silently generating a key would mean
 *                                    secrets encrypted today become unreadable
 *                                    after a restart.
 * ```
 *
 * ## How this becomes a KMS
 * Swap `EnvMasterKeySource` for an implementation that calls AWS KMS, GCP KMS or
 * Vault. Because `keyId` travels with every sealed secret, you can hold several
 * keys at once and migrate ciphertext one key at a time — that is exactly what
 * `crypto.rewrapSecret` is for.
 */

/** Identifies the active key. Stored beside every secret it protects. */
export const DEFAULT_KEY_ID = "kek-1";

const KEY_BYTES = 32;

let cached: { keyId: string; key: Buffer } | null = null;

/**
 * Parses a 32-byte key from base64 or hex.
 *
 * Base64 is the friendlier default; hex is accepted because that is how most KMS
 * tools print key material.
 */
export function parseKey(raw: string): Buffer {
  const value = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    return Buffer.from(value, "hex");
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.length !== KEY_BYTES) {
    throw new Error(
      `VAULT_MASTER_KEY must decode to ${KEY_BYTES} bytes (got ${decoded.length}). Use base64 or 64 hex characters.`,
    );
  }
  return decoded;
}

/** Reads the current master key, resolving the source once per process. */
export function getMasterKey(): { keyId: string; key: Buffer } {
  if (cached) return cached;

  if (config.vaultMasterKey) {
    cached = { keyId: DEFAULT_KEY_ID, key: parseKey(config.vaultMasterKey) };
    return cached;
  }

  if (config.isProduction) {
    throw new Error(
      "VAULT_MASTER_KEY is required in production. Refusing to start so that " +
        "vault secrets stay readable across restarts.",
    );
  }

  cached = { keyId: DEFAULT_KEY_ID, key: devMasterKey() };
  console.warn(
    "[crypto] VAULT_MASTER_KEY not set — using the development key file. " +
      "Set VAULT_MASTER_KEY before deploying anywhere real.",
  );
  return cached;
}

/** Clears the cached key. Used by tests and the key-rotation tooling. */
export function resetMasterKeyCache(): void {
  cached = null;
}

/**
 * Loads `DATA_DIR/master.key`, creating it on first run.
 *
 * The file is written with owner-only permissions where the platform supports it.
 * This is acceptable for local development only: in a real deployment the key
 * belongs in a secret manager, not on the same disk as the data.
 */
function devMasterKey(): Buffer {
  const file = path.join(config.dataDir, "master.key");
  fs.mkdirSync(config.dataDir, { recursive: true });

  if (fs.existsSync(file)) {
    const stored = fs.readFileSync(file, "utf8").trim();
    if (stored) return parseKey(stored);
  }

  const generated = randomBytes(KEY_BYTES);
  fs.writeFileSync(file, generated.toString("base64"), { encoding: "utf8", mode: 0o600 });
  return generated;
}