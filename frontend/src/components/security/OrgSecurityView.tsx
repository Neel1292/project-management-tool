"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { securityService } from "@/lib/services";
import type {
  MfaPolicy,
  OrgSecuritySettings,
  SecurityPostureItem,
  SsoProviderStatus,
} from "@/lib/types";
import { formatRelative } from "@/lib/utils";
import {
  AlertTriangle,
  CheckCircle2,
  Shield,
  ShieldAlert,
} from "lucide-react";
import { useMemo, useState } from "react";

type Permissions = { canManage: boolean };

function postureTone(status: SecurityPostureItem["status"]) {
  if (status === "pass") return "success" as const;
  if (status === "warn") return "warning" as const;
  return "danger" as const;
}

function PostureIcon({ status }: { status: SecurityPostureItem["status"] }) {
  if (status === "pass")
    return <CheckCircle2 className="size-4 text-success" />;
  if (status === "warn")
    return <AlertTriangle className="size-4 text-warning" />;
  return <ShieldAlert className="size-4 text-danger" />;
}

export function OrgSecurityView({
  initialSettings,
  initialPosture,
  permissions,
}: {
  initialSettings: OrgSecuritySettings;
  initialPosture: SecurityPostureItem[];
  permissions: Permissions;
}) {
  const [settings, setSettings] = useState(initialSettings);
  const [posture, setPosture] = useState(initialPosture);
  const [ipText, setIpText] = useState(initialSettings.ipAllowlist.join("\n"));
  const [busy, setBusy] = useState(false);
  const { flash, toast } = useToast();

  const score = useMemo(() => {
    const pass = posture.filter((p) => p.status === "pass").length;
    return Math.round((pass / Math.max(posture.length, 1)) * 100);
  }, [posture]);

  async function save(patch: Partial<OrgSecuritySettings>) {
    if (!permissions.canManage) return;
    setBusy(true);
    const result = await securityService.updateOrgSettings(patch);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setSettings(result);
    setIpText(result.ipAllowlist.join("\n"));
    const nextPosture = await securityService.getPosture();
    setPosture(nextPosture);
    flash("Security settings saved.", "success");
  }

  if (!permissions.canManage && !settings) {
    return (
      <EmptyState
        title="Security unavailable"
        description="You do not have permission to view organization security settings."
      />
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-text">
          Security
        </h1>
        <p className="mt-1 text-sm text-text-muted">
          Organization hardening controls for passwords, MFA, sessions, SSO, and
          vault reveal.
        </p>
      </div>

      <div className="rounded-[8px] border border-warning/30 bg-warning-bg px-3 py-2 text-xs text-warning">
        Password rules, session limits, and MFA policy are enforced at sign-in
        and on every password change. SSO and the IP allowlist are stored as
        policy but not enforced yet.
      </div>

      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="inline-flex size-12 items-center justify-center rounded-[10px] border border-border bg-surface-subtle">
            <Shield className="size-6 text-primary" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-text">Security posture</h2>
            <p className="text-xs text-text-muted">
              Updated {formatRelative(settings.updatedAt)}
            </p>
          </div>
        </div>
        <div className="text-right">
          <div className="text-2xl font-semibold tabular-nums text-text">
            {score}%
          </div>
          <div className="text-xs text-text-muted">controls passing</div>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {posture.map((item) => (
          <Card key={item.id} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <PostureIcon status={item.status} />
                <h3 className="text-sm font-semibold text-text">{item.label}</h3>
              </div>
              <Badge tone={postureTone(item.status)}>{item.status}</Badge>
            </div>
            <p className="text-xs text-text-muted">{item.detail}</p>
          </Card>
        ))}
      </div>

      <Card className="space-y-4">
        <h2 className="text-sm font-semibold text-text">Password policy</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-medium text-text-secondary">
            Minimum length
            <Input
              type="number"
              className="mt-1.5"
              min={8}
              max={128}
              value={settings.passwordMinLength}
              disabled={!permissions.canManage || busy}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  passwordMinLength: Number(e.target.value),
                }))
              }
            />
          </label>
          <label className="text-xs font-medium text-text-secondary">
            Password expiry (days)
            <Input
              type="number"
              className="mt-1.5"
              min={0}
              value={settings.passwordExpiryDays ?? 0}
              disabled={!permissions.canManage || busy}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  passwordExpiryDays: Number(e.target.value) || null,
                }))
              }
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-4 text-sm text-text-secondary">
          {(
            [
              ["passwordRequireUppercase", "Require uppercase"],
              ["passwordRequireNumber", "Require number"],
              ["passwordRequireSymbol", "Require symbol"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 rounded border-border-strong"
                checked={settings[key]}
                disabled={!permissions.canManage || busy}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, [key]: e.target.checked }))
                }
              />
              {label}
            </label>
          ))}
        </div>
        {permissions.canManage ? (
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              save({
                passwordMinLength: settings.passwordMinLength,
                passwordExpiryDays: settings.passwordExpiryDays,
                passwordRequireUppercase: settings.passwordRequireUppercase,
                passwordRequireNumber: settings.passwordRequireNumber,
                passwordRequireSymbol: settings.passwordRequireSymbol,
              })
            }
          >
            Save password policy
          </Button>
        ) : null}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold text-text">MFA & sessions</h2>
          <label className="block text-xs font-medium text-text-secondary">
            MFA policy
            <select
              className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm"
              value={settings.mfaPolicy}
              disabled={!permissions.canManage || busy}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  mfaPolicy: e.target.value as MfaPolicy,
                }))
              }
            >
              <option value="off">Off</option>
              <option value="optional">Optional</option>
              <option value="required">Required</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-medium text-text-secondary">
              Session timeout (min)
              <Input
                type="number"
                className="mt-1.5"
                value={settings.sessionTimeoutMinutes}
                disabled={!permissions.canManage || busy}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    sessionTimeoutMinutes: Number(e.target.value),
                  }))
                }
              />
            </label>
            <label className="text-xs font-medium text-text-secondary">
              Idle lock (min)
              <Input
                type="number"
                className="mt-1.5"
                value={settings.idleLockMinutes}
                disabled={!permissions.canManage || busy}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    idleLockMinutes: Number(e.target.value),
                  }))
                }
              />
            </label>
          </div>
          <label className="text-xs font-medium text-text-secondary">
            Max sessions per user
            <Input
              type="number"
              className="mt-1.5"
              value={settings.maxSessionsPerUser}
              disabled={!permissions.canManage || busy}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  maxSessionsPerUser: Number(e.target.value),
                }))
              }
            />
          </label>
          <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              className="size-4 rounded border-border-strong"
              checked={settings.loginAlertEmail}
              disabled={!permissions.canManage || busy}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  loginAlertEmail: e.target.checked,
                }))
              }
            />
            Email on new login
          </label>
          {permissions.canManage ? (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                save({
                  mfaPolicy: settings.mfaPolicy,
                  sessionTimeoutMinutes: settings.sessionTimeoutMinutes,
                  idleLockMinutes: settings.idleLockMinutes,
                  maxSessionsPerUser: settings.maxSessionsPerUser,
                  loginAlertEmail: settings.loginAlertEmail,
                })
              }
            >
              Save MFA & sessions
            </Button>
          ) : null}
        </Card>

        <Card className="space-y-3">
          <h2 className="text-sm font-semibold text-text">SSO</h2>
          <p className="text-sm text-text-secondary">
            Provider:{" "}
            <span className="font-medium text-text">{settings.ssoProvider}</span>
          </p>
          <label className="block text-xs font-medium text-text-secondary">
            Status
            <select
              className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm"
              value={settings.ssoStatus}
              disabled={!permissions.canManage || busy}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  ssoStatus: e.target.value as SsoProviderStatus,
                }))
              }
            >
              <option value="available">Available</option>
              <option value="configured">Configured</option>
              <option value="enforced">Enforced</option>
            </select>
          </label>
          <p className="text-xs text-text-muted">
            SSO sign-in remains a UI placeholder on the login page until backend
            IdP wiring.
          </p>
          {permissions.canManage ? (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => save({ ssoStatus: settings.ssoStatus })}
            >
              Save SSO status
            </Button>
          ) : null}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold text-text">IP allowlist</h2>
          <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              className="size-4 rounded border-border-strong"
              checked={settings.ipAllowlistEnabled}
              disabled={!permissions.canManage || busy}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  ipAllowlistEnabled: e.target.checked,
                }))
              }
            />
            Enforce allowlist
          </label>
          <textarea
            className="min-h-[100px] w-full rounded-[6px] border border-border-strong bg-surface px-2.5 py-2 font-mono text-xs"
            value={ipText}
            disabled={!permissions.canManage || busy}
            onChange={(e) => setIpText(e.target.value)}
            placeholder="203.0.113.0/24"
          />
          {permissions.canManage ? (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                save({
                  ipAllowlistEnabled: settings.ipAllowlistEnabled,
                  ipAllowlist: ipText
                    .split("\n")
                    .map((l) => l.trim())
                    .filter(Boolean),
                })
              }
            >
              Save allowlist
            </Button>
          ) : null}
        </Card>

        <Card className="space-y-3">
          <h2 className="text-sm font-semibold text-text">Vault safeguards</h2>
          <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              className="size-4 rounded border-border-strong"
              checked={settings.vaultRevealRequiresConfirm}
              disabled={!permissions.canManage || busy}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  vaultRevealRequiresConfirm: e.target.checked,
                }))
              }
            />
            Require confirmation before reveal
          </label>
          <label className="block text-xs font-medium text-text-secondary">
            Auto-hide after (seconds)
            <Input
              type="number"
              className="mt-1.5"
              min={5}
              max={60}
              value={settings.vaultRevealAutoHideSeconds}
              disabled={!permissions.canManage || busy}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  vaultRevealAutoHideSeconds: Number(e.target.value),
                }))
              }
            />
          </label>
          <p className="text-xs text-text-muted">
            Aligns with Vault UI: no localStorage of plaintext; Phase 22 adds
            real encryption.
          </p>
          {permissions.canManage ? (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                save({
                  vaultRevealRequiresConfirm:
                    settings.vaultRevealRequiresConfirm,
                  vaultRevealAutoHideSeconds:
                    settings.vaultRevealAutoHideSeconds,
                })
              }
            >
              Save vault safeguards
            </Button>
          ) : null}
        </Card>
      </div>

      {toast}
    </div>
  );
}
