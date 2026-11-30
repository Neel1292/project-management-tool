import type {
  JiraIssue,
  JiraRemoteProject,
  ProjectJiraLink,
  ProjectJiraWorkspace,
} from "@/lib/types";

/** Mock remote Jira projects available when org Jira is connected */
export const jiraRemoteProjects: JiraRemoteProject[] = [
  {
    id: "jira-proj-cvh",
    key: "CVH",
    name: "Cloud Vault & HSM",
    url: "https://worksphere.atlassian.net/browse/CVH",
  },
  {
    id: "jira-proj-pay",
    key: "PAY",
    name: "Payment Platform",
    url: "https://worksphere.atlassian.net/browse/PAY",
  },
  {
    id: "jira-proj-ops",
    key: "OPS",
    name: "Platform Operations",
    url: "https://worksphere.atlassian.net/browse/OPS",
  },
];

function issuesForKey(key: string): JiraIssue[] {
  const now = Date.now();
  const site = "https://worksphere.atlassian.net/browse";
  if (key === "CVH") {
    return [
      {
        id: "ji-cvh-128",
        key: "CVH-128",
        title: "HSM rotate audit",
        priority: "high",
        status: "in_progress",
        assigneeName: "Alex Morgan",
        labels: ["vault", "security"],
        updatedAt: new Date(now - 1800000).toISOString(),
        url: `${site}/CVH-128`,
        linkedTaskId: "task-1",
        linkedTaskKey: "CVH-128",
      },
      {
        id: "ji-cvh-101",
        key: "CVH-101",
        title: "Export audit trail CSV",
        priority: "medium",
        status: "in_review",
        assigneeName: "Jordan Lee",
        labels: ["reports"],
        updatedAt: new Date(now - 3600000 * 6).toISOString(),
        url: `${site}/CVH-101`,
        linkedTaskId: "task-3",
        linkedTaskKey: "CVH-101",
      },
      {
        id: "ji-cvh-140",
        key: "CVH-140",
        title: "Rotate staging HSM credentials",
        priority: "highest",
        status: "blocked",
        assigneeName: "Sam Rivera",
        labels: ["ops", "security"],
        updatedAt: new Date(now - 86400000).toISOString(),
        url: `${site}/CVH-140`,
      },
      {
        id: "ji-cvh-95",
        key: "CVH-95",
        title: "Vault list empty-state copy",
        priority: "low",
        status: "done",
        assigneeName: "Casey Kim",
        labels: ["ux"],
        updatedAt: new Date(now - 86400000 * 4).toISOString(),
        url: `${site}/CVH-95`,
      },
      {
        id: "ji-cvh-150",
        key: "CVH-150",
        title: "Document reveal session TTL",
        priority: "medium",
        status: "to_do",
        assigneeName: "Unassigned",
        labels: ["docs"],
        updatedAt: new Date(now - 3600000 * 12).toISOString(),
        url: `${site}/CVH-150`,
      },
    ];
  }
  if (key === "PAY") {
    return [
      {
        id: "ji-pay-142",
        key: "PAY-142",
        title: "Webhook retry",
        priority: "high",
        status: "in_progress",
        assigneeName: "Sam Rivera",
        labels: ["payments", "reliability"],
        updatedAt: new Date(now - 7200000).toISOString(),
        url: `${site}/PAY-142`,
        linkedTaskId: "task-2",
        linkedTaskKey: "PAY-142",
      },
      {
        id: "ji-pay-130",
        key: "PAY-130",
        title: "Idempotent capture API",
        priority: "medium",
        status: "to_do",
        assigneeName: "Jordan Lee",
        labels: ["api"],
        updatedAt: new Date(now - 86400000 * 2).toISOString(),
        url: `${site}/PAY-130`,
      },
      {
        id: "ji-pay-118",
        key: "PAY-118",
        title: "Settlement report timezone fix",
        priority: "low",
        status: "done",
        assigneeName: "Alex Morgan",
        labels: ["reports"],
        updatedAt: new Date(now - 86400000 * 9).toISOString(),
        url: `${site}/PAY-118`,
      },
    ];
  }
  return [
    {
      id: "ji-ops-12",
      key: "OPS-12",
      title: "On-call rotation handbook",
      priority: "medium",
      status: "to_do",
      assigneeName: "Riley Chen",
      labels: ["docs"],
      updatedAt: new Date(now - 86400000).toISOString(),
      url: `${site}/OPS-12`,
    },
  ];
}

function emptyJiraWorkspace(): ProjectJiraWorkspace {
  return { link: null, issues: [] };
}

function buildJiraWorkspace(link: ProjectJiraLink): ProjectJiraWorkspace {
  return {
    link: { ...link },
    issues: issuesForKey(link.jiraProjectKey).map((i) => ({
      ...i,
      labels: [...i.labels],
    })),
  };
}

/** Mutable store: WorkSphere projectId → Jira workspace */
export const projectJiraStore: Record<string, ProjectJiraWorkspace> = {
  "proj-1": buildJiraWorkspace({
    id: "jlink-1",
    projectId: "proj-1",
    jiraProjectId: "jira-proj-cvh",
    jiraProjectKey: "CVH",
    jiraProjectName: "Cloud Vault & HSM",
    siteUrl: "https://worksphere.atlassian.net",
    connectedAt: new Date(Date.now() - 86400000 * 15).toISOString(),
    connectedById: "user-1",
    lastSyncAt: new Date(Date.now() - 1200000).toISOString(),
    isMock: true,
  }),
  "proj-2": buildJiraWorkspace({
    id: "jlink-2",
    projectId: "proj-2",
    jiraProjectId: "jira-proj-pay",
    jiraProjectKey: "PAY",
    jiraProjectName: "Payment Platform",
    siteUrl: "https://worksphere.atlassian.net",
    connectedAt: new Date(Date.now() - 86400000 * 6).toISOString(),
    connectedById: "user-2",
    lastSyncAt: new Date(Date.now() - 3600000).toISOString(),
    isMock: true,
  }),
  "proj-3": emptyJiraWorkspace(),
  "proj-4": emptyJiraWorkspace(),
};

export function ensureProjectJira(projectId: string): ProjectJiraWorkspace {
  if (!projectJiraStore[projectId]) {
    projectJiraStore[projectId] = emptyJiraWorkspace();
  }
  return projectJiraStore[projectId];
}

export function createJiraLink(
  projectId: string,
  remote: JiraRemoteProject,
): ProjectJiraLink {
  return {
    id: `jlink-${Date.now()}`,
    projectId,
    jiraProjectId: remote.id,
    jiraProjectKey: remote.key,
    jiraProjectName: remote.name,
    siteUrl: "https://worksphere.atlassian.net",
    connectedAt: new Date().toISOString(),
    connectedById: "user-1",
    lastSyncAt: new Date().toISOString(),
    isMock: true,
  };
}

export { buildJiraWorkspace, emptyJiraWorkspace, issuesForKey };
