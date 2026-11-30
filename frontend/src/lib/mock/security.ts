import type {
  ConnectedAccount,
  OrgSecuritySettings,
  SecurityPostureItem,
  UserSecurityProfile,
  UserSession,
} from "@/lib/types";
import { currentUserId } from "@/lib/mock/data";

export const orgSecuritySettings: OrgSecuritySettings = {
  passwordMinLength: 12,
  passwordRequireUppercase: true,
  passwordRequireNumber: true,
  passwordRequireSymbol: true,
  passwordExpiryDays: 90,
  mfaPolicy: "optional",
  sessionTimeoutMinutes: 480,
  idleLockMinutes: 30,
  maxSessionsPerUser: 5,
  ssoProvider: "Okta (WorkSphere)",
  ssoStatus: "configured",
  ipAllowlistEnabled: false,
  ipAllowlist: ["203.0.113.0/24", "198.51.100.10"],
  vaultRevealRequiresConfirm: true,
  vaultRevealAutoHideSeconds: 10,
  loginAlertEmail: true,
  updatedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
  updatedById: "user-5",
};

export function computeSecurityPosture(
  settings: OrgSecuritySettings,
): SecurityPostureItem[] {
  return [
    {
      id: "mfa",
      label: "MFA policy",
      status:
        settings.mfaPolicy === "required"
          ? "pass"
          : settings.mfaPolicy === "optional"
            ? "warn"
            : "fail",
      detail:
        settings.mfaPolicy === "required"
          ? "MFA is required for all members."
          : settings.mfaPolicy === "optional"
            ? "MFA is optional; consider requiring it for admins."
            : "MFA is disabled.",
    },
    {
      id: "password",
      label: "Password strength",
      status:
        settings.passwordMinLength >= 12 &&
        settings.passwordRequireUppercase &&
        settings.passwordRequireNumber
          ? "pass"
          : "warn",
      detail: `Minimum ${settings.passwordMinLength} characters with complexity rules.`,
    },
    {
      id: "sso",
      label: "SSO",
      status:
        settings.ssoStatus === "enforced"
          ? "pass"
          : settings.ssoStatus === "configured"
            ? "warn"
            : "fail",
      detail:
        settings.ssoStatus === "enforced"
          ? `${settings.ssoProvider} is enforced.`
          : settings.ssoStatus === "configured"
            ? `${settings.ssoProvider} is configured but not enforced.`
            : "No SSO provider configured.",
    },
    {
      id: "sessions",
      label: "Session controls",
      status:
        settings.sessionTimeoutMinutes <= 480 && settings.idleLockMinutes <= 60
          ? "pass"
          : "warn",
      detail: `Timeout ${settings.sessionTimeoutMinutes}m · Idle lock ${settings.idleLockMinutes}m.`,
    },
    {
      id: "vault",
      label: "Vault reveal safeguards",
      status:
        settings.vaultRevealRequiresConfirm &&
        settings.vaultRevealAutoHideSeconds <= 15
          ? "pass"
          : "warn",
      detail: settings.vaultRevealRequiresConfirm
        ? `Confirm + auto-hide ${settings.vaultRevealAutoHideSeconds}s.`
        : "Reveal confirmation is off.",
    },
    {
      id: "ip",
      label: "IP allowlist",
      status: settings.ipAllowlistEnabled ? "pass" : "warn",
      detail: settings.ipAllowlistEnabled
        ? `${settings.ipAllowlist.length} range(s) enforced.`
        : "IP allowlist is disabled.",
    },
  ];
}

export const userSessions: UserSession[] = [
  {
    id: "sess-1",
    userId: currentUserId,
    deviceLabel: "Windows · Desktop",
    browser: "Chrome 131",
    location: "Bengaluru, IN",
    ipMasked: "203.0.113.***",
    lastActiveAt: new Date().toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
    current: true,
  },
  {
    id: "sess-2",
    userId: currentUserId,
    deviceLabel: "macOS · Laptop",
    browser: "Safari 18",
    location: "Bengaluru, IN",
    ipMasked: "203.0.113.***",
    lastActiveAt: new Date(Date.now() - 3600000 * 6).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 10).toISOString(),
    current: false,
  },
  {
    id: "sess-3",
    userId: currentUserId,
    deviceLabel: "iOS · iPhone",
    browser: "Mobile Safari",
    location: "Mumbai, IN",
    ipMasked: "198.51.100.***",
    lastActiveAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 14).toISOString(),
    current: false,
  },
];

export const connectedAccounts: ConnectedAccount[] = [
  {
    id: "ca-1",
    userId: currentUserId,
    provider: "google",
    label: "Google Workspace",
    email: "alex.morgan@worksphere.io",
    connectedAt: new Date(Date.now() - 86400000 * 40).toISOString(),
    status: "connected",
  },
  {
    id: "ca-2",
    userId: currentUserId,
    provider: "github",
    label: "GitHub",
    email: "alex-morgan",
    connectedAt: new Date(Date.now() - 86400000 * 20).toISOString(),
    status: "connected",
  },
  {
    id: "ca-3",
    userId: currentUserId,
    provider: "okta",
    label: "Okta SSO",
    connectedAt: new Date(Date.now() - 86400000 * 12).toISOString(),
    status: "expired",
  },
];

export const userSecurityProfile: UserSecurityProfile = {
  userId: currentUserId,
  mfaEnabled: true,
  mfaMethod: "authenticator",
  passwordLastChangedAt: new Date(Date.now() - 86400000 * 45).toISOString(),
  recoveryCodesRemaining: 6,
};
