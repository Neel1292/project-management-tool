"use client";

import { ProjectJiraPanel } from "@/components/integrations/ProjectJiraPanel";
import { ProjectMiroPanel } from "@/components/integrations/ProjectMiroPanel";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { Dialog, Drawer } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { integrationService } from "@/lib/services";
import type {
  CiStatus,
  GitProvider,
  GitPullRequest,
  JiraRemoteProject,
  MiroBoard,
  ProjectGitWorkspace,
  ProjectJiraWorkspace,
  ProjectMiroWorkspace,
  PullRequestStatus,
} from "@/lib/types";
import { cn, formatRelative } from "@/lib/utils";
import {
  CheckCircle2,
  CircleDashed,
  ExternalLink,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest as GitPullRequestIcon,
  Link2,
  Palette,
  Plus,
  RefreshCw,
  Ticket,
  Unlink,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";

type Permissions = {
  canView: boolean;
  canConfigure: boolean;
  canManage: boolean;
};

type TabKey = "branches" | "pulls" | "commits" | "issues" | "ci";

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "branches", label: "Branches" },
  { key: "pulls", label: "Pull Requests" },
  { key: "commits", label: "Commits" },
  { key: "issues", label: "Issues" },
  { key: "ci", label: "CI status" },
];

function ciTone(status: CiStatus) {
  if (status === "success") return "success" as const;
  if (status === "failure") return "danger" as const;
  if (status === "pending") return "warning" as const;
  return "neutral" as const;
}

function CiIcon({ status }: { status: CiStatus }) {
  if (status === "success")
    return <CheckCircle2 className="size-3.5 text-success" />;
  if (status === "failure") return <XCircle className="size-3.5 text-danger" />;
  return <CircleDashed className="size-3.5 text-warning" />;
}

function prTone(status: PullRequestStatus) {
  if (status === "merged") return "primary" as const;
  if (status === "closed") return "neutral" as const;
  if (status === "review_requested") return "warning" as const;
  if (status === "draft") return "neutral" as const;
  return "success" as const;
}

function prLabel(status: PullRequestStatus) {
  if (status === "review_requested") return "Review requested";
  return status.replace("_", " ");
}

export function ProjectIntegrationsView({
  projectId,
  projectName,
  initialWorkspaces,
  initialJira,
  jiraRemoteProjects,
  jiraGloballyConnected,
  initialMiro,
  availableMiroBoards,
  miroGloballyConnected,
  permissions,
}: {
  projectId: string;
  projectName: string;
  initialWorkspaces: Record<GitProvider, ProjectGitWorkspace>;
  initialJira: ProjectJiraWorkspace;
  jiraRemoteProjects: JiraRemoteProject[];
  jiraGloballyConnected: boolean;
  initialMiro: ProjectMiroWorkspace;
  availableMiroBoards: MiroBoard[];
  miroGloballyConnected: boolean;
  permissions: Permissions;
}) {
  const [area, setArea] = useState<"git" | "jira" | "miro">("git");
  const [workspaces, setWorkspaces] = useState(initialWorkspaces);
  const [provider, setProvider] = useState<GitProvider>(
    initialWorkspaces.github.repository
      ? "github"
      : initialWorkspaces.gitlab.repository
        ? "gitlab"
        : "github",
  );
  const [tab, setTab] = useState<TabKey>("pulls");
  const { flash, toast } = useToast();
  const [busy, setBusy] = useState(false);

  const [connectOpen, setConnectOpen] = useState(false);
  const [repoName, setRepoName] = useState("");

  const [branchOpen, setBranchOpen] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [branchFrom, setBranchFrom] = useState("main");

  const [prOpen, setPrOpen] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prSource, setPrSource] = useState("");
  const [prTarget, setPrTarget] = useState("main");

  const [selectedPr, setSelectedPr] = useState<GitPullRequest | null>(null);

  const ws = workspaces[provider];
  const repo = ws.repository;

  const unconnectedProviders = useMemo(
    () =>
      (["github", "gitlab"] as GitProvider[]).filter(
        (p) => !workspaces[p].repository,
      ),
    [workspaces],
  );

  async function refresh() {
    const next = await integrationService.listProjectGit(projectId);
    setWorkspaces(next);
  }

  async function connectRepo() {
    setBusy(true);
    const result = await integrationService.connectProjectRepo({
      projectId,
      provider,
      fullName: repoName,
    });
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setWorkspaces((prev) => ({ ...prev, [provider]: result }));
    setConnectOpen(false);
    setRepoName("");
    flash(
      `${provider === "github" ? "GitHub" : "GitLab"} repository linked.`,
      "success",
    );
  }

  async function disconnectRepo() {
    setBusy(true);
    const result = await integrationService.disconnectProjectRepo(
      projectId,
      provider,
    );
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setWorkspaces((prev) => ({ ...prev, [provider]: result }));
    flash("Repository disconnected.", "info");
  }

  async function syncRepo() {
    setBusy(true);
    const result = await integrationService.syncProjectRepo(projectId, provider);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setWorkspaces((prev) => ({ ...prev, [provider]: result }));
    flash("Sync completed.", "success");
  }

  async function createBranch() {
    setBusy(true);
    const result = await integrationService.createBranch({
      projectId,
      provider,
      name: branchName,
      from: branchFrom,
    });
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setBranchOpen(false);
    setBranchName("");
    await refresh();
    flash(`Branch ${result.name} created.`, "success");
  }

  async function createPr() {
    setBusy(true);
    const result = await integrationService.createPullRequest({
      projectId,
      provider,
      title: prTitle,
      sourceBranch: prSource,
      targetBranch: prTarget,
    });
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setPrOpen(false);
    setPrTitle("");
    await refresh();
    setSelectedPr(result);
    flash(`PR #${result.number} created.`, "success");
  }

  if (!permissions.canView) {
    return (
      <EmptyState
        title="Integrations unavailable"
        description="You do not have permission to view project integrations."
      />
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-text">
          Integrations
        </h1>
          <p className="mt-1 text-sm text-text-muted">
            Git providers, Jira, and Miro for {projectName}. Connections are
            recorded in WorkSphere; no remote provider is contacted.
          </p>
        </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setArea("git")}
          className={cn(
            "inline-flex items-center gap-2 rounded-[6px] border px-3 py-2 text-sm font-medium",
            area === "git"
              ? "border-primary bg-primary-soft text-primary"
              : "border-border bg-surface text-text-secondary",
          )}
        >
          <FolderGit2 className="size-4" />
          GitHub / GitLab
        </button>
        <button
          type="button"
          onClick={() => setArea("jira")}
          className={cn(
            "inline-flex items-center gap-2 rounded-[6px] border px-3 py-2 text-sm font-medium",
            area === "jira"
              ? "border-primary bg-primary-soft text-primary"
              : "border-border bg-surface text-text-secondary",
          )}
        >
          <Ticket className="size-4" />
          Jira
          <Badge
            tone={initialJira.link ? "success" : "neutral"}
            className="ml-0.5"
          >
            {initialJira.link ? "Linked" : "Off"}
          </Badge>
        </button>
        <button
          type="button"
          onClick={() => setArea("miro")}
          className={cn(
            "inline-flex items-center gap-2 rounded-[6px] border px-3 py-2 text-sm font-medium",
            area === "miro"
              ? "border-primary bg-primary-soft text-primary"
              : "border-border bg-surface text-text-secondary",
          )}
        >
          <Palette className="size-4" />
          Miro
          <Badge
            tone={initialMiro.boards.length > 0 ? "success" : "neutral"}
            className="ml-0.5"
          >
            {initialMiro.boards.length > 0
              ? `${initialMiro.boards.length} board${initialMiro.boards.length === 1 ? "" : "s"}`
              : "Off"}
          </Badge>
        </button>
      </div>

      {area === "jira" ? (
        <ProjectJiraPanel
          projectId={projectId}
          projectName={projectName}
          initialWorkspace={initialJira}
          remoteProjects={jiraRemoteProjects}
          jiraGloballyConnected={jiraGloballyConnected}
          permissions={permissions}
        />
      ) : area === "miro" ? (
        <ProjectMiroPanel
          projectId={projectId}
          projectName={projectName}
          initialWorkspace={initialMiro}
          availableBoards={availableMiroBoards}
          miroGloballyConnected={miroGloballyConnected}
          permissions={permissions}
        />
      ) : (
        <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["github", "GitHub", FolderGit2],
              ["gitlab", "GitLab", GitMerge],
            ] as const
          ).map(([key, label, Icon]) => {
            const linked = Boolean(workspaces[key].repository);
            return (
              <button
                key={key}
                type="button"
                onClick={() => setProvider(key)}
                className={cn(
                  "inline-flex items-center gap-2 rounded-[6px] border px-3 py-2 text-sm font-medium",
                  provider === key
                    ? "border-primary bg-primary-soft text-primary"
                    : "border-border bg-surface text-text-secondary hover:text-text",
                )}
              >
                <Icon className="size-4" />
                {label}
                <Badge tone={linked ? "success" : "neutral"} className="ml-1">
                  {linked ? "Linked" : "Off"}
                </Badge>
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-[8px] border border-warning/30 bg-warning-bg px-3 py-2 text-xs text-warning">
        Create branch and Create pull request record entries in WorkSphere
        only. Nothing is pushed to the remote provider.
      </div>

      {!repo ? (
        <EmptyState
          title={`Connect ${provider === "github" ? "GitHub" : "GitLab"}`}
          description={`Link a ${provider === "github" ? "GitHub" : "GitLab"} repository to view branches, pull requests, commits, issues, and CI status for this project.`}
          action={
            permissions.canConfigure ? (
              <Button
                leftIcon={<Plus className="size-4" />}
                onClick={() => {
                  setRepoName(
                    provider === "github"
                      ? "worksphere/cloud-vault-hsm"
                      : "worksphere/payment-platform",
                  );
                  setConnectOpen(true);
                }}
              >
                Connect repository
              </Button>
            ) : undefined
          }
          secondary={
            unconnectedProviders.length < 2 ? (
              <Button
                variant="secondary"
                onClick={() =>
                  setProvider(provider === "github" ? "gitlab" : "github")
                }
              >
                Switch provider
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {provider === "github" ? (
                    <FolderGit2 className="size-4 text-text-muted" />
                  ) : (
                    <GitMerge className="size-4 text-text-muted" />
                  )}
                  <h2 className="truncate text-base font-semibold text-text">
                    {repo.fullName}
                  </h2>
                  {repo.private ? <Badge tone="neutral">Private</Badge> : null}
                  <Badge tone={ciTone(repo.ciStatus)} dot>
                    CI {repo.ciStatus}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-text-muted">
                  Default branch{" "}
                  <span className="font-mono text-text-secondary">
                    {repo.defaultBranch}
                  </span>
                  {" · "}
                  Synced {formatRelative(repo.lastSyncAt)}
                  {" · "}
                  Recorded locally
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<ExternalLink className="size-3.5" />}
                  onClick={() => window.open(repo.url, "_blank", "noopener")}
                >
                  Open repository
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<RefreshCw className="size-3.5" />}
                  disabled={busy}
                  onClick={syncRepo}
                >
                  Sync
                </Button>
                {permissions.canConfigure ? (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      leftIcon={<GitBranch className="size-3.5" />}
                      onClick={() => {
                        setBranchFrom(repo.defaultBranch);
                        setBranchOpen(true);
                      }}
                    >
                      Create branch
                    </Button>
                    <Button
                      size="sm"
                      leftIcon={<GitPullRequestIcon className="size-3.5" />}
                      onClick={() => {
                        setPrTarget(repo.defaultBranch);
                        setPrSource(
                          ws.branches.find((b) => !b.protected)?.name ?? "",
                        );
                        setPrOpen(true);
                      }}
                    >
                      Create PR
                    </Button>
                  </>
                ) : null}
                {permissions.canManage ? (
                  <Button
                    size="sm"
                    variant="danger"
                    leftIcon={<Unlink className="size-3.5" />}
                    disabled={busy}
                    onClick={disconnectRepo}
                  >
                    Disconnect
                  </Button>
                ) : null}
              </div>
            </div>
          </Card>

          <div className="flex flex-wrap gap-2 border-b border-border pb-2">
            {TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={cn(
                  "rounded-[6px] px-2.5 py-1.5 text-xs font-medium",
                  tab === item.key
                    ? "bg-primary-soft text-primary"
                    : "text-text-muted hover:bg-surface-subtle hover:text-text",
                )}
              >
                {item.label}
                {item.key === "pulls" ? (
                  <span className="ml-1 text-[10px] opacity-70">
                    {ws.pullRequests.filter((p) => p.status !== "merged" && p.status !== "closed").length}
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          {tab === "branches" ? (
            <div className="overflow-hidden rounded-[8px] border border-border bg-surface">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface-subtle text-xs text-text-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Branch</th>
                    <th className="px-3 py-2 font-medium">Last commit</th>
                    <th className="px-3 py-2 font-medium">Author</th>
                    <th className="px-3 py-2 font-medium">Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {ws.branches.map((branch) => (
                    <tr
                      key={branch.id}
                      className="border-t border-border hover:bg-surface-subtle/60"
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <GitBranch className="size-3.5 text-text-muted" />
                          <span className="font-mono text-xs">{branch.name}</span>
                          {branch.protected ? (
                            <Badge tone="warning">Protected</Badge>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="font-mono text-[11px] text-text-muted">
                          {branch.lastCommitSha}
                        </span>{" "}
                        <span className="text-text-secondary">
                          {branch.lastCommitMessage}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-text-secondary">
                        {branch.authorName}
                      </td>
                      <td className="px-3 py-2.5 text-text-muted">
                        {formatRelative(branch.lastCommitAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {tab === "pulls" ? (
            <ul className="space-y-2">
              {ws.pullRequests.map((pr) => (
                <li key={pr.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedPr(pr)}
                    className="flex w-full items-start gap-3 rounded-[8px] border border-border bg-surface px-3 py-3 text-left hover:border-border-strong"
                  >
                    <GitPullRequestIcon className="mt-0.5 size-4 shrink-0 text-text-muted" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-text">
                          #{pr.number} {pr.title}
                        </span>
                        <Badge tone={prTone(pr.status)}>
                          {pr.reviewLabel ?? prLabel(pr.status)}
                        </Badge>
                        <Badge tone={ciTone(pr.ciStatus)}>{pr.ciStatus}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-text-muted">
                        <span className="font-mono">{pr.sourceBranch}</span>
                        {" → "}
                        <span className="font-mono">{pr.targetBranch}</span>
                        {" · "}
                        {pr.authorName}
                        {" · "}
                        {formatRelative(pr.updatedAt)}
                        {pr.linkedTaskKey ? (
                          <>
                            {" · "}
                            <span className="inline-flex items-center gap-1">
                              <Link2 className="size-3" />
                              {pr.linkedTaskKey}
                            </span>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {tab === "commits" ? (
            <ul className="space-y-2">
              {ws.commits.map((commit) => (
                <li
                  key={commit.id}
                  className="flex items-start gap-3 rounded-[8px] border border-border bg-surface px-3 py-3"
                >
                  <GitCommitHorizontal className="mt-0.5 size-4 shrink-0 text-text-muted" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-text">
                      {commit.message}
                    </p>
                    <p className="mt-1 text-xs text-text-muted">
                      <span className="font-mono">{commit.sha}</span>
                      {" · "}
                      {commit.authorName}
                      {" · "}
                      <span className="font-mono">{commit.branch}</span>
                      {" · "}
                      {formatRelative(commit.committedAt)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      window.open(commit.url, "_blank", "noopener")
                    }
                  >
                    <ExternalLink className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}

          {tab === "issues" ? (
            <ul className="space-y-2">
              {ws.issues.map((issue) => (
                <li
                  key={issue.id}
                  className="flex items-start justify-between gap-3 rounded-[8px] border border-border bg-surface px-3 py-3"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-text">
                        #{issue.number} {issue.title}
                      </span>
                      <Badge
                        tone={issue.state === "open" ? "success" : "neutral"}
                      >
                        {issue.state}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-text-muted">
                      {issue.authorName} · {formatRelative(issue.updatedAt)}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {issue.labels.map((label) => (
                        <Badge key={label} tone="neutral">
                          {label}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      window.open(issue.url, "_blank", "noopener")
                    }
                  >
                    Open
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}

          {tab === "ci" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Card>
                <div className="flex items-center gap-2">
                  <CiIcon status={repo.ciStatus} />
                  <h3 className="text-sm font-semibold text-text">
                    Repository pipeline
                  </h3>
                </div>
                <p className="mt-2 text-sm text-text-secondary">
                  Latest CI status on default branch{" "}
                  <span className="font-mono text-xs">{repo.defaultBranch}</span>
                  .
                </p>
                <Badge className="mt-3" tone={ciTone(repo.ciStatus)} dot>
                  {repo.ciStatus}
                </Badge>
              </Card>
              {ws.pullRequests.slice(0, 4).map((pr) => (
                <Card key={pr.id}>
                  <div className="flex items-center gap-2">
                    <CiIcon status={pr.ciStatus} />
                    <h3 className="text-sm font-semibold text-text">
                      PR #{pr.number}
                    </h3>
                  </div>
                  <p className="mt-1 truncate text-sm text-text-secondary">
                    {pr.title}
                  </p>
                  <Badge className="mt-3" tone={ciTone(pr.ciStatus)} dot>
                    {pr.ciStatus}
                  </Badge>
                </Card>
              ))}
            </div>
          ) : null}
        </>
      )}

      <Dialog
        open={connectOpen}
        onClose={() => !busy && setConnectOpen(false)}
        title={`Connect ${provider === "github" ? "GitHub" : "GitLab"} repository`}
        description="Links a repository record. Use owner/repo format. No remote credentials are stored."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setConnectOpen(false)}
            >
              Cancel
            </Button>
            <Button disabled={busy || !repoName.trim()} onClick={connectRepo}>
              {busy ? "Connecting…" : "Connect"}
            </Button>
          </>
        }
      >
        <label className="block text-xs font-medium text-text-secondary">
          Repository
          <Input
            className="mt-1.5 font-mono text-xs"
            value={repoName}
            onChange={(e) => setRepoName(e.target.value)}
            placeholder="worksphere/cloud-vault-hsm"
          />
        </label>
      </Dialog>

      <Dialog
        open={branchOpen}
        onClose={() => !busy && setBranchOpen(false)}
        title="Create branch"
        description="Records a branch in WorkSphere. Nothing is pushed to the remote provider."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setBranchOpen(false)}
            >
              Cancel
            </Button>
            <Button disabled={busy || !branchName.trim()} onClick={createBranch}>
              Create branch
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block text-xs font-medium text-text-secondary">
            Branch name
            <Input
              className="mt-1.5 font-mono text-xs"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="feature/my-change"
            />
          </label>
          <label className="block text-xs font-medium text-text-secondary">
            From
            <select
              className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm"
              value={branchFrom}
              onChange={(e) => setBranchFrom(e.target.value)}
            >
              {ws.branches.map((b) => (
                <option key={b.id} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Dialog>

      <Dialog
        open={prOpen}
        onClose={() => !busy && setPrOpen(false)}
        title="Create pull request"
        description="Creates a pull-request record in WorkSphere. Nothing is opened on the remote provider."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setPrOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={busy || !prTitle.trim() || !prSource}
              onClick={createPr}
            >
              Create PR
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block text-xs font-medium text-text-secondary">
            Title
            <Input
              className="mt-1.5"
              value={prTitle}
              onChange={(e) => setPrTitle(e.target.value)}
              placeholder="Fix authentication middleware"
            />
          </label>
          <label className="block text-xs font-medium text-text-secondary">
            Source branch
            <select
              className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm font-mono"
              value={prSource}
              onChange={(e) => setPrSource(e.target.value)}
            >
              <option value="">Select branch</option>
              {ws.branches
                .filter((b) => !b.protected)
                .map((b) => (
                  <option key={b.id} value={b.name}>
                    {b.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-text-secondary">
            Target branch
            <select
              className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm font-mono"
              value={prTarget}
              onChange={(e) => setPrTarget(e.target.value)}
            >
              {ws.branches.map((b) => (
                <option key={b.id} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Dialog>

      <Drawer
        open={Boolean(selectedPr)}
        onClose={() => setSelectedPr(null)}
        title={
          selectedPr
            ? `PR #${selectedPr.number} · ${selectedPr.title}`
            : "Pull request"
        }
      >
        {selectedPr ? (
          <div className="space-y-4 p-4">
            <div className="flex flex-wrap gap-2">
              <Badge tone={prTone(selectedPr.status)}>
                {selectedPr.reviewLabel ?? prLabel(selectedPr.status)}
              </Badge>
              <Badge tone={ciTone(selectedPr.ciStatus)} dot>
                CI {selectedPr.ciStatus}
              </Badge>
            </div>
            <dl className="grid gap-3 text-sm">
              <div>
                <dt className="text-xs text-text-muted">Author</dt>
                <dd className="text-text">{selectedPr.authorName}</dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Branches</dt>
                <dd className="font-mono text-xs text-text">
                  {selectedPr.sourceBranch} → {selectedPr.targetBranch}
                </dd>
              </div>
              {selectedPr.linkedTaskKey ? (
                <div>
                  <dt className="text-xs text-text-muted">Linked task</dt>
                  <dd className="text-text">{selectedPr.linkedTaskKey}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-xs text-text-muted">Updated</dt>
                <dd className="text-text">
                  {formatRelative(selectedPr.updatedAt)}
                </dd>
              </div>
            </dl>
            <p className="rounded-[6px] border border-border bg-surface-subtle px-3 py-2 text-xs text-text-muted">
              Opening the remote URL is optional and does not imply a live
              integration session.
            </p>
            <Button
              leftIcon={<ExternalLink className="size-3.5" />}
              onClick={() =>
                window.open(selectedPr.url, "_blank", "noopener")
              }
            >
              View PR
            </Button>
          </div>
        ) : null}
      </Drawer>

      {toast}
        </>
      )}
    </div>
  );
}
