import { api, attempt, ensureSession } from "@/lib/api/http";
import type {
  ConnectedAccount,
  MfaPolicy,
  OrgSecuritySettings,
  SecurityPostureItem,
  UserSecurityProfile,
  UserSession,
} from "@/lib/types";

/**
 * Security settings and the caller's own security surface.
 *
 * `/settings/security` (organization policy) and `/settings/profile` (personal)
 * map onto this one service, matching how the screens are organised. Methods
 * that take a `userId` ignore it — sessions, connected accounts and the MFA
 * profile are per-caller and the API exposes no route for anyone else's.
 */

/** Mirrors the API's `/security/mfa` response. */
export interface MfaStatus {
  enabled: boolean;
  enrolledAt?: string;
  lastUsedAt?: string;
  recoveryCodesRemaining: number;
  lowOnCodes: boolean;
  policy: MfaPolicy;
}

export const securityService = {
  /* --------------------------------------------- organization policy ---- */

  async getOrgSettings(): Promise<OrgSecuritySettings> {
    await ensureSession();
    return api.get<OrgSecuritySettings>("/security/settings");
  },

  async getPosture(): Promise<SecurityPostureItem[]> {
    await ensureSession();
    return api.get<SecurityPostureItem[]>("/security/posture");
  },

  updateOrgSettings: (
    patch: Partial<
      Omit<OrgSecuritySettings, "updatedAt" | "updatedById" | "ipAllowlist">
    > & { ipAllowlist?: string[] },
  ) => attempt(() => api.patch<OrgSecuritySettings>("/security/settings", patch)),

  /* ------------------------------------------------------ own sessions ---- */

  async listSessions(): Promise<UserSession[]> {
    await ensureSession();
    return api.get<UserSession[]>("/security/sessions");
  },

  revokeSession: (sessionId: string) =>
    attempt(() => api.delete<{ ok: true }>(`/security/sessions/${sessionId}`)),

  async revokeOtherSessions(): Promise<
    { ok: true; removed: number } | { error: string }
  > {
    const result = await attempt(() =>
      api.post<{ removed: number }>("/security/sessions/revoke-others"),
    );
    return "error" in result ? result : { ok: true, removed: result.removed };
  },

  async listConnectedAccounts(): Promise<ConnectedAccount[]> {
    await ensureSession();
    return api.get<ConnectedAccount[]>("/security/accounts");
  },

  disconnectAccount: (accountId: string) =>
    attempt(() => api.delete<{ ok: true }>(`/security/accounts/${accountId}`)),

  async getUserSecurity(): Promise<UserSecurityProfile> {
    await ensureSession();
    return api.get<UserSecurityProfile>("/security/profile");
  },

  /* ------------------------------------- multi-factor (enforced server-side) -- */

  /** Live enrolment status, including the low-on-codes warning. */
  async getMfaStatus(): Promise<MfaStatus> {
    await ensureSession();
    return api.get<MfaStatus>("/security/mfa");
  },

  /**
   * Step 1 of enrolment: the API mints a shared secret and an `otpauth://` URL.
   *
   * Nothing is enforced yet — the member must confirm with a live code, which is
   * how we know their authenticator app actually works.
   */
  async beginMfaEnrolment(): Promise<{ secret: string; provisioningUrl: string }> {
    await ensureSession();
    return api.post<{ secret: string; provisioningUrl: string }>("/security/mfa/enroll");
  },

  /** Step 2: prove the app works. Recovery codes are returned exactly once. */
  confirmMfa: (code: string) =>
    attempt(() =>
      api.post<{ recoveryCodes: string[] }>("/security/mfa/confirm", { code }),
    ),

  /** Turns MFA off. Requires a current code so a hijacked session cannot. */
  disableMfa: (code: string) =>
    attempt(() => api.post<{ ok: true }>("/security/mfa/disable", { code })),

  /** Issues a fresh set of recovery codes, invalidating the previous ones. */
  regenerateRecoveryCodes: (code: string) =>
    attempt(() =>
      api.post<{ recoveryCodes: string[] }>("/security/mfa/recovery-codes", { code }),
    ),

  /* --------------------------------------------------------- passwords ---- */

  /**
   * Re-reads the profile after a password change.
   *
   * `changePassword` is the real endpoint and already revokes every other
   * session server-side, so this only refreshes the displayed timestamp.
   */
  async markPasswordChanged(): Promise<UserSecurityProfile> {
    await ensureSession();
    return api.get<UserSecurityProfile>("/security/profile");
  },

  /** Changes the password; the API invalidates all other sessions on success. */
  changePassword: (currentPassword: string, newPassword: string) =>
    attempt(() =>
      api.post<{ ok: true }>("/auth/change-password", { currentPassword, newPassword }),
    ),
};