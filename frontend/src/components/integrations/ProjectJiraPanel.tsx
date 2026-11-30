"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { Dialog, Drawer } from "@/components/ui/Drawer";
import { PriorityBadge } from "@/components/ui/Status";
import { useToast } from "@/components/ui/Toast";
import { integrationService } from "@/lib/services";
import type {
  JiraIssue,
  JiraIssueStatus,
  JiraRemoteProject,
  ProjectJiraWorkspace,
  TaskPriority,
} from "@/lib/types";
import { cn, formatRelative } from "@/lib/utils";
import {
  ExternalLink,
  Link2,
  RefreshCw,
  Ticket,
  Unlink,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

type Permissions = {
  canView: boolean;
  canConfigure: boolean;
  canManage: boolean;
};

const STATUS_LABEL: Record<JiraIssueStatus, string> = {
  to_do: "To Do",
  in_progress: "In Progress",
  in_review: "In Review",
  done: "Done",
  blocked: "Blocked",
};

function statusTone(status: JiraIssueStatus) {
  if (status === "done") return "success" as const;
  if (status === "blocked") return "danger" as const;
  if (status === "in_review") return "primary" as const;
  if (status === "in_progress") return "warning" as const;
  return "neutral" as const;
}

function toTaskPriority(priority: JiraIssue["priority"]): TaskPriority {
  if (priority === "highest") return "critical";
  if (priority === "high") return "high";
  if (priority === "lowest" || priority === "low") return "low";
  return "medium";
}

export function ProjectJiraPanel({
  projectId,
  projectName,
  initialWorkspace,
  remoteProjects,
  jiraGloballyConnected,
  permissions,
}: {
  projectId: string;
  projectName: string;
  initialWorkspace: ProjectJiraWorkspace;
  remoteProjects: JiraRemoteProject[];
  jiraGloballyConnected: boolean;
  permissions: Permissions;
}) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const { flash, toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [selectedRemoteId, setSelectedRemoteId] = useState(
    remoteProjects[0]?.id ?? "",
  );
  const [selectedIssue, setSelectedIssue] = useState<JiraIssue | null>(null);
  const [statusFilter, setStatusFilter] = useState<JiraIssueStatus | "all">(
    "all",
  );

  const link = workspace.link;
  const issues = workspace.issues.filter(
    (i) => statusFilter === "all" || i.status === statusFilter,
  );

  async function connect() {
    if (!selectedRemoteId) return;
    setBusy(true);
    const result = await integrationService.connectProjectJira({
      projectId,
      jiraProjectId: selectedRemoteId,
    });
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setWorkspace(result);
    setLinkOpen(false);
    flash("Jira project linked.", "success");
  }

  async function disconnect() {
    setBusy(true);
    const result = await integrationService.disconnectProjectJira(projectId);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setWorkspace(result);
    flash("Jira project disconnected.", "info");
  }

  async function sync() {
    setBusy(true);
    const result = await integrationService.syncProjectJira(projectId);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setWorkspace(result);
    flash("Jira sync completed.", "success");
  }

  if (!permissions.canView) {
    return (
      <EmptyState
        title="Jira unavailable"
        description="You do not have permission to view Jira integrations."
      />
    );
  }

  if (!jiraGloballyConnected) {
    return (
      <EmptyState
        title="Connect Jira organization-wide"
        description="Link a Jira Cloud site under Global Integrations, then select a Jira project for this WorkSphere project."
        action={
          <Link href="/integrations">
            <Button>Open global integrations</Button>
          </Link>
        }
      />
    );
  }

  if (!link) {
    return (
      <>
        <EmptyState
          title="Link a Jira project"
          description={`Select a Jira project to sync issues into ${projectName}. Tickets can appear on the board when linked to tasks.`}
          action={
            permissions.canConfigure ? (
              <Button
                leftIcon={<Ticket className="size-4" />}
                onClick={() => {
                  setSelectedRemoteId(remoteProjects[0]?.id ?? "");
                  setLinkOpen(true);
                }}
              >
                Select Jira project
              </Button>
            ) : undefined
          }
        />
        <Dialog
          open={linkOpen}
          onClose={() => !busy && setLinkOpen(false)}
          title="Select Jira project"
          description="Links a Jira project record. No live Atlassian API call is made."
          footer={
            <>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => setLinkOpen(false)}
              >
                Cancel
              </Button>
              <Button
                disabled={busy || !selectedRemoteId}
                onClick={connect}
              >
                {busy ? "Linking…" : "Link project"}
              </Button>
            </>
          }
        >
          <label className="block text-xs font-medium text-text-secondary">
            Jira project
            <select
              className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm"
              value={selectedRemoteId}
              onChange={(e) => setSelectedRemoteId(e.target.value)}
            >
              {remoteProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.key}: {p.name}
                </option>
              ))}
            </select>
          </label>
        </Dialog>
        {toast}
      </>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Ticket className="size-4 text-text-muted" />
              <h2 className="text-base font-semibold text-text">
                {link.jiraProjectKey} · {link.jiraProjectName}
              </h2>
              <Badge tone="success" dot>
                Linked
              </Badge>
              <Badge tone="neutral">Mock</Badge>
            </div>
            <p className="mt-1 text-xs text-text-muted">
              Site {link.siteUrl} · Synced {formatRelative(link.lastSyncAt)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<ExternalLink className="size-3.5" />}
              onClick={() =>
                window.open(
                  `${link.siteUrl}/browse/${link.jiraProjectKey}`,
                  "_blank",
                  "noopener",
                )
              }
            >
              Open in Jira
            </Button>
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<RefreshCw className="size-3.5" />}
              disabled={busy}
              onClick={sync}
            >
              Sync
            </Button>
            {permissions.canConfigure ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setSelectedRemoteId(link.jiraProjectId);
                  setLinkOpen(true);
                }}
              >
                Change project
              </Button>
            ) : null}
            {permissions.canManage ? (
              <Button
                size="sm"
                variant="danger"
                leftIcon={<Unlink className="size-3.5" />}
                disabled={busy}
                onClick={disconnect}
              >
                Disconnect
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap gap-2">
        {(
          [
            "all",
            "to_do",
            "in_progress",
            "in_review",
            "blocked",
            "done",
          ] as const
        ).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatusFilter(key)}
            className={cn(
              "rounded-[6px] border px-2.5 py-1.5 text-xs font-medium",
              statusFilter === key
                ? "border-primary bg-primary-soft text-primary"
                : "border-border bg-surface text-text-muted",
            )}
          >
            {key === "all" ? "All" : STATUS_LABEL[key]}
          </button>
        ))}
      </div>

      {issues.length === 0 ? (
        <EmptyState
          title="No Jira issues"
          description="No issues match the current filter."
        />
      ) : (
        <div className="overflow-hidden rounded-[8px] border border-border bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-subtle text-xs text-text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Issue</th>
                <th className="px-3 py-2 font-medium">Priority</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Assignee</th>
                <th className="px-3 py-2 font-medium">Labels</th>
                <th className="px-3 py-2 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody>
              {issues.map((issue) => (
                <tr
                  key={issue.id}
                  className="cursor-pointer border-t border-border hover:bg-surface-subtle/60"
                  onClick={() => setSelectedIssue(issue)}
                >
                  <td className="px-3 py-2.5">
                    <div className="font-mono text-[11px] text-text-muted">
                      {issue.key}
                    </div>
                    <div className="font-medium text-text">{issue.title}</div>
                    {issue.linkedTaskKey ? (
                      <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-primary">
                        <Link2 className="size-3" />
                        Task {issue.linkedTaskKey}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5">
                    <PriorityBadge priority={toTaskPriority(issue.priority)} />
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge tone={statusTone(issue.status)}>
                      {STATUS_LABEL[issue.status]}
                    </Badge>
                  </td>
                  <td className="px-3 py-2.5 text-text-secondary">
                    {issue.assigneeName}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {issue.labels.map((label) => (
                        <Badge key={label} tone="neutral">
                          {label}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-text-muted">
                    {formatRelative(issue.updatedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={linkOpen}
        onClose={() => !busy && setLinkOpen(false)}
        title="Select Jira project"
        description="Links a Jira project record. No live Atlassian API call is made."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setLinkOpen(false)}
            >
              Cancel
            </Button>
            <Button disabled={busy || !selectedRemoteId} onClick={connect}>
              {busy ? "Linking…" : "Link project"}
            </Button>
          </>
        }
      >
        <label className="block text-xs font-medium text-text-secondary">
          Jira project
          <select
            className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm"
            value={selectedRemoteId}
            onChange={(e) => setSelectedRemoteId(e.target.value)}
          >
            {remoteProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.key}: {p.name}
              </option>
            ))}
          </select>
        </label>
      </Dialog>

      <Drawer
        open={Boolean(selectedIssue)}
        onClose={() => setSelectedIssue(null)}
        title={
          selectedIssue
            ? `${selectedIssue.key} · ${selectedIssue.title}`
            : "Jira issue"
        }
      >
        {selectedIssue ? (
          <div className="space-y-4 p-4">
            <div className="flex flex-wrap gap-2">
              <Badge tone={statusTone(selectedIssue.status)}>
                {STATUS_LABEL[selectedIssue.status]}
              </Badge>
              <PriorityBadge
                priority={toTaskPriority(selectedIssue.priority)}
              />
            </div>
            <dl className="grid gap-3 text-sm">
              <div>
                <dt className="text-xs text-text-muted">Assignee</dt>
                <dd className="text-text">{selectedIssue.assigneeName}</dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Labels</dt>
                <dd className="mt-1 flex flex-wrap gap-1">
                  {selectedIssue.labels.length
                    ? selectedIssue.labels.map((label) => (
                        <Badge key={label} tone="neutral">
                          {label}
                        </Badge>
                      ))
                    : "None"}
                </dd>
              </div>
              {selectedIssue.linkedTaskKey ? (
                <div>
                  <dt className="text-xs text-text-muted">Linked WorkSphere task</dt>
                  <dd className="text-text">{selectedIssue.linkedTaskKey}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-xs text-text-muted">Updated</dt>
                <dd className="text-text">
                  {formatRelative(selectedIssue.updatedAt)}
                </dd>
              </div>
            </dl>
            <p className="rounded-[6px] border border-border bg-surface-subtle px-3 py-2 text-xs text-text-muted">
              External open is optional and does not imply a live Jira session.
            </p>
            <Button
              leftIcon={<ExternalLink className="size-3.5" />}
              onClick={() =>
                window.open(selectedIssue.url, "_blank", "noopener")
              }
            >
              Open issue
            </Button>
          </div>
        ) : null}
      </Drawer>

      {toast}
    </div>
  );
}
