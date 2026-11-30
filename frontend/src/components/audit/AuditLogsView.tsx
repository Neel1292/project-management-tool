"use client";

import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { auditService } from "@/lib/services";
import type {
  AuditAction,
  AuditLogEntry,
  Project,
  User,
} from "@/lib/types";
import { cn, formatDate, formatRelative, normalizeIsoDate } from "@/lib/utils";
import {
  Download,
  FileText,
  KeyRound,
  ListTodo,
  Megaphone,
  Search,
  Settings,
  Shield,
  UserCog,
  UserPlus,
} from "lucide-react";
import { useMemo, useState } from "react";

const ACTION_ICONS: Partial<Record<AuditAction, typeof Shield>> = {
  "vault.updated": KeyRound,
  "vault.revealed": KeyRound,
  "task.moved": ListTodo,
  "task.created": ListTodo,
  "task.updated": ListTodo,
  "document.uploaded": FileText,
  "document.deleted": FileText,
  "announcement.created": Megaphone,
  "permission.changed": Shield,
  "role.assigned": Shield,
  "member.added": UserPlus,
  "settings.updated": Settings,
  "profile.updated": UserCog,
};

function formatTimestamp(value: string) {
  const date = new Date(value);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function AuditLogsView({
  initialEntries,
  users,
  projects,
  actionLabels,
  canView,
}: {
  initialEntries: AuditLogEntry[];
  users: User[];
  projects: Project[];
  actionLabels: Record<AuditAction, string>;
  canView: boolean;
}) {
  const [entries, setEntries] = useState(initialEntries);
  const [query, setQuery] = useState("");
  const [userId, setUserId] = useState<string>("all");
  const [projectId, setProjectId] = useState<string>("all");
  const [action, setAction] = useState<AuditAction | "all">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<AuditLogEntry | null>(null);

  const userMap = useMemo(
    () => Object.fromEntries(users.map((u) => [u.id, u])),
    [users],
  );
  const projectMap = useMemo(
    () => Object.fromEntries(projects.map((p) => [p.id, p])),
    [projects],
  );

  const actions = useMemo(
    () => Object.keys(actionLabels) as AuditAction[],
    [actionLabels],
  );

  async function applyFilters(next?: {
    query?: string;
    userId?: string;
    projectId?: string;
    action?: AuditAction | "all";
    from?: string;
    to?: string;
  }) {
    setBusy(true);
    const result = await auditService.list({
      query: next?.query ?? query,
      userId: next?.userId ?? userId,
      projectId: next?.projectId ?? projectId,
      action: next?.action ?? action,
      from: (next?.from ?? from) || undefined,
      to: (next?.to ?? to) || undefined,
    });
    setEntries(result);
    setBusy(false);
  }

  function clearFilters() {
    setQuery("");
    setUserId("all");
    setProjectId("all");
    setAction("all");
    setFrom("");
    setTo("");
    void applyFilters({
      query: "",
      userId: "all",
      projectId: "all",
      action: "all",
      from: "",
      to: "",
    });
  }

  if (!canView) {
    return (
      <EmptyState
        title="Audit logs unavailable"
        description="You do not have permission to view organization audit activity."
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-text">
            Audit logs
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            Enterprise activity trail across vault, tasks, permissions, and
            integrations.
          </p>
        </div>
        <Button
          variant="secondary"
          leftIcon={<Download className="size-3.5" />}
          disabled
          title="Export arrives with backend APIs"
        >
          Export
        </Button>
      </div>

      <Card className="space-y-3">
        <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted" />
            <Input
              className="pl-9"
              placeholder="Search summary, resource, action…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void applyFilters();
              }}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
              value={userId}
              onChange={(e) => {
                setUserId(e.target.value);
                void applyFilters({ userId: e.target.value });
              }}
              aria-label="Filter by user"
            >
              <option value="all">All users</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
            <select
              className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                void applyFilters({ projectId: e.target.value });
              }}
              aria-label="Filter by project"
            >
              <option value="all">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
              value={action}
              onChange={(e) => {
                const value = e.target.value as AuditAction | "all";
                setAction(value);
                void applyFilters({ action: value });
              }}
              aria-label="Filter by action"
            >
              <option value="all">All actions</option>
              {actions.map((a) => (
                <option key={a} value={a}>
                  {actionLabels[a]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-text-secondary">
            From
            <Input
              type="date"
              className="mt-1 w-[160px]"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              onBlur={() =>
                setFrom((v) => {
                  const next = normalizeIsoDate(v);
                  return next === v ? v : next;
                })
              }
            />
          </label>
          <label className="text-xs font-medium text-text-secondary">
            To
            <Input
              type="date"
              className="mt-1 w-[160px]"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              onBlur={() =>
                setTo((v) => {
                  const next = normalizeIsoDate(v);
                  return next === v ? v : next;
                })
              }
            />
          </label>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => applyFilters()}
          >
            Apply dates
          </Button>
          <Button size="sm" variant="ghost" onClick={clearFilters}>
            Clear
          </Button>
          <span className="ml-auto text-xs text-text-muted">
            {entries.length} event{entries.length === 1 ? "" : "s"}
            {busy ? " · Filtering…" : ""}
          </span>
        </div>
      </Card>

      {entries.length === 0 ? (
        <EmptyState
          title="No audit events"
          description="No events match the current filters."
          action={
            <Button variant="secondary" onClick={clearFilters}>
              Clear filters
            </Button>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-[8px] border border-border bg-surface">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-surface-subtle text-xs uppercase tracking-wide text-text-muted">
              <tr>
                <th className="px-3 py-2.5 font-medium">Timestamp</th>
                <th className="px-3 py-2.5 font-medium">User</th>
                <th className="px-3 py-2.5 font-medium">Action</th>
                <th className="px-3 py-2.5 font-medium">Resource</th>
                <th className="px-3 py-2.5 font-medium">Project</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {entries.map((entry) => {
                const user = userMap[entry.userId];
                const project = entry.projectId
                  ? projectMap[entry.projectId]
                  : undefined;
                const Icon = ACTION_ICONS[entry.action] ?? Shield;
                return (
                  <tr
                    key={entry.id}
                    className={cn(
                      "cursor-pointer hover:bg-canvas/70",
                      selected?.id === entry.id && "bg-primary-soft/30",
                    )}
                    onClick={() => setSelected(entry)}
                  >
                    <td className="whitespace-nowrap px-3 py-3">
                      <div className="font-medium text-text">
                        {formatTimestamp(entry.timestamp)}
                      </div>
                      <div className="text-[11px] text-text-muted">
                        {formatRelative(entry.timestamp)}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <Avatar
                          initials={user?.initials ?? "?"}
                          size="sm"
                          title={user?.name}
                        />
                        <div>
                          <div className="font-medium text-text">
                            {user?.name ?? "Unknown"}
                          </div>
                          <div className="text-[11px] text-text-muted">
                            {user?.email}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-start gap-2">
                        <Icon className="mt-0.5 size-3.5 shrink-0 text-text-muted" />
                        <div>
                          <div className="font-medium text-text">
                            {entry.summary}
                          </div>
                          <Badge tone="neutral" className="mt-1">
                            {actionLabels[entry.action]}
                          </Badge>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-text">
                        {entry.resourceLabel}
                      </div>
                      <div className="text-[11px] capitalize text-text-muted">
                        {entry.resourceType}
                        {entry.resourceId ? ` · ${entry.resourceId}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-text-secondary">
                      {project ? (
                        <span>
                          {project.key} · {project.name}
                        </span>
                      ) : (
                        <span className="text-text-muted">Organization</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {selected ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-text">Event detail</h2>
              <p className="mt-0.5 text-xs text-text-muted">{selected.id}</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>
              Close
            </Button>
          </div>
          <dl className="grid gap-3 sm:grid-cols-2 text-sm">
            <div>
              <dt className="text-xs text-text-muted">When</dt>
              <dd className="text-text">{formatTimestamp(selected.timestamp)}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Actor</dt>
              <dd className="text-text">
                {userMap[selected.userId]?.name ?? selected.userId}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Summary</dt>
              <dd className="text-text">{selected.summary}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Action</dt>
              <dd className="font-mono text-xs text-text">{selected.action}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Resource</dt>
              <dd className="text-text">{selected.resourceLabel}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Project</dt>
              <dd className="text-text">
                {selected.projectId
                  ? projectMap[selected.projectId]?.name ?? selected.projectId
                  : "Organization"}
              </dd>
            </div>
          </dl>
          {selected.metadata ? (
            <div>
              <h3 className="text-xs font-medium text-text-muted">Metadata</h3>
              <ul className="mt-1.5 space-y-1">
                {Object.entries(selected.metadata).map(([key, value]) => (
                  <li
                    key={key}
                    className="flex gap-2 rounded-[6px] border border-border bg-surface-subtle px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-mono text-text-muted">{key}</span>
                    <span className="text-text">{value}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-[11px] text-text-muted">
            Recorded {formatDate(selected.timestamp)}
          </p>
        </Card>
      ) : null}
    </div>
  );
}
