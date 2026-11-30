"use client";

import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { useToast } from "@/components/ui/Toast";
import { roleService, userService } from "@/lib/services";
import type { OrgRole, User } from "@/lib/types";
import { formatRelative } from "@/lib/utils";
import { Shield, UserPlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

const ORG_ROLES: OrgRole[] = [
  "admin",
  "project_manager",
  "team_lead",
  "member",
  "viewer",
];

function roleLabel(role: OrgRole) {
  return role.replace(/_/g, " ");
}

export function TeamView({
  initialUsers,
  currentUserId,
  canManage,
}: {
  initialUsers: User[];
  currentUserId: string;
  canManage: boolean;
}) {
  const [users, setUsers] = useState(initialUsers);
  const [editUser, setEditUser] = useState<User | null>(null);
  const [nextRole, setNextRole] = useState<OrgRole>("member");
  const [busy, setBusy] = useState(false);
  const { flash, toast } = useToast();

  async function saveRole() {
    if (!editUser) return;
    setBusy(true);
    const result = await userService.updateOrgRole(editUser.id, nextRole);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setUsers((list) =>
      list.map((u) => (u.id === result.id ? { ...result } : u)),
    );
    setEditUser(null);
    flash(`Role updated to ${roleLabel(nextRole)}.`, "success");
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-text">
            Team
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            Organization members across WorkSphere. Role changes are enforced
            on every request.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/settings/roles">
            <Button variant="secondary" leftIcon={<Shield className="size-3.5" />}>
              Roles & permissions
            </Button>
          </Link>
          {canManage ? (
            <Button leftIcon={<UserPlus className="size-3.5" />} disabled>
              Invite user
            </Button>
          ) : null}
        </div>
      </div>

      <Card padding={false}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-surface-subtle text-xs uppercase tracking-wide text-text-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Member</th>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Department</th>
                <th className="px-4 py-2.5 font-medium">Projects</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Last active</th>
                <th className="px-4 py-2.5 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {users.map((user) => (
                <tr key={user.id} className="hover:bg-canvas/70">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <Avatar initials={user.initials} />
                      <div>
                        <div className="font-medium text-text">
                          {user.name}
                          {user.id === currentUserId ? (
                            <span className="ml-1 text-xs text-text-muted">
                              (you)
                            </span>
                          ) : null}
                        </div>
                        <div className="text-xs text-text-muted">
                          {user.email}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 capitalize text-text-secondary">
                    {roleLabel(user.orgRole)}
                  </td>
                  <td className="px-4 py-3 text-text-secondary">
                    {user.department}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-text-secondary">
                    {user.projectIds.length}
                  </td>
                  <td className="px-4 py-3">
                    <Badge
                      tone={user.status === "active" ? "success" : "warning"}
                      dot
                    >
                      {user.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-text-muted">
                    {formatRelative(user.lastActive)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!canManage}
                        onClick={() => {
                          setEditUser(user);
                          setNextRole(user.orgRole);
                        }}
                      >
                        Edit role
                      </Button>
                      <Link
                        href={`/settings/roles?role=${roleService.roleIdForOrgRole(user.orgRole)}`}
                      >
                        <Button size="sm" variant="ghost">
                          Permissions
                        </Button>
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Dialog
        open={Boolean(editUser)}
        onClose={() => !busy && setEditUser(null)}
        title="Edit organization role"
        description={
          editUser
            ? `Change ${editUser.name}'s org role. Maps to the permissions matrix.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setEditUser(null)}
            >
              Cancel
            </Button>
            <Button disabled={busy} onClick={saveRole}>
              {busy ? "Saving…" : "Save role"}
            </Button>
          </>
        }
      >
        <label className="block text-xs font-medium text-text-secondary">
          Role
          <select
            className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm capitalize"
            value={nextRole}
            onChange={(e) => setNextRole(e.target.value as OrgRole)}
          >
            {ORG_ROLES.map((role) => (
              <option key={role} value={role}>
                {roleLabel(role)}
              </option>
            ))}
          </select>
        </label>
      </Dialog>

      {toast}
    </div>
  );
}
