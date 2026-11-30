import type {
  ConnectedAccount,
  OrgSecuritySettings,
  SecurityPostureItem,
  User,
  UserSecurityProfile,
  UserSession,
} from "@frontend/lib/types";
import { computeSecurityPosture } from "@frontend/lib/mock/security";
import { nowIso } from "../domain/ids";
import { badRequest, conflict, notFound } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import type { AuthSession } from "../database/types";
import {
  deleteRecord,
  findAll,
  findOneWhere,
} from "../database/repositories/repo";
import { getOrgSecuritySettings, setSingleton } from "../database/repositories/appConfig";
import * as usersRepo from "../database/repositories/users";
import * as audit from "./audit";
import * as mfa from "./mfa";
import {
  listSessions as listAuthSessions,
  revokeOtherSessions as revokeOtherAuthSessions,
  revokeSessionById,
} from "./auth";

/**
 * Organization security policy and per-user security surface.
 *
 * Policy fields written here are live immediately: `sessionTimeoutMinutes` drives
 * token expiry, `maxSessionsPerUser` caps concurrent logins, and the password
 * rules are enforced by `domain/passwords` on every credential change.
 *
 * `mfaPolicy` is surfaced and audited but **not** enforced — a second factor is
 * Phase 22. Claiming enforcement here would be a security lie.
 *
 * Every function that touches the datastore is `async` since Phase 6: the
 * policy lives in the `app_config` singleton document and sessions, accounts
 * and profiles are collections.
 */

export async function getOrgSettings(): Promise<OrgSecuritySettings> {
  const settings = await getOrgSecuritySettings();
  return { ...settings, ipAllowlist: [...settings.ipAllowlist] };
}

export async function getPosture(): Promise<SecurityPostureItem[]> {
  return computeSecurityPosture(await getOrgSecuritySettings());
}

export interface OrgSecurityPatch {
  passwordMinLength?: number;
  passwordRequireUppercase?: boolean;
  passwordRequireNumber?: boolean;
  passwordRequireSymbol?: boolean;
  passwordExpiryDays?: number | null;
  mfaPolicy?: OrgSecuritySettings["mfaPolicy"];
  sessionTimeoutMinutes?: number;
  idleLockMinutes?: number;
  maxSessionsPerUser?: number;
  ssoProvider?: string;
  ssoStatus?: OrgSecuritySettings["ssoStatus"];
  ipAllowlistEnabled?: boolean;
  ipAllowlist?: string[];
  vaultRevealRequiresConfirm?: boolean;
  vaultRevealAutoHideSeconds?: number;
  loginAlertEmail?: boolean;
}

export async function updateOrgSettings(
  actor: User,
  patch: OrgSecurityPatch,
): Promise<OrgSecuritySettings> {
  const settings = await getOrgSecuritySettings();

  if (
    patch.passwordMinLength !== undefined &&
    (patch.passwordMinLength < 8 || patch.passwordMinLength > 128)
  ) {
    throw badRequest("Password minimum length must be 8–128.");
  }
  if (patch.sessionTimeoutMinutes !== undefined && patch.sessionTimeoutMinutes < 5) {
    throw badRequest("Session timeout must be at least 5 minutes.");
  }
  if (patch.maxSessionsPerUser !== undefined && patch.maxSessionsPerUser < 1) {
    throw badRequest("At least one session per user must be allowed.");
  }
  if (
    patch.vaultRevealAutoHideSeconds !== undefined &&
    (patch.vaultRevealAutoHideSeconds < 1 || patch.vaultRevealAutoHideSeconds > 300)
  ) {
    throw badRequest("Vault reveal auto-hide must be 1–300 seconds.");
  }

  // Merge onto the stored document: the write replaces the whole singleton,
  // so unpatched fields must be carried over or they would silently reset.
  const changes: OrgSecuritySettings = {
    ...settings,
    ipAllowlist: [...settings.ipAllowlist],
    ...(Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    ) as Partial<OrgSecuritySettings>),
    updatedAt: nowIso(),
    updatedById: actor.id,
  };

  await setSingleton(
    "orgSecuritySettings",
    changes as unknown as Record<string, unknown>,
  );

  await audit.record({
    userId: actor.id,
    action: "settings.updated",
    summary: `${actor.name} updated organization security policy`,
    resourceType: "security_settings",
    resourceId: "org",
    resourceLabel: changes.ssoProvider,
    metadata: { fields: Object.keys(patch).join(", ") },
  });

  return getOrgSettings();
}

/**
 * Live sign-in sessions for a member.
 *
 * Built from the real `auth_sessions` records rather than a fixture list, so
 * revoking from `/settings/profile` actually terminates a token. Device and
 * browser labels are derived from the recorded user agent — there is no
 * fabricated location data.
 */
export async function listSessions(
  userId: string,
  currentSessionId?: string,
): Promise<UserSession[]> {
  const sessions = await listAuthSessions(userId);
  return sessions.map((session) =>
    describeSession(session, session.id === currentSessionId),
  );
}

/**
 * Projects an auth record into the shape `/settings/profile` renders.
 *
 * `current` is computed by the caller (it knows which token is in use) rather
 * than stored, so it can never go stale.
 */
export function describeSession(session: AuthSession, current = false): UserSession {
  const agent = session.userAgent ?? "";
  const browser = /edg/i.test(agent)
    ? "Edge"
    : /chrome|crios/i.test(agent)
      ? "Chrome"
      : /firefox|fxios/i.test(agent)
        ? "Firefox"
        : /safari/i.test(agent)
          ? "Safari"
          : "Unknown browser";

  const platform = /windows/i.test(agent)
    ? "Windows"
    : /mac os|macintosh/i.test(agent)
      ? "macOS"
      : /android/i.test(agent)
        ? "Android"
        : /iphone|ipad|ios/i.test(agent)
          ? "iOS"
          : /linux/i.test(agent)
            ? "Linux"
            : "Unknown device";

  return {
    id: session.id,
    userId: session.userId,
    deviceLabel: `${platform} · Session`,
    browser,
    location: session.ipMasked ?? "Unknown location",
    ipMasked: session.ipMasked ?? "Unknown",
    lastActiveAt: session.lastSeenAt,
    createdAt: session.createdAt,
    current,
  };
}

export async function revokeSession(
  userId: string,
  sessionId: string,
): Promise<void> {
  const sessions = await listAuthSessions(userId);
  const exists = sessions.some((entry) => entry.id === sessionId);
  if (!exists) throw notFound("Session not found.");
  await revokeSessionById(userId, sessionId);
}

export async function revokeOtherSessions(
  userId: string,
  keepSessionId?: string,
): Promise<{ removed: number }> {
  const sessions = await listAuthSessions(userId);
  const before = sessions.filter((entry) => entry.id !== keepSessionId);
  await revokeOtherAuthSessions(userId, keepSessionId);
  return { removed: before.length };
}

export async function listConnectedAccounts(
  userId: string,
): Promise<ConnectedAccount[]> {
  return findAll<ConnectedAccount>(COLLECTIONS.connectedAccounts, { userId });
}

export async function disconnectAccount(
  actor: User,
  accountId: string,
): Promise<void> {
  const account = await findOneWhere<ConnectedAccount>(
    COLLECTIONS.connectedAccounts,
    { id: accountId },
  );
  if (!account) throw notFound("Connected account not found.");
  if (account.userId !== actor.id) {
    throw conflict("You can only disconnect your own accounts.");
  }

  await deleteRecord(COLLECTIONS.connectedAccounts, accountId);
}

/**
 * The `/settings/profile` security panel.
 *
 * Since Phase 22 the MFA flag is **derived from the real enrolment** rather than
 * being an independent boolean, so the panel cannot drift out of step with what
 * sign-in actually enforces.
 */
export async function getUserSecurity(
  user: User,
): Promise<UserSecurityProfile> {
  const status = await mfaStatus(user);
  const profile = await usersRepo.getSecurityProfile(user.id);
  return {
    userId: user.id,
    mfaEnabled: status.enabled,
    mfaMethod: status.enabled ? "authenticator" : undefined,
    passwordLastChangedAt:
      (profile?.passwordLastChangedAt as string | undefined) ?? nowIso(),
    recoveryCodesRemaining: status.recoveryCodesRemaining,
  };
}

/** Live MFA status for one member, including the low-codes warning. */
export function mfaStatus(user: User) {
  return mfa.statusFor(user);
}
