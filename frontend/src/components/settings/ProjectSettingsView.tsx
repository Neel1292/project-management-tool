"use client";

import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { useToast } from "@/components/ui/Toast";
import { roleService, projectService } from "@/lib/services";
import type {
  PermissionAction,
  PermissionGrant,
  ProjectRoleAssignment,
  RoleDefinition,
  RoleId,
  User,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { Shield, Trash2, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

type Permissions = {
  canManage: boolean;
};

const PROJECT_ROLE_OPTIONS: RoleId[] = [
  "project_manager",
  "team_lead",
  "developer",
  "designer",
  "qa",
  "viewer",
  "custom_security_auditor",
];

export function ProjectSettingsView({
  projectId,
  projectName,
  members,
  orgUsers,
  roles,
  initialAssignments,
  sampleActions,
  permissions,
}: {
  projectId: string;
  projectName: string;
  members: User[];
  /**
   * Every user in the organization, not just current members.
   *
   * Membership is added from here rather than at project creation, so the Add
   * dialog needs the full pool to offer. Callers should already have excluded
   * anyone who cannot be added (e.g. disabled accounts).
   */
  orgUsers: User[];
  roles: RoleDefinition[];
  initialAssignments: ProjectRoleAssignment[];
  sampleActions: PermissionAction[];
  permissions: Permissions;
}) {
  const [assignments, setAssignments] = useState(initialAssignments);
  const [editUserId, setEditUserId] = useState<string | null>(null);
  const [nextRole, setNextRole] = useState<RoleId>("developer");
  const [overrideUserId, setOverrideUserId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addUserId, setAddUserId] = useState("");
  const [addRole, setAddRole] = useState<RoleId>("developer");
  const [removeUserId, setRemoveUserId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { flash, toast } = useToast();
  const router = useRouter();

  const roleMap = useMemo(
    () => Object.fromEntries(roles.map((r) => [r.id, r])),
    [roles],
  );

  const assignmentMap = useMemo(
    () => Object.fromEntries(assignments.map((a) => [a.userId, a])),
    [assignments],
  );

  async function saveRole() {
    if (!editUserId) return;
    setBusy(true);
    const result = await roleService.setProjectRole({
      projectId,
      userId: editUserId,
      roleId: nextRole,
    });
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setAssignments((list) => {
      const others = list.filter((a) => a.userId !== result.userId);
      return [...others, result];
    });
    setEditUserId(null);
    flash("Project role updated.", "success");
  }

  async function cycleOverride(action: PermissionAction) {
    if (!overrideUserId) return;
    const current = assignmentMap[overrideUserId]?.overrides?.[action];
    const next: PermissionGrant | null =
      current === "allow"
        ? "deny"
        : current === "deny"
          ? null
          : "allow";
    setBusy(true);
    const result = await roleService.setProjectOverride({
      projectId,
      userId: overrideUserId,
      action,
      grant: next,
    });
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setAssignments((list) => {
      const others = list.filter((a) => a.userId !== result.userId);
      return [...others, result];
    });
    flash(
      next
        ? `Override ${action} → ${next}`
        : `Cleared override for ${action} (inherit)`,
      "success",
    );
  }

  const overrideAssignment = overrideUserId
    ? assignmentMap[overrideUserId]
    : null;

  const memberIds = useMemo(
    () => new Set(members.map((m) => m.id)),
    [members],
  );

  /** Everyone in the org who is not already on this project. */
  const addableUsers = useMemo(
    () =>
      orgUsers
        .filter((u) => !memberIds.has(u.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [orgUsers, memberIds],
  );

  const removeCandidate = removeUserId
    ? members.find((m) => m.id === removeUserId) ?? null
    : null;

  /**
   * Adds a member and assigns their project role in one action.
   *
   * `setProjectRole` already pushes the user into `member.memberIds`, so adding
   * and assigning separately would be two round trips for one intent. It is
   * only called when a role is chosen, because a member with no assignment is a
   * legitimate state the API also supports.
   */
  async function addMember() {
    if (!addUserId) return;
    setBusy(true);

    if (addRole) {
      const result = await roleService.setProjectRole({
        projectId,
        userId: addUserId,
        roleId: addRole,
      });
      if ("error" in result) {
        setBusy(false);
        flash(result.error, "error");
        return;
      }
      setAssignments((list) => {
        const others = list.filter((a) => a.userId !== result.userId);
        return [...others, result];
      });
    } else {
      const result = await projectService.addMember(projectId, addUserId);
      if ("error" in result) {
        setBusy(false);
        flash(result.error, "error");
        return;
      }
    }

    setBusy(false);
    setAddOpen(false);
    setAddUserId("");
    flash("Member added to project.", "success");
    router.refresh();
  }

  async function removeMember() {
    if (!removeUserId) return;
    setBusy(true);
    const result = await projectService.removeMember(projectId, removeUserId);
    setBusy(false);

    if ("error" in result) {
      flash(result.error, "error");
      return;
    }

    // The role assignment is removed server-side with the membership, so the
    // local copy must go too or the row keeps showing a stale role.
    setAssignments((list) => list.filter((a) => a.userId !== removeUserId));
    setRemoveUserId(null);
    flash("Member removed from project.", "success");
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-text">
          Project settings
        </h1>
        <p className="mt-1 text-sm text-text-muted">
          Member roles and permission overrides for {projectName}.
        </p>
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="size-4 text-text-muted" />
            <h2 className="text-sm font-semibold text-text">Member roles</h2>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone="neutral">
              {members.length} member{members.length === 1 ? "" : "s"}
            </Badge>
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<UserPlus className="size-3.5" />}
              disabled={!permissions.canManage || addableUsers.length === 0}
              onClick={() => {
                setAddUserId("");
                setAddOpen(true);
              }}
            >
              Add member
            </Button>
          </div>
        </div>

        {members.length === 0 ? (
          <EmptyState
            title="No members"
            description="Add people from your organization to give them access to this project."
          />
        ) : (
          <ul className="mt-4 divide-y divide-border rounded-[8px] border border-border">
            {members.map((user) => {
              const assignment = assignmentMap[user.id];
              const role = assignment
                ? roleMap[assignment.roleId]
                : undefined;
              const overrideCount = assignment?.overrides
                ? Object.keys(assignment.overrides).length
                : 0;
              return (
                <li
                  key={user.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3 py-3"
                >
                  <div className="flex items-center gap-2.5">
                    <Avatar initials={user.initials} />
                    <div>
                      <div className="text-sm font-medium text-text">
                        {user.name}
                      </div>
                      <div className="text-xs text-text-muted">
                        Org: {user.orgRole.replace(/_/g, " ")}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={role ? "primary" : "warning"}>
                      {role?.name ?? "Unassigned"}
                    </Badge>
                    {overrideCount > 0 ? (
                      <Badge tone="warning">
                        {overrideCount} override
                        {overrideCount === 1 ? "" : "s"}
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Inherits role</Badge>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!permissions.canManage}
                      onClick={() => {
                        setEditUserId(user.id);
                        setNextRole(assignment?.roleId ?? "developer");
                      }}
                    >
                      Change role
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!assignment || !permissions.canManage}
                      onClick={() => setOverrideUserId(user.id)}
                    >
                      Overrides
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!permissions.canManage}
                      onClick={() => setRemoveUserId(user.id)}
                      aria-label={`Remove ${user.name} from project`}
                      title={`Remove ${user.name} from project`}
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.75} />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Dialog
        open={addOpen}
        onClose={() => !busy && setAddOpen(false)}
        title="Add member to project"
        description="Pick someone from your organization and give them a project role."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setAddOpen(false)}
            >
              Cancel
            </Button>
            <Button disabled={busy || !addUserId} onClick={addMember}>
              {busy ? "Adding…" : "Add member"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="block text-xs font-medium text-text-secondary">
            Organization member
            <select
              className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm"
              value={addUserId}
              onChange={(e) => setAddUserId(e.target.value)}
            >
              <option value="">Select a person…</option>
              {addableUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email})
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-medium text-text-secondary">
            Project role
            <select
              className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm"
              value={addRole}
              onChange={(e) => setAddRole(e.target.value as RoleId)}
            >
              {PROJECT_ROLE_OPTIONS.map((id) => (
                <option key={id} value={id}>
                  {roleMap[id]?.name ?? id}
                </option>
              ))}
            </select>
            <span className="mt-1.5 block text-xs font-normal text-text-muted">
              This is per project. Someone who is a developer in the organization
              can be a team lead on this project only.
            </span>
          </label>
        </div>
      </Dialog>

      <Dialog
        open={Boolean(removeUserId)}
        onClose={() => !busy && setRemoveUserId(null)}
        title="Remove member from project"
        description={
          removeCandidate
            ? `${removeCandidate.name} loses access to this project. Their project role is removed too.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setRemoveUserId(null)}
            >
              Cancel
            </Button>
            <Button variant="danger" disabled={busy} onClick={removeMember}>
              {busy ? "Removing…" : "Remove member"}
            </Button>
          </>
        }
      >
        <p className="text-sm text-text-secondary">
          The project manager cannot be removed; reassign the role first.
        </p>
      </Dialog>

      <Dialog
        open={Boolean(editUserId)}
        onClose={() => !busy && setEditUserId(null)}
        title="Change project role"
        description="Project role can differ from the organization role."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setEditUserId(null)}
            >
              Cancel
            </Button>
            <Button disabled={busy} onClick={saveRole}>
              Save
            </Button>
          </>
        }
      >
        <label className="block text-xs font-medium text-text-secondary">
          Project role
          <select
            className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm"
            value={nextRole}
            onChange={(e) => setNextRole(e.target.value as RoleId)}
          >
            {PROJECT_ROLE_OPTIONS.map((id) => (
              <option key={id} value={id}>
                {roleMap[id]?.name ?? id}
              </option>
            ))}
          </select>
        </label>
      </Dialog>

      <Dialog
        open={Boolean(overrideUserId)}
        onClose={() => !busy && setOverrideUserId(null)}
        title="Permission overrides"
        description="Sample sensitive actions. Clear = inherit from project role template."
        footer={
          <Button variant="secondary" onClick={() => setOverrideUserId(null)}>
            Done
          </Button>
        }
      >
        {overrideAssignment ? (
          <ul className="space-y-2">
            {sampleActions.map((action) => {
              const grant = overrideAssignment.overrides?.[action];
              return (
                <li
                  key={action}
                  className="flex items-center justify-between gap-2 rounded-[6px] border border-border px-2.5 py-2"
                >
                  <span className="font-mono text-xs text-text">{action}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => cycleOverride(action)}
                    className={cn(
                      "rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold",
                      grant === "allow" &&
                        "border-success/30 bg-success-bg text-success",
                      grant === "deny" &&
                        "border-danger/30 bg-danger-bg text-danger",
                      !grant && "border-border bg-surface-subtle text-text-muted",
                    )}
                  >
                    {grant ?? "inherit"}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </Dialog>

      {toast}
    </div>
  );
}
