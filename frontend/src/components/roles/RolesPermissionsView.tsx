"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { roleService } from "@/lib/services";
import type {
  PermissionAction,
  PermissionGrant,
  PermissionGroup,
  RoleDefinition,
  RoleId,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { Shield } from "lucide-react";
import { Fragment, useMemo, useState } from "react";

type Permissions = {
  canManageRoles: boolean;
};

function grantTone(grant: PermissionGrant, effective: "allow" | "deny") {
  if (grant === "inherit") return "neutral" as const;
  if (effective === "allow") return "success" as const;
  return "danger" as const;
}

function grantLabel(grant: PermissionGrant, effective: "allow" | "deny") {
  if (grant === "inherit") return `Inherit (${effective})`;
  return grant === "allow" ? "Allow" : "Deny";
}

export function RolesPermissionsView({
  initialRoles,
  groups,
  labels,
  initialMatrix,
  permissions,
  highlightRoleId,
}: {
  initialRoles: RoleDefinition[];
  groups: PermissionGroup[];
  labels: Record<PermissionAction, string>;
  initialMatrix: Record<RoleId, Record<PermissionAction, PermissionGrant>>;
  permissions: Permissions;
  highlightRoleId?: RoleId;
}) {
  const [roles, setRoles] = useState(initialRoles);
  const [matrix, setMatrix] = useState(initialMatrix);
  const [selectedRoleId, setSelectedRoleId] = useState<RoleId>(
    highlightRoleId && initialRoles.some((r) => r.id === highlightRoleId)
      ? highlightRoleId
      : initialRoles[0]?.id ?? "project_manager",
  );
  const [scopeFilter, setScopeFilter] = useState<"all" | "organization" | "project">(
    "all",
  );
  const { flash, toast } = useToast();
  const [busy, setBusy] = useState(false);

  const selected = roles.find((r) => r.id === selectedRoleId);
  const visibleRoles = roles.filter(
    (r) => scopeFilter === "all" || r.scope === scopeFilter,
  );

  const parentName = useMemo(() => {
    if (!selected?.inheritsFrom) return null;
    return roles.find((r) => r.id === selected.inheritsFrom)?.name ?? null;
  }, [roles, selected]);

  function effectiveFor(roleId: RoleId, action: PermissionAction): "allow" | "deny" {
    const grant = matrix[roleId]?.[action] ?? "deny";
    if (grant === "allow" || grant === "deny") return grant;
    const role = roles.find((r) => r.id === roleId);
    if (role?.inheritsFrom) return effectiveFor(role.inheritsFrom, action);
    return "deny";
  }

  async function cycleGrant(action: PermissionAction) {
    if (!permissions.canManageRoles || !selected) return;
    const current = matrix[selected.id][action];
    const next: PermissionGrant =
      current === "allow" ? "deny" : current === "deny" ? "inherit" : "allow";
    if (selected.id === "admin" && next !== "allow") {
      flash("Admin permissions cannot be reduced in the demo.", "warn");
      return;
    }
    setBusy(true);
    const result = await roleService.updateRolePermission(
      selected.id,
      action,
      next,
    );
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setMatrix((prev) => ({
      ...prev,
      [selected.id]: { ...prev[selected.id], [action]: next },
    }));
    flash(`${labels[action]} set to ${next}.`, "success");
  }

  async function refreshRoles() {
    const next = await roleService.listRoles();
    setRoles(next);
  }

  if (roles.length === 0) {
    return (
      <EmptyState
        title="Roles unavailable"
        description="You do not have permission to view the roles matrix."
      />
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-text">
          Roles & permissions
        </h1>
        <p className="mt-1 text-sm text-text-muted">
          Organization and project role templates. Changes are saved to the
          workspace and enforced on every API request.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ["all", "All roles"],
            ["organization", "Organization"],
            ["project", "Project"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setScopeFilter(key)}
            className={cn(
              "rounded-[6px] border px-2.5 py-1.5 text-xs font-medium",
              scopeFilter === key
                ? "border-primary bg-primary-soft text-primary"
                : "border-border bg-surface text-text-muted",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <Card padding={false} className="h-fit overflow-hidden">
          <ul className="divide-y divide-border">
            {visibleRoles.map((role) => (
              <li key={role.id}>
                <button
                  type="button"
                  onClick={() => setSelectedRoleId(role.id)}
                  className={cn(
                    "flex w-full flex-col gap-1 px-3 py-3 text-left hover:bg-surface-subtle",
                    selectedRoleId === role.id && "bg-primary-soft/50",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-text">
                      {role.name}
                    </span>
                    {!role.builtin ? (
                      <Badge tone="primary">Custom</Badge>
                    ) : null}
                  </div>
                  <span className="text-[11px] capitalize text-text-muted">
                    {role.scope} · {role.memberCount} member
                    {role.memberCount === 1 ? "" : "s"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        {selected ? (
          <div className="space-y-4">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="inline-flex size-10 items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-text">
                    <Shield className="size-5" />
                  </span>
                  <div>
                    <h2 className="text-base font-semibold text-text">
                      {selected.name}
                    </h2>
                    <p className="mt-1 text-sm text-text-secondary">
                      {selected.description}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Badge tone="neutral" className="capitalize">
                        {selected.scope}
                      </Badge>
                      {selected.builtin ? (
                        <Badge tone="neutral">Built-in</Badge>
                      ) : (
                        <Badge tone="primary">Custom</Badge>
                      )}
                      {parentName ? (
                        <Badge tone="warning">Inherits {parentName}</Badge>
                      ) : null}
                    </div>
                  </div>
                </div>
                <Button size="sm" variant="secondary" onClick={refreshRoles}>
                  Refresh counts
                </Button>
              </div>
            </Card>

            <div className="overflow-x-auto rounded-[8px] border border-border bg-surface">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-surface-subtle text-xs text-text-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Permission</th>
                    <th className="px-3 py-2 font-medium">Grant</th>
                    <th className="px-3 py-2 font-medium">Effective</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => (
                    <Fragment key={group.id}>
                      <tr className="bg-canvas/80">
                        <td
                          colSpan={3}
                          className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-text-secondary"
                        >
                          {group.label}
                        </td>
                      </tr>
                      {group.actions.map((action) => {
                        const grant = matrix[selected.id][action];
                        const effective = effectiveFor(selected.id, action);
                        return (
                          <tr
                            key={action}
                            className="border-t border-border hover:bg-surface-subtle/50"
                          >
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-text">
                                {labels[action]}
                              </div>
                              <div className="font-mono text-[11px] text-text-muted">
                                {action}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <button
                                type="button"
                                disabled={!permissions.canManageRoles || busy}
                                onClick={() => cycleGrant(action)}
                                className="disabled:cursor-not-allowed disabled:opacity-60"
                                title={
                                  permissions.canManageRoles
                                    ? "Click to cycle Allow → Deny → Inherit"
                                    : "View only"
                                }
                              >
                                <Badge tone={grantTone(grant, effective)}>
                                  {grantLabel(grant, effective)}
                                </Badge>
                              </button>
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge
                                tone={effective === "allow" ? "success" : "danger"}
                                dot
                              >
                                {effective}
                              </Badge>
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            {permissions.canManageRoles ? (
              <p className="text-xs text-text-muted">
                Click a grant badge to cycle Allow → Deny → Inherit
                {parentName ? ` (from ${parentName})` : ""}.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {toast}
    </div>
  );
}
