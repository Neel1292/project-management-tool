import type {
  GitBranch,
  GitCommit,
  GitIssue,
  GitPullRequest,
  GitRepositoryLink,
  GlobalIntegrationConnection,
  IntegrationCatalogItem,
  ProjectGitWorkspace,
} from "@/lib/types";

export const integrationCatalog: IntegrationCatalogItem[] = [
  {
    provider: "github",
    name: "GitHub",
    category: "development",
    description:
      "Link repositories, sync pull requests, branches, commits, and CI status.",
    supportsGlobal: true,
    supportsProject: true,
    phaseReady: true,
  },
  {
    provider: "gitlab",
    name: "GitLab",
    category: "development",
    description:
      "Connect GitLab projects for merge requests, pipelines, and issues.",
    supportsGlobal: true,
    supportsProject: true,
    phaseReady: true,
  },
  {
    provider: "jira",
    name: "Jira",
    category: "project_management",
    description: "Sync issues and statuses with Jira Cloud projects.",
    supportsGlobal: true,
    supportsProject: true,
    phaseReady: true,
  },
  {
    provider: "miro",
    name: "Miro",
    category: "design",
    description: "Attach design boards to projects for workshops and journeys.",
    supportsGlobal: true,
    supportsProject: true,
    phaseReady: true,
  },
  {
    provider: "slack",
    name: "Slack",
    category: "communication",
    description: "Channel notifications for announcements and task events.",
    supportsGlobal: true,
    supportsProject: false,
    phaseReady: false,
  },
  {
    provider: "google_drive",
    name: "Google Drive",
    category: "storage",
    description: "Link Drive folders for document collaboration.",
    supportsGlobal: true,
    supportsProject: true,
    phaseReady: false,
  },
];

export const globalConnections: GlobalIntegrationConnection[] = [
  {
    id: "gint-github",
    provider: "github",
    status: "connected",
    accountLabel: "worksphere-org",
    connectedAt: new Date(Date.now() - 86400000 * 12).toISOString(),
    connectedById: "user-5",
    lastSyncAt: new Date(Date.now() - 1800000).toISOString(),
    isMock: true,
  },
  {
    id: "gint-gitlab",
    provider: "gitlab",
    status: "available",
    isMock: true,
  },
  {
    id: "gint-jira",
    provider: "jira",
    status: "connected",
    accountLabel: "worksphere.atlassian.net",
    connectedAt: new Date(Date.now() - 86400000 * 18).toISOString(),
    connectedById: "user-5",
    lastSyncAt: new Date(Date.now() - 900000).toISOString(),
    isMock: true,
  },
  {
    id: "gint-miro",
    provider: "miro",
    status: "connected",
    accountLabel: "worksphere-team",
    connectedAt: new Date(Date.now() - 86400000 * 10).toISOString(),
    connectedById: "user-4",
    lastSyncAt: new Date(Date.now() - 2400000).toISOString(),
    isMock: true,
  },
  {
    id: "gint-slack",
    provider: "slack",
    status: "available",
    isMock: true,
  },
  {
    id: "gint-drive",
    provider: "google_drive",
    status: "available",
    isMock: true,
  },
];

function branchesFor(repo: string): GitBranch[] {
  const now = Date.now();
  return [
    {
      id: `${repo}-main`,
      name: "main",
      protected: true,
      lastCommitSha: "a3f91c2",
      lastCommitMessage: "chore: release prep",
      lastCommitAt: new Date(now - 3600000 * 5).toISOString(),
      authorName: "Alex Morgan",
    },
    {
      id: `${repo}-develop`,
      name: "develop",
      protected: true,
      lastCommitSha: "b8e02d1",
      lastCommitMessage: "Merge feature/hsm-audit",
      lastCommitAt: new Date(now - 3600000 * 2).toISOString(),
      authorName: "Jordan Lee",
    },
    {
      id: `${repo}-feat`,
      name: "feature/cvh-128-hsm-audit",
      protected: false,
      lastCommitSha: "c4d11e9",
      lastCommitMessage: "Wire HSM rotate audit events",
      lastCommitAt: new Date(now - 1800000).toISOString(),
      authorName: "Alex Morgan",
    },
    {
      id: `${repo}-fix`,
      name: "fix/pay-142-webhook-retry",
      protected: false,
      lastCommitSha: "d9a77b0",
      lastCommitMessage: "Retry transient webhook failures",
      lastCommitAt: new Date(now - 7200000).toISOString(),
      authorName: "Sam Rivera",
    },
  ];
}

function pullRequestsFor(provider: "github" | "gitlab"): GitPullRequest[] {
  const host =
    provider === "github" ? "https://github.com" : "https://gitlab.com";
  const now = Date.now();
  return [
    {
      id: `${provider}-pr-312`,
      number: 312,
      title: "Wire HSM rotate audit events",
      status: "review_requested",
      authorName: "Alex Morgan",
      sourceBranch: "feature/cvh-128-hsm-audit",
      targetBranch: "develop",
      createdAt: new Date(now - 86400000).toISOString(),
      updatedAt: new Date(now - 1800000).toISOString(),
      url: `${host}/worksphere/cloud-vault-hsm/pull/312`,
      linkedTaskKey: "CVH-128",
      ciStatus: "pending",
      reviewLabel: "Review requested",
    },
    {
      id: `${provider}-pr-301`,
      number: 301,
      title: "Export audit trail CSV",
      status: "open",
      authorName: "Jordan Lee",
      sourceBranch: "feature/cvh-101-audit-export",
      targetBranch: "develop",
      createdAt: new Date(now - 86400000 * 3).toISOString(),
      updatedAt: new Date(now - 3600000 * 8).toISOString(),
      url: `${host}/worksphere/cloud-vault-hsm/pull/301`,
      linkedTaskKey: "CVH-101",
      ciStatus: "success",
    },
    {
      id: `${provider}-pr-288`,
      number: 288,
      title: "Harden vault reveal session TTL",
      status: "merged",
      authorName: "Riley Chen",
      sourceBranch: "feature/vault-ttl",
      targetBranch: "main",
      createdAt: new Date(now - 86400000 * 10).toISOString(),
      updatedAt: new Date(now - 86400000 * 7).toISOString(),
      url: `${host}/worksphere/cloud-vault-hsm/pull/288`,
      ciStatus: "success",
    },
  ];
}

function commitsFor(provider: "github" | "gitlab"): GitCommit[] {
  const host =
    provider === "github" ? "https://github.com" : "https://gitlab.com";
  const now = Date.now();
  return [
    {
      id: `${provider}-c1`,
      sha: "c4d11e9",
      message: "Wire HSM rotate audit events",
      authorName: "Alex Morgan",
      committedAt: new Date(now - 1800000).toISOString(),
      branch: "feature/cvh-128-hsm-audit",
      url: `${host}/worksphere/cloud-vault-hsm/commit/c4d11e9`,
    },
    {
      id: `${provider}-c2`,
      sha: "b8e02d1",
      message: "Merge feature/hsm-audit",
      authorName: "Jordan Lee",
      committedAt: new Date(now - 3600000 * 2).toISOString(),
      branch: "develop",
      url: `${host}/worksphere/cloud-vault-hsm/commit/b8e02d1`,
    },
    {
      id: `${provider}-c3`,
      sha: "a3f91c2",
      message: "chore: release prep",
      authorName: "Alex Morgan",
      committedAt: new Date(now - 3600000 * 5).toISOString(),
      branch: "main",
      url: `${host}/worksphere/cloud-vault-hsm/commit/a3f91c2`,
    },
    {
      id: `${provider}-c4`,
      sha: "d9a77b0",
      message: "Retry transient webhook failures",
      authorName: "Sam Rivera",
      committedAt: new Date(now - 7200000).toISOString(),
      branch: "fix/pay-142-webhook-retry",
      url: `${host}/worksphere/cloud-vault-hsm/commit/d9a77b0`,
    },
  ];
}

function issuesFor(provider: "github" | "gitlab"): GitIssue[] {
  const host =
    provider === "github" ? "https://github.com" : "https://gitlab.com";
  const now = Date.now();
  return [
    {
      id: `${provider}-i1`,
      number: 88,
      title: "Document HSM rotate webhook payload",
      state: "open",
      authorName: "Casey Kim",
      labels: ["docs", "security"],
      updatedAt: new Date(now - 3600000 * 4).toISOString(),
      url: `${host}/worksphere/cloud-vault-hsm/issues/88`,
    },
    {
      id: `${provider}-i2`,
      number: 76,
      title: "Flaky CI on vault unit suite",
      state: "open",
      authorName: "Jordan Lee",
      labels: ["ci", "bug"],
      updatedAt: new Date(now - 86400000).toISOString(),
      url: `${host}/worksphere/cloud-vault-hsm/issues/76`,
    },
    {
      id: `${provider}-i3`,
      number: 54,
      title: "Add CODEOWNERS for vault package",
      state: "closed",
      authorName: "Riley Chen",
      labels: ["maintenance"],
      updatedAt: new Date(now - 86400000 * 14).toISOString(),
      url: `${host}/worksphere/cloud-vault-hsm/issues/54`,
    },
  ];
}

function emptyWorkspace(): ProjectGitWorkspace {
  return {
    repository: null,
    branches: [],
    pullRequests: [],
    commits: [],
    issues: [],
  };
}

function buildWorkspace(repo: GitRepositoryLink): ProjectGitWorkspace {
  return {
    repository: { ...repo },
    branches: branchesFor(repo.id),
    pullRequests: pullRequestsFor(repo.provider),
    commits: commitsFor(repo.provider),
    issues: issuesFor(repo.provider),
  };
}

/** Mutable store: projectId → provider → workspace */
export const projectGitStore: Record<
  string,
  Partial<Record<"github" | "gitlab", ProjectGitWorkspace>>
> = {
  "proj-1": {
    github: buildWorkspace({
      id: "repo-cvh-gh",
      projectId: "proj-1",
      provider: "github",
      fullName: "worksphere/cloud-vault-hsm",
      defaultBranch: "main",
      url: "https://github.com/worksphere/cloud-vault-hsm",
      connectedAt: new Date(Date.now() - 86400000 * 20).toISOString(),
      connectedById: "user-1",
      lastSyncAt: new Date(Date.now() - 900000).toISOString(),
      ciStatus: "pending",
      private: true,
      isMock: true,
    }),
    gitlab: emptyWorkspace(),
  },
  "proj-2": {
    github: emptyWorkspace(),
    gitlab: buildWorkspace({
      id: "repo-pay-gl",
      projectId: "proj-2",
      provider: "gitlab",
      fullName: "worksphere/payment-platform",
      defaultBranch: "main",
      url: "https://gitlab.com/worksphere/payment-platform",
      connectedAt: new Date(Date.now() - 86400000 * 8).toISOString(),
      connectedById: "user-2",
      lastSyncAt: new Date(Date.now() - 3600000).toISOString(),
      ciStatus: "success",
      private: true,
      isMock: true,
    }),
  },
  "proj-3": {
    github: emptyWorkspace(),
    gitlab: emptyWorkspace(),
  },
  "proj-4": {
    github: emptyWorkspace(),
    gitlab: emptyWorkspace(),
  },
};

export function ensureProjectGitSlot(projectId: string) {
  if (!projectGitStore[projectId]) {
    projectGitStore[projectId] = {
      github: emptyWorkspace(),
      gitlab: emptyWorkspace(),
    };
  }
  return projectGitStore[projectId];
}

export function createMockRepo(
  projectId: string,
  provider: "github" | "gitlab",
  fullName: string,
): GitRepositoryLink {
  const host =
    provider === "github" ? "https://github.com" : "https://gitlab.com";
  return {
    id: `repo-${provider}-${Date.now()}`,
    projectId,
    provider,
    fullName,
    defaultBranch: "main",
    url: `${host}/${fullName}`,
    connectedAt: new Date().toISOString(),
    connectedById: "user-1",
    lastSyncAt: new Date().toISOString(),
    ciStatus: "success",
    private: true,
    isMock: true,
  };
}

export { buildWorkspace, emptyWorkspace };
