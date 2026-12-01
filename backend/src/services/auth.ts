import { createHash } from "node:crypto";

import type {
  AccountType,
  OrgRole,
  Organization,
  OrgSecuritySettings,
  PermissionAction,
  User,
} from "@frontend/lib/types";
import { permissionMap } from "../domain/access";
import { SENIOR_ORG_ROLES } from "../domain/enums";
import {
  generateVerificationToken,
  hashVerificationToken,
  isVerificationTokenUsable,
  verificationTokenExpiry,
} from "../domain/emailVerification";
import { slugCandidate, slugifyOrganization } from "../domain/organizations";
import { conflict, unauthenticated, badRequest } from "../http/errors";
import { newId, newToken, nowIso } from "../domain/ids";
import { config } from "../config";
import { assertPublicSignupAllowed } from "../domain/publicSignupPolicy";
import { mailer } from "../email/mailer";
import {
  checkPasswordPolicy,
  hashPassword,
  verifyPassword,
} from "../domain/passwords";
import { COLLECTIONS } from "../database/collections";
import type { AuthSession } from "../database/types";
import {
  getOrgSecuritySettings,
  getPermissionMatrix,
} from "../database/repositories/appConfig";
import {
  findOneWhere,
  insertRecord,
  withTransaction,
} from "../database/repositories/repo";
import * as usersRepo from "../database/repositories/users";
import * as audit from "./audit";
import * as mfa from "./mfa";

/**
 * Session-based auth.
 *
 * Passwords are scrypt hashes, bearer tokens are only ever stored as SHA-256
 * digests, and idle expiry follows the organization `sessionTimeoutMinutes`
 * policy configured at `/settings/security`. MFA/SSO enforcement is Phase 22 —
 * the policy fields are surfaced here but not yet enforced at the factor level.
 *
 * Every function that touches the datastore is `async` since Phase 6: the
 * in-memory snapshot is gone, so sessions, users and tokens are read and
 * written through the repositories per call.
 */

export interface IssuedSession {
  token: string;
  expiresAt: string;
  session: AuthSession;
}

export interface SessionContext {
  user: User;
  session: AuthSession;
}

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/** The policy's session timeout, with the 480-minute fallback for `0`. */
function expiryMinutes(settings: OrgSecuritySettings): number {
  const minutes = settings.sessionTimeoutMinutes;
  return minutes > 0 ? minutes : 480;
}

export async function issueSession(
  user: User,
  meta: { userAgent?: string; ip?: string; dev?: boolean } = {},
): Promise<IssuedSession> {
  const token = newToken();
  const now = new Date();
  const settings = await getOrgSecuritySettings();
  const expiresAt = new Date(
    now.getTime() + expiryMinutes(settings) * 60_000,
  ).toISOString();

  const session: AuthSession = {
    id: newId("auth"),
    userId: user.id,
    tokenHash: sha256(token),
    createdAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt,
    userAgent: meta.userAgent?.slice(0, 200),
    ipMasked: maskIp(meta.ip),
    devIssued: meta.dev ?? false,
  };

  await usersRepo.insertSession(session);

  // Evict expired sessions (any member) and then enforce the organization
  // `maxSessionsPerUser` policy for this member, least recently active first.
  // The new session has the newest `lastSeenAt`, so it survives its own cap.
  await usersRepo.pruneSessions(user.id, settings.maxSessionsPerUser);

  return { token, expiresAt, session };
}

export async function resolveSession(
  token: string,
): Promise<SessionContext | undefined> {
  const tokenHash = sha256(token);
  const session = await usersRepo.getSessionByTokenHash(tokenHash);
  if (!session) return undefined;

  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    await revokeToken(token);
    return undefined;
  }

  const user = await usersRepo.getUserById(session.userId);
  if (!user || user.status === "disabled") return undefined;

  // Throttle writes: only refresh `lastSeenAt` once a minute.
  if (Date.now() - new Date(session.lastSeenAt).getTime() > 60_000) {
    const lastSeenAt = nowIso();
    await usersRepo.touchSession(session.id, lastSeenAt);
    session.lastSeenAt = lastSeenAt;
  }

  return { user, session };
}

export async function revokeToken(token: string): Promise<void> {
  await usersRepo.deleteSessionByTokenHash(sha256(token));
}

export async function revokeSessionById(
  userId: string,
  sessionId: string,
): Promise<void> {
  await usersRepo.deleteSession(userId, sessionId);
}

export async function revokeOtherSessions(
  userId: string,
  keepSessionId?: string,
): Promise<void> {
  await usersRepo.deleteOtherSessions(userId, keepSessionId);
}

export async function listSessions(userId: string): Promise<AuthSession[]> {
  return usersRepo.listSessions(userId);
}

export interface LoginMeta {
  userAgent?: string;
  ip?: string;
}

/**
 * Step 1 of sign-in: the password.
 *
 * Returns either a finished session, or — when the member has a second factor —
 * a short-lived *challenge* that step 2 (`mfa.verifyChallenge`) will exchange for
 * a session. The password alone never yields a usable session once MFA applies.
 *
 * SSO is enforced here rather than in the UI: when the organization requires SSO,
 * password login is refused outright so the setting cannot be sidestepped by
 * calling the API directly.
 */
export async function login(
  input: { email: string; password: string } & LoginMeta,
): Promise<
  | ({ user: User } & IssuedSession & { mfaRequired?: false })
  | {
      user: User;
      mfaRequired: true;
      challengeToken: string;
      expiresAt: string;
      /** Set when the policy is `required` but the member has not enrolled yet. */
      policyBlock?: string;
    }
> {
  const email = input.email.trim().toLowerCase();
  const user = await usersRepo.getUserByEmail(email);
  const credential = user ? await usersRepo.getCredential(user.id) : null;

  const valid =
    !!user && !!credential?.passwordHash && verifyPassword(input.password, credential.passwordHash);

  if (!valid || !user) {
    // Uniform failure — never reveal whether the account exists.
    throw unauthenticated("Invalid email or password.");
  }
  if (user.status === "disabled") {
    throw unauthenticated("This account is disabled.");
  }

  // Activation policy (plan §7), enforced here — never in the UI.
  //
  // This sits *after* the password check on purpose: an unverified account
  // answers "wrong password" exactly like any other, so the refusal cannot be
  // used to enumerate addresses. It sits *before* the SSO/MFA machinery so an
  // account that cannot sign in yet never spends a challenge or an audit row.
  if (config.requireEmailVerification && user.emailVerifiedAt === undefined) {
    throw unauthenticated(
      "Your email address has not been verified yet. Open the activation link we sent you (or request a new one) and then sign in.",
    );
  }

  const policy = await getOrgSecuritySettings();

  // Enforced SSO means this identity provider owns authentication.
  if (policy.ssoStatus === "enforced") {
    throw unauthenticated(
      `This organization requires ${policy.ssoProvider}. Password sign-in is disabled.`,
    );
  }

  // `required` + never enrolled: we must not let them in, but we also must not
  // leave them with no way forward, so the reason travels back to the UI.
  if (await mfa.unmetPolicyReason(user, policy)) {
    return {
      user,
      mfaRequired: true,
      challengeToken: "",
      expiresAt: "",
      policyBlock: "Your organization requires multi-factor authentication. Set it up in your profile before signing in.",
    };
  }

  if (await mfa.secondFactorRequired(user, policy)) {
    const challenge = mfa.createChallenge(user, {
      userAgent: input.userAgent,
      ip: input.ip,
    });
    await audit.record({
      userId: user.id,
      action: "login.success",
      summary: `${user.name} passed the password step`,
      resourceType: "session",
      resourceId: "pending",
      resourceLabel: user.email,
      metadata: { factor: "pending" },
    });
    return { user, mfaRequired: true, ...challenge };
  }

  return finishLogin(user, input);
}

/**
 * Step 2: exchange a challenge for a real session.
 *
 * Kept separate from `login` so the only caller is the MFA route, which makes the
 * two-step flow readable in one place.
 */
export async function completeMfaLogin(
  user: User,
  meta: LoginMeta,
): Promise<{ user: User } & IssuedSession> {
  return finishLogin(user, meta);
}

/** Shared tail of both sign-in paths: issue the session and record it. */
async function finishLogin(
  user: User,
  meta: LoginMeta,
): Promise<{ user: User } & IssuedSession> {
  const issued = await issueSession(user, { userAgent: meta.userAgent, ip: meta.ip });
  const lastActive = nowIso();
  await usersRepo.updateUser(user.id, { lastActive });
  // Keep the returned object in step with the row — callers render it.
  user.lastActive = lastActive;
  await audit.record({
    userId: user.id,
    action: "login.success",
    summary: `${user.name} signed in`,
    resourceType: "session",
    resourceId: issued.session.id,
    resourceLabel: user.email,
  });
  return { user, ...issued };
}

export async function permissionsFor(
  user: User,
): Promise<Record<PermissionAction, boolean>> {
  return permissionMap(await getPermissionMatrix(), user);
}

/* --------------------------------------------------------------- signup -- */

/** What `POST /auth/signup` accepts — every field re-read server-side. */
export interface SignupInput {
  accountType: AccountType;
  name: string;
  /** Already normalized by `requireEmail`; normalized again below anyway. */
  email: string;
  password: string;
  /** The frontend's mirror of `password`; the server re-checks equality. */
  confirmPassword: string;
  acceptTerms: boolean;
  /** Organization accounts only. */
  organizationName?: string;
  /** Organization accounts only; must pass the senior allowlist below. */
  role?: OrgRole;
}

/**
 * The answer a successful signup gives — and the *only* one it gives.
 *
 * `verification_pending` and nothing else: no token, no user object, no
 * permissions. Signup completion is deliberately separate from session
 * issuance (plan §8), so this shape is a security property, not a style
 * choice — a caller cannot extract a session from creating an account.
 */
export interface SignupResult {
  status: "verification_pending";
}

/** One message for a duplicate email, wherever the check fires. */
const DUPLICATE_EMAIL = "An account with this email already exists.";

/**
 * How many slug candidates we try before giving up (`acme`, `acme-2`, …).
 *
 * 1000 organizations with the same name is a plausible-but-absent edge; past
 * that the caller gets a clear 409 rather than an unbounded loop.
 */
const SLUG_ATTEMPTS = 1000;

/**
 * Avatar initials for a newly created account — and for any later rename.
 *
 * Fixture users ship with initials already (`"AM"`), but nothing on the
 * server derives them — so a signup needs this. First two words, first letter
 * of each, uppercased ("Ada Lovelace" → "AL"); a name with no letters at all
 * falls back to `"?"` rather than an empty avatar.
 *
 * Exported because a profile edit changes the display name; keeping initials
 * stale would leave the avatar disagreeing with the name beside it.
 */
export function initialsFor(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
  return letters === "" ? "?" : letters;
}

/**
 * Creates an account in the **pending** state (signup plan §5.5).
 *
 * ## What this function guarantees
 *
 * - **The role is derived, never read.** An Individual account is `member`
 *   whatever the payload says; an Organization creator gets a role from the
 *   server-side `SENIOR_ORG_ROLES` allowlist or a 400. There is no code path
 *   here that assigns a privilege from client input (plan §4).
 * - **No session is issued.** The result carries only `status`; tokens are
 *   minted by `/auth/login` after the account verifies (plan §8).
 * - **Everything is written in one transaction.** User, credential, token and
 *   (for an organization) its record land together or not at all — MongoDB's
 *   `withTransaction` *is* the atomic unit here (requires a replica set; the
 *   boot docs cover starting one). The unique `users.email` and
 *   `organizations.slug` indexes remain the cross-process backstop (plan §5.6),
 *   and a lost race surfaces as the same friendly 409 the pre-check gives.
 * - **`emailVerifiedAt` stays absent.** Absent *is* the pending state
 *   (plan §5.2); nothing in signup may mark an account verified.
 *
 * Validation order is deliberate: cheap rejections (duplicate, terms, policy)
 * run *before* `hashPassword`, which is scrypt and costs ~100ms on purpose.
 */
export async function signup(input: SignupInput): Promise<SignupResult> {
  assertPublicSignupAllowed(config.nodeEnv);
  const email = input.email.trim().toLowerCase();

  /* --- cheap checks first: hashing below is deliberately slow ----------- */

  if (await usersRepo.emailTaken(email)) {
    throw conflict(DUPLICATE_EMAIL);
  }
  if (!input.acceptTerms) {
    throw badRequest("You must accept the Terms of Service and Privacy Policy.");
  }
  if (input.password !== input.confirmPassword) {
    throw badRequest("Passwords do not match.");
  }
  const policy = checkPasswordPolicy(input.password, await getOrgSecuritySettings());
  if (!policy.ok) {
    throw badRequest(policy.message ?? "Password does not meet the policy.");
  }

  /* --- derive the shape from the account type, never from the payload ---- */

  let orgRole: OrgRole;
  let organizationName: string | undefined;

  if (input.accountType === "organization") {
    organizationName = input.organizationName?.trim();
    if (!organizationName) {
      throw badRequest('"organizationName" is required for an organization account.');
    }
    if (
      !input.role ||
      !(SENIOR_ORG_ROLES as readonly OrgRole[]).includes(input.role)
    ) {
      // The allowlist intersection from plan §6: `super_admin`, `member`,
      // `viewer` or any invented role is a 400, not a silent downgrade.
      throw badRequest(`"role" must be one of: ${SENIOR_ORG_ROLES.join(", ")}.`);
    }
    orgRole = input.role;
  } else {
    // Individual accounts own no organization. Org-only fields are rejected
    // rather than ignored, so a confused (or probing) client learns the
    // contract instead of quietly receiving a member account after asking
    // for a privileged one.
    if (input.organizationName !== undefined || input.role !== undefined) {
      throw badRequest(
        '"organizationName" and "role" are only valid for an organization account.',
      );
    }
    orgRole = "member";
  }

  /* --- create everything in one transaction ------------------------------ */

  const now = nowIso();
  const userId = newId("user");
  const organizationId = organizationName ? newId("org") : undefined;
  const passwordHash = hashPassword(input.password);

  const user: User = {
    id: userId,
    name: input.name.trim(),
    email,
    initials: initialsFor(input.name),
    orgRole,
    department: "",
    status: "active",
    lastActive: now,
    projectIds: [],
    ...(organizationName && organizationId ? { organizationId } : {}),
    // `emailVerifiedAt` deliberately absent — the pending state itself.
  };
  const credential = { passwordHash, updatedAt: now };

  // Mint the activation token *before* the write (plan §7): the raw value
  // leaves this function only through the mailer below; the store receives
  // only its SHA-256, so a datastore dump yields no usable activation link.
  const rawToken = generateVerificationToken();
  const tokenHash = hashVerificationToken(rawToken);

  // Distinct accounts can race for the same slug. The unique index is the
  // authority; retry the complete transaction with a fresh candidate when it
  // rejects a concurrent reservation. Never retry a duplicate email.
  let slugAttemptOffset = 0;
  const maxSlugRetries = 8;
  let committed = false;
  for (let slugRetry = 0; slugRetry <= maxSlugRetries && !committed; slugRetry += 1) {
    try {
      await withTransaction(async (session) => {
      // Re-check at the write. The fast path above can be stale in principle;
      // this one narrows the race to the window between this read and the
      // insert — and the unique index closes it for good (plan §5.6): a loss
      // arrives as E11000 below and becomes the same 409.
      if (await usersRepo.emailTaken(email)) {
        throw conflict(DUPLICATE_EMAIL);
      }

      let organization: Organization | undefined;
      if (organizationName && organizationId) {
        // The slug is derived here, never taken from the client (plan §6).
        // `slugCandidate` walks `acme`, `acme-2`, `acme-3`, … until one is free.
        const base = slugifyOrganization(organizationName);
        for (
          let attempt = slugAttemptOffset;
          attempt < SLUG_ATTEMPTS && !organization;
          attempt += 1
        ) {
          const slug = slugCandidate(base, attempt);
          const existing = await findOneWhere(COLLECTIONS.organizations, { slug });
          if (existing) continue;
          organization = {
            id: organizationId,
            name: organizationName,
            slug,
            createdBy: userId,
            createdAt: now,
          };
        }
        if (!organization) {
          throw conflict(
            "Could not reserve a unique organization handle. Try a different name.",
          );
        }
        await insertRecord(
          COLLECTIONS.organizations,
          organization as unknown as Record<string, unknown>,
          session,
        );
      }

      await usersRepo.insertUserWithCredential(user, credential, session);

      // The pending-verification token rides the same transaction as the
      // account: a user that exists always has a link to open, and a rejected
      // signup (duplicate, slug exhaustion) mints no orphan row, because the
      // abort unwinds every write.
      await usersRepo.insertVerificationToken(
        {
          tokenHash,
          userId,
          expiresAt: verificationTokenExpiry(new Date(now)).toISOString(),
          createdAt: now,
          // `usedAt` absent — the token is fresh; the spend sets it.
        },
        session,
      );
      });
      committed = true;
    } catch (error) {
      // A lost uniqueness race (email or slug) surfaces from the driver as
    // E11000 rather than through our pre-check. Answer with the same 409 the
    // friendly path gives — the message names the index so the right one is
    // chosen when both are unique.
    if ((error as { code?: number }).code === 11000) {
      const message = (error as Error).message;
      if (message.includes("slug")) {
        slugAttemptOffset += 1;
        if (slugRetry < maxSlugRetries) continue;
        throw conflict("Could not reserve a unique organization handle. Try a different name.");
      }
      throw conflict(DUPLICATE_EMAIL);
    }
      throw error;
    }
  }
  if (!committed) {
    throw conflict("Could not reserve a unique organization handle. Try a different name.");
  }

  // Deliver *after* the durable write: an email for an account that failed to
  // be created would be worse than no email at all. Delivery failure itself
  // (a real SMTP provider being down) leaves the account pending with no link
  // — recoverable through resend (Phase 7), never by silently verifying.
  try {
    await mailer.sendVerification(email, verificationLink(rawToken));
  } catch {
    // The account and hashed token already exist. The resend endpoint is the
    // recovery path; never log the raw verification token or email link.
    console.error("[mailer] Verification delivery failed; retry via resend.");
  }

  return { status: "verification_pending" };
}

/**
 * The activation URL the mailer sends: `APP_URL/verify-email?token=…`.
 *
 * Built here so every sender (signup now, resend in Phase 7) produces the
 * identical shape — one definition, no drift between the two emails.
 */
function verificationLink(rawToken: string): string {
  return `${config.appUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
}

/* ----------------------------------------------------------- activation -- */

/** One message for every way a link can fail — the response is no oracle. */
const INVALID_VERIFICATION_LINK =
  "This verification link is invalid or has expired.";

export interface VerifyEmailResult {
  status: "verified";
}

/**
 * Spends an activation token and marks the account verified (plan §7).
 *
 * ## The rules this enforces
 *
 * - **Single use.** The spend is a conditional update — it only matches a row
 *   whose `usedAt` is still absent — so a replay, even an immediate one,
 *   claims nothing and gets the generic failure (`false` below).
 * - **One generic failure.** Unknown, expired, already-used, or belonging to
 *   a deleted user: all four reply with `INVALID_VERIFICATION_LINK`, byte for
 *   byte. The error cannot distinguish "you typed it wrong" from "it expired",
 *   so the endpoint cannot be used to probe which addresses are registered.
 * - **No session.** The result carries only `status` (plan §8): activation
 *   flips one field; signing in is still `login()`'s job, with MFA, the
 *   session cap and the SSO refusal intact.
 * - **Idempotent on the account, not the token.** A second, *fresh* token
 *   (resend, Phase 7) arriving after verification leaves `emailVerifiedAt`
 *   untouched — first write wins, the field never regresses.
 *
 * Works whatever `REQUIRE_EMAIL_VERIFICATION` says: the flag decides whether
 * login *insists* on verification, not whether a link *works*.
 */
export async function verifyEmail(rawToken: string): Promise<VerifyEmailResult> {
  const tokenHash = hashVerificationToken(rawToken);
  const now = new Date();

  const row = await usersRepo.getVerificationToken(tokenHash);
  // `isVerificationTokenUsable` answers "expired? spent?" only; a missing
  // row (never issued) and a missing user (account deleted) join the same
  // generic refusal rather than earning a more helpful message.
  if (!row || !isVerificationTokenUsable(row, now)) {
    throw badRequest(INVALID_VERIFICATION_LINK);
  }
  const user = await usersRepo.getUserById(row.userId);
  if (!user) {
    throw badRequest(INVALID_VERIFICATION_LINK);
  }

  // Claim the token first: whoever's conditional update matches owns the
  // verification; a racing replay matches nothing and fails generically.
  const claimed = await usersRepo.spendVerificationToken(tokenHash, nowIso());
  if (!claimed) {
    throw badRequest(INVALID_VERIFICATION_LINK);
  }

  // First write wins: a fresh token arriving after verification (resend)
  // must not regress the field.
  if (user.emailVerifiedAt === undefined) {
    await usersRepo.updateUser(user.id, { emailVerifiedAt: nowIso() });
  }

  return { status: "verified" };
}

/* --------------------------------------------------------------- resend -- */

/**
 * Mints a fresh activation link for an address (plan §5.5).
 *
 * ## The response is one constant
 *
 * `{ status: "accepted" }` — returned whether the account exists, is pending,
 * is already verified, or has never existed at all. Anything else would turn
 * this endpoint into an address oracle: submit a list of emails, watch which
 * ones answer differently. Work happens **only** for an account that needs
 * it, but nothing observable — body, status, or shape — says which case ran.
 *
 * ## Supersession, not accumulation
 *
 * Every prior token for the user is **deleted** as the new one is minted, so
 * exactly one live link exists per account. That is a security property:
 * a stolen old link dies the moment the rightful owner asks for a new one,
 * and a mailbox full of expired attempts cannot confuse the user about
 * which link is current. (Deletion is safe — the row's whole purpose was
 * pointing at this account; `emailVerifiedAt` records the outcome that
 * matters, and spent rows are TTL-cleaned in Mongo regardless.)
 */
export async function resendVerification(
  emailInput: string,
): Promise<{ status: "accepted" }> {
  const email = emailInput.trim().toLowerCase();
  const user = await usersRepo.getUserByEmail(email);

  if (user && user.emailVerifiedAt === undefined) {
    const rawToken = generateVerificationToken();
    const tokenHash = hashVerificationToken(rawToken);
    const now = nowIso();

    await usersRepo.deleteVerificationTokensFor(user.id);
    await usersRepo.insertVerificationToken({
      tokenHash,
      userId: user.id,
      expiresAt: verificationTokenExpiry(new Date(now)).toISOString(),
      createdAt: now,
    });

    // After the durable write (same discipline as signup): the link goes to
    // the console only once the row exists to honour it.
    try {
      await mailer.sendVerification(user.email, verificationLink(rawToken));
    } catch {
      console.error("[mailer] Verification resend delivery failed.");
    }
  }

  return { status: "accepted" };
}

export async function changePassword(
  user: User,
  input: { currentPassword: string; newPassword: string },
  currentSessionId?: string,
): Promise<void> {
  const credential = await usersRepo.getCredential(user.id);

  if (!credential?.passwordHash) {
    throw badRequest("Password login is disabled for this account.");
  }
  if (!verifyPassword(input.currentPassword, credential.passwordHash)) {
    throw unauthenticated("Current password is incorrect.");
  }

  const policy = checkPasswordPolicy(
    input.newPassword,
    await getOrgSecuritySettings(),
  );
  if (!policy.ok) {
    throw badRequest(policy.message ?? "Password does not meet the policy.");
  }

  if (verifyPassword(input.newPassword, credential.passwordHash)) {
    throw badRequest("New password must differ from the current password.");
  }

  const passwordHash = hashPassword(input.newPassword);
  await usersRepo.setCredential(user.id, {
    passwordHash,
    updatedAt: nowIso(),
  });

  // Every other session must re-authenticate with the new password.
  await revokeOtherSessions(user.id, currentSessionId);

  const profile = await usersRepo.getSecurityProfile(user.id);
  if (profile) {
    await usersRepo.patchSecurityProfile(user.id, {
      passwordLastChangedAt: nowIso(),
    });
  }

  await audit.record({
    userId: user.id,
    action: "settings.updated",
    summary: `${user.name} changed their password`,
    resourceType: "user",
    resourceId: user.id,
    resourceLabel: user.email,
  });
}

export function maskIp(ip?: string): string | undefined {
  if (!ip) return undefined;
  const cleaned = ip.replace(/^::ffff:/, "");
  if (cleaned.includes(":")) return `${cleaned.split(":").slice(0, 4).join(":")}::`;
  const [a, b] = cleaned.split(".");
  return `${a}.${b}.***`;
}
