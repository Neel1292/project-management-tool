import type { User } from "@frontend/lib/types";
import type { ClientSession } from "mongodb";

import { COLLECTIONS } from "../collections";
import type { AuthSession, Credential, EmailVerificationToken, MfaEnrollment } from "../types";
import {
  deleteWhere,
  escapeRegex,
  findAll,
  findById,
  findOneWhere,
  insertRecord,
  updateRecord,
  updateWhere,
} from "./repo";

/**
 * The `users` collection — plus its three embedded 1:1 sub-documents.
 *
 * ## Why credential / MFA / security profile are embedded
 *
 * They are 1:1 with the user, always read with the user, and never queried on
 * their own — a separate collection would buy nothing but a join. They stay
 * *separate accessors* here (`getCredential`, `getMfa`, …) rather than fields
 * on `User` because the API must never serialize a password hash or a TOTP
 * secret alongside a profile response: every read of a `User` strips them.
 *
 * ## Email lookup is case-insensitive
 *
 * `findByEmail` anchors an escaped regex with `$options: "i"`, matching the
 * old `entry.email.toLowerCase() === email` comparisons. The unique index on
 * `email` is exact-match, so this lookup is the *application-level* guard
 * (the index remains the cross-process backstop for identical strings).
 */

/** Splits the raw document into the public `User` and its private sub-docs. */
function splitUser(doc: Record<string, unknown>): {
  user: User;
  credential?: Credential;
  mfa?: MfaEnrollment;
  securityProfile?: Record<string, unknown>;
} {
  const { credential, mfa, userSecurityProfile, ...user } = doc;
  return {
    user: user as unknown as User,
    ...(credential ? { credential: credential as Credential } : {}),
    ...(mfa ? { mfa: mfa as MfaEnrollment } : {}),
    ...(securityProfilePresent(userSecurityProfile)
      ? { securityProfile: userSecurityProfile as Record<string, unknown> }
      : {}),
  };
}

function securityProfilePresent(value: unknown): boolean {
  return value !== undefined && value !== null;
}

/** Every member, public fields only, sorted by display name. */
export async function listUsers(): Promise<User[]> {
  const docs = await findAll(COLLECTIONS.users);
  return docs
    .map((doc) => splitUser(doc).user)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** One member by id (public fields only), or null. */
export async function getUserById(userId: string): Promise<User | null> {
  const doc = await findById(COLLECTIONS.users, userId);
  return doc ? splitUser(doc).user : null;
}

/**
 * Case-insensitive exact email lookup — the login / signup / resend path.
 *
 * The value is lowercased and regex-escaped before matching, so
 * `Admin+Tag@Example.COM` finds `admin+tag@example.com` and a value full of
 * regex metacharacters cannot widen the match.
 */
export async function getUserByEmail(email: string): Promise<User | null> {
  const normalized = email.trim().toLowerCase();
  const doc = await findOneWhere(COLLECTIONS.users, {
    email: { $regex: `^${escapeRegex(normalized)}$`, $options: "i" },
  });
  return doc ? splitUser(doc).user : null;
}

/** True when any account (optionally skipping one id) owns this email. */
export async function emailTaken(
  email: string,
  exceptUserId?: string,
): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  const doc = await findOneWhere(COLLECTIONS.users, {
    email: { $regex: `^${escapeRegex(normalized)}$`, $options: "i" },
    ...(exceptUserId ? { _id: { $ne: exceptUserId } } : {}),
  });
  return doc !== null;
}

/** Inserts a member together with their credential in one write. */
export async function insertUserWithCredential(
  user: User,
  credential: Credential,
  session?: ClientSession,
): Promise<void> {
  await insertRecord(
    COLLECTIONS.users,
    {
      ...(user as unknown as Record<string, unknown>),
      credential,
    },
    session,
  );
}

/** Updates public user fields (never the embedded sub-documents). */
export async function updateUser(
  userId: string,
  changes: Partial<User>,
): Promise<void> {
  await updateRecord(COLLECTIONS.users, userId, changes as Record<string, unknown>);
}

/** The embedded password hash, or null for a passwordless account. */
export async function getCredential(userId: string): Promise<Credential | null> {
  const doc = await findById(COLLECTIONS.users, userId);
  if (!doc) return null;
  return (splitUser(doc).credential ?? null) as Credential | null;
}

/** Writes the embedded credential wholesale (set / rotate password). */
export async function setCredential(
  userId: string,
  credential: Credential,
): Promise<void> {
  await updateRecord(COLLECTIONS.users, userId, { credential });
}

/** The embedded TOTP enrolment, or null when the member never enrolled. */
export async function getMfa(userId: string): Promise<MfaEnrollment | null> {
  const doc = await findById(COLLECTIONS.users, userId);
  if (!doc) return null;
  return (splitUser(doc).mfa ?? null) as MfaEnrollment | null;
}

/**
 * Writes the embedded MFA enrolment wholesale (enrol, confirm, rotate codes).
 *
 * `null` means "no enrolment": the field is **removed** rather than stored as
 * `null`, which is what the old `delete db.mfa[userId]` did — a document that
 * never had the field and one that has it set to `null` read the same here,
 * but only the former matches what the seed and importer write.
 */
export async function setMfa(
  userId: string,
  enrollment: MfaEnrollment | null,
): Promise<void> {
  await updateRecord(COLLECTIONS.users, userId, {
    mfa: enrollment ?? undefined,
  });
}

/** The embedded security profile (password age, recovery state), or null. */
export async function getSecurityProfile(
  userId: string,
): Promise<Record<string, unknown> | null> {
  const doc = await findById(COLLECTIONS.users, userId);
  if (!doc) return null;
  return (splitUser(doc).securityProfile ?? null) as Record<string, unknown> | null;
}

/** Writes the embedded security profile wholesale (`null` removes the field). */
export async function setSecurityProfile(
  userId: string,
  profile: Record<string, unknown> | null,
): Promise<void> {
  await updateRecord(COLLECTIONS.users, userId, {
    userSecurityProfile: profile ?? undefined,
  });
}

/** Applies a partial patch to the embedded security profile (read-modify-write). */
export async function patchSecurityProfile(
  userId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const current = (await getSecurityProfile(userId)) ?? {};
  await setSecurityProfile(userId, { ...current, ...patch });
}

/* --------------------------------------------------------------- sessions -- */

/**
 * Login sessions live in their own collection (unbounded, TTL-indexed).
 *
 * Lookups are by `tokenHash` — the raw bearer token is never stored. The
 * unique index on `tokenHash` makes a hash collision a database error rather
 * than a session takeover.
 */

/** Every session for one member, newest activity first. */
export async function listSessions(userId: string): Promise<AuthSession[]> {
  const rows = await findAll<AuthSession>(COLLECTIONS.authSessions, { userId });
  return rows.sort(
    (a, b) =>
      new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime(),
  );
}

/** The session whose SHA-256 digest matches, or null. */
export async function getSessionByTokenHash(
  tokenHash: string,
): Promise<AuthSession | null> {
  return findOneWhere<AuthSession>(COLLECTIONS.authSessions, { tokenHash });
}

/** Inserts a new login session. */
export async function insertSession(session: AuthSession): Promise<void> {
  await insertRecord(COLLECTIONS.authSessions, session as unknown as Record<string, unknown>);
}

/** Deletes one session by id (scoped to its owner). */
export async function deleteSession(userId: string, sessionId: string): Promise<void> {
  await deleteWhere(COLLECTIONS.authSessions, { _id: sessionId, userId });
}

/** Deletes every session for a member except the one to keep. */
export async function deleteOtherSessions(
  userId: string,
  keepSessionId?: string,
): Promise<void> {
  await deleteWhere(COLLECTIONS.authSessions, {
    userId,
    ...(keepSessionId ? { _id: { $ne: keepSessionId } } : {}),
  });
}

/** Deletes all sessions whose token hash matches (logout by token). */
export async function deleteSessionByTokenHash(tokenHash: string): Promise<void> {
  await deleteWhere(COLLECTIONS.authSessions, { tokenHash });
}

/** Refreshes `lastSeenAt` (throttled to once a minute by the caller). */
export async function touchSession(sessionId: string, lastSeenAt: string): Promise<void> {
  await updateRecord(COLLECTIONS.authSessions, sessionId, { lastSeenAt });
}

/**
 * Evicts expired sessions, then enforces `maxSessionsPerUser` for one member
 * by dropping the least recently active. Mirrors the old `issueSession` logic.
 *
 * Expired rows are purged first — Mongo's TTL monitor does this in the
 * background, but the session-cap math must not count dead rows while the
 * monitor's 60-second tick is still pending.
 */
export async function pruneSessions(
  userId: string,
  maxSessionsPerUser: number,
): Promise<void> {
  // `expiresAt` is stored as a BSON Date (TTL index requirement), so the
  // comparison value must be a Date too — MongoDB only compares within one
  // BSON type, and a string would silently match nothing.
  await deleteWhere(COLLECTIONS.authSessions, {
    expiresAt: { $lte: new Date() },
  });

  if (maxSessionsPerUser <= 0) return;
  const forUser = await listSessions(userId);
  if (forUser.length <= maxSessionsPerUser) return;
  const evict = forUser.slice(maxSessionsPerUser).map((entry) => entry.id);
  await deleteWhere(COLLECTIONS.authSessions, { _id: { $in: evict } });
}

/* ---------------------------------------------------- verification tokens -- */

/** Inserts a fresh single-use email-activation token (SHA-256 hash only). */
export async function insertVerificationToken(
  token: EmailVerificationToken,
  session?: ClientSession,
): Promise<void> {
  await insertRecord(
    COLLECTIONS.emailVerificationTokens,
    token as unknown as Record<string, unknown>,
    session,
  );
}

/** The token row matching this hash, or null. */
export async function getVerificationToken(
  tokenHash: string,
): Promise<EmailVerificationToken | null> {
  return findOneWhere<EmailVerificationToken>(
    COLLECTIONS.emailVerificationTokens,
    { tokenHash },
  );
}

/**
 * Marks a token spent. Returns whether *this* call spent it.
 *
 * Three details make this the single-use guarantee:
 *
 *  - The filter is `tokenHash` (these rows have no `id` — their `_id` is a
 *    content hash), **plus `usedAt` absent**, so a replay racing a spend can
 *    never match: the second update sees the row already spent and modifies
 *    nothing — which is exactly what the `false` return reports.
 *  - Callers treat `false` as "someone else spent it first" and answer with
 *    the same generic failure an expired link gets.
 *  - Only the TTL-indexed row is updated; no other row can match the unique
 *    `tokenHash` index.
 */
export async function spendVerificationToken(
  tokenHash: string,
  usedAt: string,
): Promise<boolean> {
  const result = await updateWhere(
    COLLECTIONS.emailVerificationTokens,
    { tokenHash, usedAt: { $exists: false } },
    { usedAt },
  );
  return result.modifiedCount > 0;
}

/** Deletes every token for one user (resend supersedes, verify clears). */
export async function deleteVerificationTokensFor(userId: string): Promise<void> {
  await deleteWhere(COLLECTIONS.emailVerificationTokens, { userId });
}
