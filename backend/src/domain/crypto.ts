import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Envelope encryption (Phase 22).
 *
 * ## The problem
 * Vault secrets must be unreadable in a database backup. Encrypting them needs a
 * key — but if that key is stored in the same database, an attacker who steals
 * the database has the key too and gains nothing.
 *
 * ## The standard fix: two layers of keys
 *
 * ```
 *   KEK  (key-encryption key)  lives in the ENVIRONMENT, never on disk.
 *    │                          Think: a password an operator types, or a
 *    │                          handle your cloud KMS gives you.
 *    │
 *    └── wraps ──>  DEK  (data-encryption key)  is stored, encrypted, next to
 *                   the data it protects. A random 32-byte value, generated per
 *                   secret. Even if leaked, it is useless on its own.
 * ```
 *
 * Encrypting a secret therefore takes two steps, mirroring what we did:
 *
 * ```
 *   1.  DEK        = 32 random bytes                (throwaway, one per secret)
 *   2.  ciphertext = AES-256-GCM( DEK, plaintext )  encrypt the secret
 *   3.  wrappedDek = AES-256-GCM( KEK, DEK )        lock the key itself
 *   4.  store      = { ciphertext, wrappedDek, ... }
 * ```
 *
 * Decryption walks it backwards: unwrap the DEK with the KEK, then decrypt.
 *
 * ## Why this is worth the extra step
 * Rotating the KEK only means re-wrapping every DEK. The actual secret data is
 * never re-encrypted, so rotation is cheap and can happen without downtime.
 *
 * ## AES-256-GCM specifics used here
 * - **Authenticated**: GCM detects tampering. A modified ciphertext fails to
 *   decrypt instead of silently returning garbage.
 * - **Random IV per operation**: never reuse an IV with the same key; that would
 *   be catastrophic. `randomBytes(12)` is the standard GCM nonce length.
 * - **AAD (additional authenticated data)**: data that is *not* encrypted but *is*
 *   authenticated. We bind the record id, so a ciphertext copied to another
 *   record will not decrypt there.
 */

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32; // AES-256
const IV_BYTES = 12; // GCM standard nonce size

/** Bumped only if the ciphertext layout itself changes. */
export const ENVELOPE_VERSION = 1;

/**
 * One encrypted secret as it is stored.
 *
 * Everything here is base64 text so the file stays plain JSON and a human can
 * read it while debugging.
 */
export interface SealedSecret {
  /** Format version — lets us migrate old ciphertext without guessing. */
  v: number;
  /** Algorithm name. Present so a future migration can branch on it. */
  alg: string;
  /** Which master key wrapped this data key (see `domain/masterKey.ts`). */
  keyId: string;
  /** The data key, encrypted by the master key. */
  dekIv: string;
  dekTag: string;
  wrappedDek: string;
  /** Nonce for the secret itself. */
  iv: string;
  /** GCM authentication tag for the secret. */
  tag: string;
  /** The encrypted secret. */
  ct: string;
}

/** Raised when ciphertext cannot be authenticated or decoded. */
export class DecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecryptionError";
  }
}

function randomIv(): Buffer {
  return randomBytes(IV_BYTES);
}

/**
 * Encrypts with AES-256-GCM.
 *
 * @returns the ciphertext and the GCM tag, which GCM keeps separate.
 */
function encryptRaw(
  key: Buffer,
  iv: Buffer,
  plaintext: Buffer,
  aad: string,
): { ct: Buffer; tag: Buffer } {
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { ct, tag: cipher.getAuthTag() };
}

/** Reverse of `encryptRaw`. Throws `DecryptionError` if authentication fails. */
function decryptRaw(
  key: Buffer,
  iv: Buffer,
  ciphertext: Buffer,
  tag: Buffer,
  aad: string,
): Buffer {
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    // GCM failed the tag check: wrong key, tampered bytes, or wrong AAD.
    throw new DecryptionError("Secret could not be authenticated.");
  }
}

/**
 * Encrypts `plaintext` into a storable envelope.
 *
 * @param masterKey 32-byte key-encryption key.
 * @param keyId      identifies which master key was used, for rotation.
 * @param aad        authenticated-but-not-encrypted context, e.g. the record id.
 */
export function sealSecret(
  plaintext: string,
  masterKey: Buffer,
  keyId: string,
  aad: string,
): SealedSecret {
  // A fresh data key per secret. Discarded once the secret is re-encrypted.
  const dek = randomBytes(KEY_BYTES);
  const iv = randomIv();
  const { ct, tag } = encryptRaw(dek, iv, Buffer.from(plaintext, "utf8"), aad);

  // Now lock the throwaway key with the long-lived master key.
  const dekIv = randomIv();
  const { ct: wrappedDek, tag: dekTag } = encryptRaw(masterKey, dekIv, dek, aad);

  dek.fill(0); // Do not keep a copy we no longer need.

  return {
    v: ENVELOPE_VERSION,
    alg: ALGORITHM,
    keyId,
    dekIv: dekIv.toString("base64"),
    dekTag: dekTag.toString("base64"),
    wrappedDek: wrappedDek.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: ct.toString("base64"),
  };
}

/** Decrypts an envelope produced by `sealSecret`. */
export function openSecret(
  envelope: SealedSecret,
  masterKey: Buffer,
  aad: string,
): string {
  if (envelope.v !== ENVELOPE_VERSION || envelope.alg !== ALGORITHM) {
    throw new DecryptionError("Unsupported secret format.");
  }

  const dek = decryptRaw(
    masterKey,
    Buffer.from(envelope.dekIv, "base64"),
    Buffer.from(envelope.wrappedDek, "base64"),
    Buffer.from(envelope.dekTag, "base64"),
    aad,
  );

  try {
    return decryptRaw(
      dek,
      Buffer.from(envelope.iv, "base64"),
      Buffer.from(envelope.ct, "base64"),
      Buffer.from(envelope.tag, "base64"),
      aad,
    ).toString("utf8");
  } finally {
    dek.fill(0);
  }
}

/**
 * Re-wraps a data key under a new master key, leaving the ciphertext untouched.
 *
 * This is the whole reason for envelope encryption — see the note at the top of
 * this file.
 */
export function rewrapSecret(
  envelope: SealedSecret,
  currentKey: Buffer,
  nextKey: Buffer,
  nextKeyId: string,
  aad: string,
): SealedSecret {
  const plaintext = openSecret(envelope, currentKey, aad);
  return sealSecret(plaintext, nextKey, nextKeyId, aad);
}

/** AAD for a vault record: ties ciphertext to its id and project. */
export function vaultAad(projectId: string, vaultId: string): string {
  return `vault:${projectId}:${vaultId}`;
}

/**
 * AAD for a stored TOTP secret: ties it to one member, so a secret cannot be
 * moved to another account and still verify.
 */
export function mfaAad(userId: string): string {
  return `mfa:${userId}`;
}

/** Constant-time string compare, for codes and short secrets. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  // `timingSafeEqual` needs equal-length inputs, so compare fixed-length digests
  // rather than returning early on a length mismatch (which would leak length).
  return timingSafeEqual(sha256(left), sha256(right));
}

function sha256(value: Buffer): Buffer {
  return createHash("sha256").update(value).digest();
}