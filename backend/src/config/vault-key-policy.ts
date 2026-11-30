import { parseKey } from "../domain/masterKey";

/**
 * Fail closed before opening a production listener.
 *
 * Vault encryption is otherwise initialized lazily when the first secret is
 * accessed. Checking at startup prevents an API from appearing healthy while
 * its configured key is missing or malformed. Local test and development
 * environments retain their existing generated-key behavior.
 */
export function validateProductionVaultKey(nodeEnv: string, rawKey: string): void {
  if (nodeEnv !== "production") return;
  if (!rawKey.trim()) {
    throw new Error("VAULT_MASTER_KEY is required in production.");
  }
  // Reuse the same decoder as actual encryption so validation cannot drift.
  parseKey(rawKey);
}
