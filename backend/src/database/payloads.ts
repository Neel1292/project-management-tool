import type { SealedSecret } from "../domain/crypto";
import { openSecret, sealSecret, mfaAad, vaultAad } from "../domain/crypto";
import { getMasterKey } from "../domain/masterKey";
import { COLLECTIONS } from "./collections";
import { deleteWhere, findOneWhere, replaceRecord } from "./repositories/repo";

/**
 * Encrypted payload storage — vault secrets and MFA secrets.
 *
 * ## What is stored where
 *
 * Vault *metadata* (name, owner, pinned) lives in `vault_items` /
 * `common_vault_items` and is readable by any authorized query. The secret
 * *bytes* live in a separate `vault_payloads` collection as AES-256-GCM
 * envelopes keyed `"<scope>::<vaultId>"`. Splitting them means a metadata
 * query can never accidentally project a secret into a response, and a
 * backup of metadata is not a backup of credentials.
 *
 * ## Authenticated context (AAD)
 *
 * `vaultAad(scope, vaultId)` is folded into the GCM tag, so a ciphertext
 * cannot be moved to a different record, project, or the Common vault and
 * still decrypt. The `common` scope's AAD differs from every project's, so a
 * Common secret cannot be copied into a project vault and opened there.
 *
 * ## This module's sync/async split
 *
 * `sealFor` / `sealMfaSecret` / `openMfaSecret` are pure crypto over the
 * process's master key — synchronous by nature. Reading or writing a payload
 * document is a database call — async. The old store kept a module-level
 * `Map` which made everything sync; the map is gone, so the store operations
 * are `Promise`s now.
 */

/**
 * Payload key: the scope is part of the key because it is also part of the
 * authenticated context (`vaultAad`) — a secret cannot be moved between
 * projects.
 */
export function payloadKey(projectId: string, vaultId: string): string {
  return `${projectId}::${vaultId}`;
}

/**
 * Scope used for the Common Secret Vault, whose items belong to no project.
 *
 * Passing this where a project id is expected reuses the entire payload
 * pipeline unchanged — same key format, same AES-256-GCM envelope, same AAD
 * (`vault:common:<id>`). Lives here rather than in the service because the
 * key *format* is this module's business; the service only chooses a scope.
 */
export const COMMON_VAULT_SCOPE = "common";

/** A stored payload: an encrypted envelope, or a pre-Phase-22 plaintext. */
export type StoredPayload = SealedSecret | string;

/**
 * Encrypts a secret for storage.
 *
 * `aad` (additional authenticated data) is the record's identity. GCM folds it
 * into the tag, so a ciphertext cannot be moved to a different record or
 * project and still decrypt.
 */
export function sealFor(projectId: string, vaultId: string, value: string): SealedSecret {
  const { keyId, key } = getMasterKey();
  return sealSecret(value, key, keyId, vaultAad(projectId, vaultId));
}

/**
 * Reads a stored secret, decrypting it.
 *
 * A payload still stored as a bare string would be a bug rather than an
 * expected legacy case (the importer and the seed both seal before writing) —
 * we still handle it rather than throwing, so hand-degraded data reads fine
 * instead of being unreadable: it is sealed in place on the way out.
 */
export async function getVaultPayload(
  projectId: string,
  vaultId: string,
): Promise<string | undefined> {
  const key = payloadKey(projectId, vaultId);
  const doc = await findOneWhere<{ payload: StoredPayload }>(
    COLLECTIONS.vaultPayloads,
    { _id: key },
  );
  if (!doc) return undefined;
  const entry = doc.payload;

  if (typeof entry === "string") {
    const sealed = sealFor(projectId, vaultId, entry);
    await replaceRecord(COLLECTIONS.vaultPayloads, key, { payload: sealed });
    return entry;
  }

  return openSecret(entry, getMasterKey().key, vaultAad(projectId, vaultId));
}

/** Writes a secret, sealed, under its `scope::vaultId` key. */
export async function setVaultPayload(
  projectId: string,
  vaultId: string,
  value: string,
): Promise<void> {
  const key = payloadKey(projectId, vaultId);
  await replaceRecord(COLLECTIONS.vaultPayloads, key, {
    payload: sealFor(projectId, vaultId, value),
  });
}

/** Drops one payload (item deleted). */
export async function deleteVaultPayload(
  projectId: string,
  vaultId: string,
): Promise<void> {
  await deleteWhere(COLLECTIONS.vaultPayloads, {
    _id: payloadKey(projectId, vaultId),
  });
}

/**
 * Drops every payload belonging to a project that is being deleted.
 *
 * Matched by key prefix (`"<projectId>::…"`), regex-escaped so a project id
 * full of metacharacters cannot widen the match.
 */
export async function deleteVaultPayloadsForProject(
  projectId: string,
): Promise<void> {
  const escaped = projectId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await deleteWhere(COLLECTIONS.vaultPayloads, {
    _id: { $regex: `^${escaped}::` },
  });
}

/**
 * A member's TOTP secret is a credential, so it is encrypted exactly like a
 * vault secret — same key hierarchy, different AAD namespace. The enrolment
 * row (embedded on the user) holds the envelope.
 */
export function sealMfaSecret(userId: string, secret: string): SealedSecret {
  const { keyId, key } = getMasterKey();
  return sealSecret(secret, key, keyId, mfaAad(userId));
}

export function openMfaSecret(envelope: SealedSecret, userId: string): string {
  return openSecret(envelope, getMasterKey().key, mfaAad(userId));
}
