"use client";

import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { MfaPanel } from "@/components/security/MfaPanel";
import { useToast } from "@/components/ui/Toast";
import { authService, securityService, type MfaStatus } from "@/lib/services";
import type {
  ConnectedAccount,
  Project,
  User,
  UserSecurityProfile,
  UserSession,
} from "@/lib/types";
import { formatRelative } from "@/lib/utils";
import {
  KeyRound,
  Laptop,
  Link2,
  MonitorSmartphone,
  Pencil,
  Shield,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function ProfileSecurityView({
  user,
  projects,
  initialSecurity,
  initialSessions,
  initialAccounts,
  initialMfa,
}: {
  user: User;
  projects: Project[];
  initialSecurity: UserSecurityProfile;
  initialSessions: UserSession[];
  initialAccounts: ConnectedAccount[];
  initialMfa: MfaStatus;
}) {
  const [security, setSecurity] = useState(initialSecurity);
  const [sessions, setSessions] = useState(initialSessions);
  const [accounts, setAccounts] = useState(initialAccounts);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const { flash, toast } = useToast();
  const router = useRouter();

  // The identity card is editable, so it holds its own copy: the server
  // returns the updated user (with recomputed initials) and that response is
  // what the card renders until the next navigation re-renders the layout.
  const [profile, setProfile] = useState(user);
  const [profileEditing, setProfileEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState(user.name);
  const [emailDraft, setEmailDraft] = useState(user.email);

  const userProjects = projects.filter((p) => user.projectIds.includes(p.id));

  async function savePassword() {
    if (newPassword !== confirmPassword) {
      flash("Both new passwords must match.", "error");
      return;
    }
    setBusy(true);
    const result = await securityService.changePassword(
      currentPassword,
      newPassword,
    );
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setSecurity(await securityService.getUserSecurity());
    setPasswordOpen(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    flash("Password updated. Your other sessions were signed out.", "success");
  }

  async function revoke(sessionId: string) {
    setBusy(true);
    const result = await securityService.revokeSession(sessionId);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setSessions((list) => list.filter((s) => s.id !== sessionId));
    flash("Session revoked.", "success");
  }

  async function revokeOthers() {
    setBusy(true);
    const result = await securityService.revokeOtherSessions();
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setSessions((list) => list.filter((s) => s.current));
    flash(`Revoked ${result.removed} other session(s).`, "success");
  }

  async function disconnect(accountId: string) {
    setBusy(true);
    const result = await securityService.disconnectAccount(accountId);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setAccounts((list) => list.filter((a) => a.id !== accountId));
    flash("Account disconnected.", "info");
  }

  function startProfileEdit() {
    setNameDraft(profile.name);
    setEmailDraft(profile.email);
    setProfileEditing(true);
  }

  /**
   * Saves name and/or email.
   *
   * Validation happens before the request so a malformed value never leaves
   * the browser, and only fields that actually changed are sent — the API
   * writes an audit entry for an email change, so an idle Save must not
   * produce one. `router.refresh()` then re-runs the server layout, which is
   * where the top bar's name and initials come from.
   */
  async function saveProfile() {
    const name = nameDraft.trim();
    const email = emailDraft.trim().toLowerCase();

    if (!name) {
      flash("Name can't be empty.", "warn");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      flash("Enter a valid email address.", "warn");
      return;
    }

    const patch: { name?: string; email?: string } = {};
    if (name !== profile.name) patch.name = name;
    if (email !== profile.email) patch.email = email;
    if (Object.keys(patch).length === 0) {
      setProfileEditing(false);
      flash("Nothing to update.", "info");
      return;
    }

    setBusy(true);
    const result = await authService.updateProfile(patch);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setProfile(result);
    setProfileEditing(false);
    router.refresh();
    flash("Profile updated.", "success");
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-text">
          Profile
        </h1>
        <p className="mt-1 text-sm text-text-muted">
          Your account, security, connected apps, and active sessions.
        </p>
      </div>

      <Card className="flex flex-wrap items-center gap-4">
        <Avatar initials={profile.initials} className="size-14 text-base" />
        {profileEditing ? (
          <div className="min-w-0 flex-1 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="mb-1.5 block text-xs font-medium text-text-muted">
                  Name
                </span>
                <input
                  className="h-9 w-full rounded-[6px] border border-border-strong bg-surface px-3 text-sm text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  autoFocus
                />
              </label>
              <label className="block text-sm">
                <span className="mb-1.5 block text-xs font-medium text-text-muted">
                  Email
                </span>
                <input
                  type="email"
                  className="h-9 w-full rounded-[6px] border border-border-strong bg-surface px-3 text-sm text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
                  value={emailDraft}
                  onChange={(e) => setEmailDraft(e.target.value)}
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => setProfileEditing(false)}
              >
                Cancel
              </Button>
              <Button size="sm" disabled={busy} onClick={saveProfile}>
                Save
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold text-text">
                {profile.name}
              </h2>
              <p className="text-sm text-text-muted">{profile.email}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge tone="primary" className="capitalize">
                  {profile.orgRole.replace(/_/g, " ")}
                </Badge>
                <Badge tone="neutral">{profile.department}</Badge>
                <Badge
                  tone={profile.status === "active" ? "success" : "warning"}
                  dot
                >
                  {profile.status}
                </Badge>
              </div>
            </div>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={startProfileEdit}
            >
              <Pencil className="mr-1.5 size-3.5" strokeWidth={1.75} />
              Edit
            </Button>
          </>
        )}
      </Card>

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold text-text">Projects</h2>
        <ul className="flex flex-wrap gap-2">
          {userProjects.map((p) => (
            <li key={p.id}>
              <Badge tone="neutral">
                {p.key} · {p.name}
              </Badge>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="size-4 text-text-muted" />
          <h2 className="text-sm font-semibold text-text">Security</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <MfaPanel initial={initialMfa} />
          <div className="rounded-[8px] border border-border px-3 py-3">
            <div className="flex items-center gap-2">
              <KeyRound className="size-4 text-text-muted" />
              <span className="text-sm font-medium text-text">Password</span>
            </div>
            <p className="mt-1 text-xs text-text-muted">
              Last changed {formatRelative(security.passwordLastChangedAt)}
            </p>
            <Button
              className="mt-3"
              size="sm"
              variant="secondary"
              onClick={() => setPasswordOpen(true)}
            >
              Change password
            </Button>
          </div>
        </div>
      </Card>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Link2 className="size-4 text-text-muted" />
            <h2 className="text-sm font-semibold text-text">
              Connected accounts
            </h2>
          </div>
        </div>
        <ul className="divide-y divide-border rounded-[8px] border border-border">
          {accounts.map((account) => (
            <li
              key={account.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-3"
            >
              <div>
                <div className="text-sm font-medium text-text">
                  {account.label}
                </div>
                <div className="text-xs text-text-muted">
                  {account.email ?? account.provider} · Connected{" "}
                  {formatRelative(account.connectedAt)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Badge
                  tone={account.status === "connected" ? "success" : "warning"}
                >
                  {account.status}
                </Badge>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy}
                  onClick={() => disconnect(account.id)}
                >
                  Disconnect
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MonitorSmartphone className="size-4 text-text-muted" />
            <h2 className="text-sm font-semibold text-text">Sessions</h2>
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || sessions.filter((s) => !s.current).length === 0}
            onClick={revokeOthers}
          >
            Revoke other sessions
          </Button>
        </div>
        <ul className="space-y-2">
          {sessions.map((session) => (
            <li
              key={session.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-[8px] border border-border px-3 py-3"
            >
              <div className="flex items-start gap-3">
                <Laptop className="mt-0.5 size-4 text-text-muted" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-text">
                      {session.deviceLabel}
                    </span>
                    {session.current ? (
                      <Badge tone="primary">This device</Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs text-text-muted">
                    {session.browser} · {session.location} · {session.ipMasked}
                  </p>
                  <p className="text-xs text-text-muted">
                    Last active {formatRelative(session.lastActiveAt)}
                  </p>
                </div>
              </div>
              {!session.current ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy}
                  onClick={() => revoke(session.id)}
                >
                  Revoke
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      <Dialog
        open={passwordOpen}
        onClose={() => !busy && setPasswordOpen(false)}
        title="Change password"
        description="Changing your password signs out your other sessions."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setPasswordOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={busy || !currentPassword || !newPassword}
              onClick={savePassword}
            >
              Update password
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <PasswordInput
            label="Current password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            autoComplete="current-password"
          />
          <PasswordInput
            label="New password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
          />
          <PasswordInput
            label="Confirm new password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            {...(newPassword && confirmPassword && newPassword !== confirmPassword
              ? { error: "Both new passwords must match." }
              : {})}
          />
        </div>
      </Dialog>

      {toast}
    </div>
  );
}
