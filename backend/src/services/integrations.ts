import type {
  GitBranch,
  GitProvider,
  GitPullRequest,
  GlobalIntegrationConnection,
  IntegrationCatalogItem,
  IntegrationProvider,
  JiraIssue,
  JiraRemoteProject,
  MiroBoard,
  ProjectGitWorkspace,
  ProjectJiraWorkspace,
  ProjectMiroWorkspace,
  User,
} from "@frontend/lib/types";
import {
  buildWorkspace,
  createMockRepo,
  emptyWorkspace,
} from "@frontend/lib/mock/integrations";
import {
  buildJiraWorkspace,
  createJiraLink,
  emptyJiraWorkspace,
} from "@frontend/lib/mock/jira";
import { createCustomMiroBoard } from "@frontend/lib/mock/miro";
import { newId, nowIso } from "../domain/ids";
import { badRequest, conflict, notFound } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import { findAll, findOneWhere, updateWhere } from "../database/repositories/repo";
import * as projectsRepo from "../database/repositories/projects";
import * as audit from "./audit";

/**
 * Integrations — GitHub, GitLab, Jira and Miro.
 *
 * Phase 21 stores *linkage and local state*, not remote data: there is no OAuth
 * handshake and no outbound API call. Every response carries `isMock: true` so
 * the UI cannot present it as a live connection, and each workspace object
 * carries its synthetic branch/PR/issue fixtures seeded at connect time.
 *
 * Phase 24's job is to replace the factories imported here with real provider
 * clients. Because they are confined to `connect*` functions, the rest of this
 * module keeps working unchanged.
 *
 * ## Where things live since Phase 6
 *
 * - Per-project workspaces (`projectGit`, `projectJira`, `projectMiro`) are
 *   embedded on the project document and read/written through `projectsRepo`.
 * - Organization rows (`globalConnections`, `integrationCatalog`,
 *   `jiraRemoteProjects`, `miroAvailableBoards`) are their own collections.
 *
 * The old code mutated the in-memory workspace object through `mutate()`;
 * every function here is therefore `async` and performs an explicit
 * read-modify-write of the workspace it changes.
 */

/** The `{ github, gitlab }` map embedded on a project document. */
type GitMap = Partial<Record<GitProvider, ProjectGitWorkspace>>;

/** The stored git map for a project (empty when none was ever written). */
async function gitMap(projectId: string): Promise<GitMap> {
  return (await projectsRepo.getProjectGit<GitMap>(projectId)) ?? {};
}

/** One provider's workspace, defaulting to an empty slot like the old lazy map. */
async function gitSlot(
  projectId: string,
  provider: GitProvider,
): Promise<ProjectGitWorkspace> {
  const map = await gitMap(projectId);
  return map[provider] ?? emptyWorkspace();
}

/** Writes one provider's workspace back into the embedded map. */
async function saveGitSlot(
  projectId: string,
  provider: GitProvider,
  workspace: ProjectGitWorkspace,
): Promise<void> {
  const map = await gitMap(projectId);
  map[provider] = workspace;
  await projectsRepo.setProjectGit(projectId, map);
}

async function jiraSlot(projectId: string): Promise<ProjectJiraWorkspace> {
  return (
    (await projectsRepo.getProjectJira<ProjectJiraWorkspace>(projectId)) ??
    emptyJiraWorkspace()
  );
}

async function miroSlot(projectId: string): Promise<ProjectMiroWorkspace> {
  return (
    (await projectsRepo.getProjectMiro<ProjectMiroWorkspace>(projectId)) ?? {
      boards: [],
    }
  );
}

/** Connection row for a provider, or 404 if the provider is not in the catalog. */
async function connectionRow(
  provider: IntegrationProvider,
): Promise<GlobalIntegrationConnection> {
  const row = await findOneWhere<GlobalIntegrationConnection>(
    COLLECTIONS.globalConnections,
    { provider },
  );
  if (!row) throw notFound(`Unknown integration provider: ${provider}.`);
  return row;
}

export async function isGloballyConnected(
  provider: IntegrationProvider,
): Promise<boolean> {
  const row = await findOneWhere<GlobalIntegrationConnection>(
    COLLECTIONS.globalConnections,
    { provider, status: "connected" },
  );
  return row !== null;
}

const DEFAULT_ACCOUNT_LABELS: Partial<Record<IntegrationProvider, string>> = {
  github: "worksphere-org",
  gitlab: "worksphere-gitlab",
  jira: "worksphere.atlassian.net",
  miro: "worksphere-team",
};

function defaultAccountLabel(provider: IntegrationProvider): string {
  return DEFAULT_ACCOUNT_LABELS[provider] ?? `${provider}-account`;
}

/* ---------------------------------------------------------------- catalog -- */

export async function listCatalog(): Promise<IntegrationCatalogItem[]> {
  return findAll<IntegrationCatalogItem>(COLLECTIONS.integrationCatalog);
}

export async function listGlobalConnections(): Promise<
  GlobalIntegrationConnection[]
> {
  return findAll<GlobalIntegrationConnection>(COLLECTIONS.globalConnections);
}

export async function connectGlobal(
  actor: User,
  provider: IntegrationProvider,
  accountLabel?: string,
): Promise<GlobalIntegrationConnection> {
  const catalog = await findOneWhere<IntegrationCatalogItem>(
    COLLECTIONS.integrationCatalog,
    { provider },
  );
  if (!catalog) throw notFound(`Unknown integration provider: ${provider}.`);
  if (!catalog.phaseReady) {
    throw conflict(`${catalog.name} is not available in this phase.`);
  }

  const row = await connectionRow(provider);
  const connectedAt = nowIso();
  const changes: Record<string, unknown> = {
    status: "connected",
    accountLabel: accountLabel?.trim() || defaultAccountLabel(provider),
    connectedAt,
    connectedById: actor.id,
    lastSyncAt: connectedAt,
    // `undefined` clears the field ($unset), matching the old `= undefined`.
    errorMessage: undefined,
    isMock: true,
  };
  await updateWhere(COLLECTIONS.globalConnections, { provider }, changes);

  const label = (changes.accountLabel as string | undefined) ?? catalog.name;
  await audit.record({
    userId: actor.id,
    action: "integration.connected",
    summary: `${actor.name} connected ${catalog.name}`,
    resourceType: "integration",
    resourceId: provider,
    resourceLabel: label,
  });

  return { ...row, ...changes } as GlobalIntegrationConnection;
}

export async function disconnectGlobal(
  actor: User,
  provider: IntegrationProvider,
): Promise<GlobalIntegrationConnection> {
  const row = await connectionRow(provider);
  const catalog = await findOneWhere<IntegrationCatalogItem>(
    COLLECTIONS.integrationCatalog,
    { provider },
  );

  const changes: Record<string, unknown> = {
    status: "available",
    accountLabel: undefined,
    connectedAt: undefined,
    connectedById: undefined,
    lastSyncAt: undefined,
    errorMessage: undefined,
  };
  await updateWhere(COLLECTIONS.globalConnections, { provider }, changes);

  await audit.record({
    userId: actor.id,
    action: "integration.disconnected",
    summary: `${actor.name} disconnected ${catalog?.name ?? provider}`,
    resourceType: "integration",
    resourceId: provider,
    resourceLabel: catalog?.name ?? provider,
  });

  return { ...row, ...changes } as GlobalIntegrationConnection;
}

/* -------------------------------------------------------------------- git -- */

export async function getProjectGit(
  projectId: string,
  provider: GitProvider,
): Promise<ProjectGitWorkspace> {
  return cloneWorkspace(await gitSlot(projectId, provider));
}

export async function listProjectGit(
  projectId: string,
): Promise<Record<GitProvider, ProjectGitWorkspace>> {
  const map = await gitMap(projectId);
  return {
    github: cloneWorkspace(map.github ?? emptyWorkspace()),
    gitlab: cloneWorkspace(map.gitlab ?? emptyWorkspace()),
  };
}

/** Structured-clones so a caller can never mutate stored state by reference. */
function cloneWorkspace(workspace: ProjectGitWorkspace): ProjectGitWorkspace {
  return {
    repository: workspace.repository ? { ...workspace.repository } : null,
    branches: workspace.branches.map((branch) => ({ ...branch })),
    pullRequests: workspace.pullRequests.map((pr) => ({ ...pr })),
    commits: workspace.commits.map((commit) => ({ ...commit })),
    issues: workspace.issues.map((issue) => ({ ...issue, labels: [...issue.labels] })),
  };
}

export async function connectProjectRepo(
  actor: User,
  input: { projectId: string; provider: GitProvider; fullName: string },
): Promise<ProjectGitWorkspace> {
  const fullName = input.fullName.trim();
  if (!fullName.includes("/")) {
    throw badRequest("Use owner/repo format (e.g. worksphere/app).");
  }

  const workspace = buildWorkspace(
    createMockRepo(input.projectId, input.provider, fullName),
  );
  await saveGitSlot(input.projectId, input.provider, workspace);

  await audit.record({
    userId: actor.id,
    action: "integration.connected",
    summary: `${actor.name} connected ${input.provider} repository ${fullName}`,
    resourceType: "integration",
    resourceId: input.provider,
    resourceLabel: fullName,
    projectId: input.projectId,
  });

  return cloneWorkspace(workspace);
}

export async function disconnectProjectRepo(
  actor: User,
  projectId: string,
  provider: GitProvider,
): Promise<ProjectGitWorkspace> {
  const workspace = emptyWorkspace();
  await saveGitSlot(projectId, provider, workspace);

  await audit.record({
    userId: actor.id,
    action: "integration.disconnected",
    summary: `${actor.name} disconnected the ${provider} repository`,
    resourceType: "integration",
    resourceId: provider,
    resourceLabel: provider,
    projectId,
  });

  return cloneWorkspace(workspace);
}

export async function createBranch(
  actor: User,
  input: { projectId: string; provider: GitProvider; name: string; from?: string },
): Promise<GitBranch> {
  const workspace = await gitSlot(input.projectId, input.provider);
  if (!workspace.repository) {
    throw badRequest("Connect a repository first.");
  }

  const name = input.name.trim().replace(/\s+/g, "-");
  if (!name) throw badRequest("Branch name is required.");
  if (workspace.branches.some((branch) => branch.name === name)) {
    throw conflict("A branch with that name already exists.");
  }

  const from = input.from ?? workspace.repository.defaultBranch;
  const base = workspace.branches.find((branch) => branch.name === from);
  const branch: GitBranch = {
    id: newId("br"),
    name,
    protected: false,
    lastCommitSha: base?.lastCommitSha ?? "0000000",
    lastCommitMessage: `Branch created from ${from}`,
    lastCommitAt: nowIso(),
    authorName: actor.name,
  };

  workspace.branches = [branch, ...workspace.branches];
  workspace.repository.lastSyncAt = nowIso();
  await saveGitSlot(input.projectId, input.provider, workspace);

  return { ...branch };
}

export async function createPullRequest(
  actor: User,
  input: {
    projectId: string;
    provider: GitProvider;
    title: string;
    sourceBranch: string;
    targetBranch?: string;
  },
): Promise<GitPullRequest> {
  const workspace = await gitSlot(input.projectId, input.provider);
  if (!workspace.repository) {
    throw badRequest("Connect a repository first.");
  }

  const title = input.title.trim();
  if (!title) throw badRequest("Pull request title is required.");
  if (!input.sourceBranch.trim()) {
    throw badRequest("Source branch is required.");
  }

  const target = input.targetBranch ?? workspace.repository.defaultBranch;
  const number =
    workspace.pullRequests.reduce((max, pr) => Math.max(max, pr.number), 0) + 1;

  const pullRequest: GitPullRequest = {
    id: newId("pr"),
    number,
    title,
    status: "open",
    authorName: actor.name,
    sourceBranch: input.sourceBranch,
    targetBranch: target,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    url: `${workspace.repository.url}/pull/${number}`,
    ciStatus: "pending",
    reviewLabel: "Awaiting review",
  };

  workspace.pullRequests = [pullRequest, ...workspace.pullRequests];
  workspace.repository.lastSyncAt = nowIso();
  workspace.repository.ciStatus = "pending";
  await saveGitSlot(input.projectId, input.provider, workspace);

  return { ...pullRequest };
}

export async function syncProjectRepo(
  projectId: string,
  provider: GitProvider,
): Promise<ProjectGitWorkspace> {
  const workspace = await gitSlot(projectId, provider);
  if (!workspace.repository) {
    throw notFound("No repository is connected for this project.");
  }
  workspace.repository.lastSyncAt = nowIso();
  await saveGitSlot(projectId, provider, workspace);
  return cloneWorkspace(workspace);
}

/* ------------------------------------------------------------------- jira -- */

export async function listJiraRemoteProjects(): Promise<JiraRemoteProject[]> {
  if (!(await isGloballyConnected("jira"))) return [];
  return findAll<JiraRemoteProject>(COLLECTIONS.jiraRemoteProjects);
}

function cloneJira(workspace: ProjectJiraWorkspace): ProjectJiraWorkspace {
  return {
    link: workspace.link ? { ...workspace.link } : null,
    issues: workspace.issues.map((issue) => ({ ...issue, labels: [...issue.labels] })),
  };
}

export async function getProjectJira(
  projectId: string,
): Promise<ProjectJiraWorkspace> {
  return cloneJira(await jiraSlot(projectId));
}

export async function connectProjectJira(
  actor: User,
  input: { projectId: string; jiraProjectId: string },
): Promise<ProjectJiraWorkspace> {
  if (!(await isGloballyConnected("jira"))) {
    throw conflict("Connect Jira at the organization level first.");
  }

  const remote = await findOneWhere<JiraRemoteProject>(
    COLLECTIONS.jiraRemoteProjects,
    { id: input.jiraProjectId },
  );
  if (!remote) throw notFound("Jira project not found.");

  const workspace = buildJiraWorkspace(createJiraLink(input.projectId, remote));
  await projectsRepo.setProjectJira(input.projectId, workspace);

  await audit.record({
    userId: actor.id,
    action: "integration.connected",
    summary: `${actor.name} linked Jira project ${remote.key}`,
    resourceType: "integration",
    resourceId: "jira",
    resourceLabel: remote.key,
    projectId: input.projectId,
  });

  return cloneJira(workspace);
}

export async function disconnectProjectJira(
  actor: User,
  projectId: string,
): Promise<ProjectJiraWorkspace> {
  const workspace = emptyJiraWorkspace();
  await projectsRepo.setProjectJira(projectId, workspace);

  await audit.record({
    userId: actor.id,
    action: "integration.disconnected",
    summary: `${actor.name} unlinked Jira`,
    resourceType: "integration",
    resourceId: "jira",
    resourceLabel: "Jira",
    projectId,
  });

  return cloneJira(workspace);
}

export async function syncProjectJira(
  projectId: string,
): Promise<ProjectJiraWorkspace> {
  const workspace = await jiraSlot(projectId);
  if (!workspace.link) throw notFound("No Jira project is linked.");
  workspace.link.lastSyncAt = nowIso();
  await projectsRepo.setProjectJira(projectId, workspace);
  return cloneJira(workspace);
}

export async function listProjectJiraIssues(projectId: string): Promise<JiraIssue[]> {
  const workspace = await jiraSlot(projectId);
  return workspace.issues.map((issue) => ({
    ...issue,
    labels: [...issue.labels],
  }));
}

/* ------------------------------------------------------------------- miro -- */

export async function listAvailableMiroBoards(): Promise<MiroBoard[]> {
  if (!(await isGloballyConnected("miro"))) return [];
  return findAll<MiroBoard>(COLLECTIONS.miroAvailableBoards);
}

function cloneMiro(workspace: ProjectMiroWorkspace): ProjectMiroWorkspace {
  return { boards: workspace.boards.map((board) => ({ ...board })) };
}

export async function getProjectMiro(
  projectId: string,
): Promise<ProjectMiroWorkspace> {
  return cloneMiro(await miroSlot(projectId));
}

export async function addProjectMiroBoard(
  actor: User,
  input: {
    projectId: string;
    /** Attach from the available catalog. */
    availableBoardId?: string;
    /** Or create a named board. */
    name?: string;
  },
): Promise<ProjectMiroWorkspace> {
  if (!(await isGloballyConnected("miro"))) {
    throw conflict("Connect Miro at the organization level first.");
  }

  const workspace = await miroSlot(input.projectId);
  let board: MiroBoard | undefined;

  if (input.availableBoardId) {
    const source = await findOneWhere<MiroBoard>(
      COLLECTIONS.miroAvailableBoards,
      { id: input.availableBoardId },
    );
    if (!source) throw notFound("Board not found in the Miro catalog.");
    if (
      workspace.boards.some(
        (entry) => entry.url === source.url || entry.name === source.name,
      )
    ) {
      throw conflict("That board is already linked to this project.");
    }
    board = { ...source, id: newId("miro-link"), updatedAt: nowIso() };
  } else if (input.name?.trim()) {
    board = createCustomMiroBoard(input.name, actor.name);
  } else {
    throw badRequest("Select a board or enter a name.");
  }

  workspace.boards = [board, ...workspace.boards];
  await projectsRepo.setProjectMiro(input.projectId, workspace);

  return cloneMiro(workspace);
}

export async function removeProjectMiroBoard(
  actor: User,
  projectId: string,
  boardId: string,
): Promise<ProjectMiroWorkspace> {
  const workspace = await miroSlot(projectId);
  const next = workspace.boards.filter((board) => board.id !== boardId);
  if (next.length === workspace.boards.length) {
    throw notFound("Board not found.");
  }

  workspace.boards = next;
  await projectsRepo.setProjectMiro(projectId, workspace);

  await audit.record({
    userId: actor.id,
    action: "integration.disconnected",
    summary: `${actor.name} unlinked a Miro board`,
    resourceType: "integration",
    resourceId: "miro",
    resourceLabel: boardId,
    projectId,
  });

  return cloneMiro(workspace);
}

export async function disconnectAllProjectMiro(
  actor: User,
  projectId: string,
): Promise<ProjectMiroWorkspace> {
  await projectsRepo.setProjectMiro(projectId, { boards: [] });

  await audit.record({
    userId: actor.id,
    action: "integration.disconnected",
    summary: `${actor.name} unlinked all Miro boards`,
    resourceType: "integration",
    resourceId: "miro",
    resourceLabel: "Miro",
    projectId,
  });

  return { boards: [] };
}
