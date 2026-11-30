import { api, attempt, ensureSession } from "@/lib/api/http";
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
} from "@/lib/types";

/**
 * Integrations.
 *
 * Every payload is flagged `isMock: true` by the API — Phase 21 stores linkage
 * and local state, with no OAuth handshake and no outbound provider calls. The
 * UI must keep labelling these as not-live.
 */

async function git(projectId: string): Promise<Record<GitProvider, ProjectGitWorkspace>> {
  await ensureSession();
  return api.get<Record<GitProvider, ProjectGitWorkspace>>(
    `/projects/${projectId}/integrations/git`,
  );
}

export const integrationService = {
  async listCatalog(): Promise<IntegrationCatalogItem[]> {
    await ensureSession();
    return api.get<IntegrationCatalogItem[]>("/integrations/catalog");
  },

  async listGlobalConnections(): Promise<GlobalIntegrationConnection[]> {
    await ensureSession();
    return api.get<GlobalIntegrationConnection[]>("/integrations/connections");
  },

  isProviderConnected: async (provider: IntegrationProvider): Promise<boolean> => {
    await ensureSession();
    const { connected } = await api.get<{ connected: boolean }>(
      `/integrations/connections/${provider}/status`,
    );
    return connected;
  },

  connectGlobal: (provider: IntegrationProvider, accountLabel?: string) =>
    attempt(() =>
      api.post<GlobalIntegrationConnection>(`/integrations/connections/${provider}`, {
        accountLabel,
      }),
    ),

  disconnectGlobal: (provider: IntegrationProvider) =>
    attempt(() => api.delete<GlobalIntegrationConnection>(`/integrations/connections/${provider}`)),

  listProjectGit: git,

  async getProjectGit(projectId: string, provider: GitProvider): Promise<ProjectGitWorkspace> {
    await ensureSession();
    return api.get<ProjectGitWorkspace>(`/projects/${projectId}/integrations/git/${provider}`);
  },

  connectProjectRepo: (input: { projectId: string; provider: GitProvider; fullName: string }) =>
    attempt(() =>
      api.post<ProjectGitWorkspace>(
        `/projects/${input.projectId}/integrations/git/${input.provider}/repository`,
        { fullName: input.fullName },
      ),
    ),

  disconnectProjectRepo: (projectId: string, provider: GitProvider) =>
    attempt(() =>
      api.delete<ProjectGitWorkspace>(
        `/projects/${projectId}/integrations/git/${provider}/repository`,
      ),
    ),

  createBranch: (input: { projectId: string; provider: GitProvider; name: string; from?: string }) =>
    attempt(() =>
      api.post<GitBranch>(
        `/projects/${input.projectId}/integrations/git/${input.provider}/branches`,
        { name: input.name, from: input.from },
      ),
    ),

  createPullRequest: (input: {
    projectId: string;
    provider: GitProvider;
    title: string;
    sourceBranch: string;
    targetBranch?: string;
  }) =>
    attempt(() =>
      api.post<GitPullRequest>(
        `/projects/${input.projectId}/integrations/git/${input.provider}/pull-requests`,
        {
          title: input.title,
          sourceBranch: input.sourceBranch,
          targetBranch: input.targetBranch,
        },
      ),
    ),

  syncProjectRepo: (projectId: string, provider: GitProvider) =>
    attempt(() =>
      api.post<ProjectGitWorkspace>(
        `/projects/${projectId}/integrations/git/${provider}/sync`,
      ),
    ),

  async listJiraRemoteProjects(): Promise<JiraRemoteProject[]> {
    await ensureSession();
    return api.get<JiraRemoteProject[]>("/integrations/jira/remote-projects");
  },

  async getProjectJira(projectId: string): Promise<ProjectJiraWorkspace> {
    await ensureSession();
    return api.get<ProjectJiraWorkspace>(`/projects/${projectId}/integrations/jira`);
  },

  connectProjectJira: (input: { projectId: string; jiraProjectId: string }) =>
    attempt(() =>
      api.post<ProjectJiraWorkspace>(`/projects/${input.projectId}/integrations/jira`, {
        jiraProjectId: input.jiraProjectId,
      }),
    ),

  disconnectProjectJira: (projectId: string) =>
    attempt(() =>
      api.delete<ProjectJiraWorkspace>(`/projects/${projectId}/integrations/jira`),
    ),

  syncProjectJira: (projectId: string) =>
    attempt(() => api.post<ProjectJiraWorkspace>(`/projects/${projectId}/integrations/jira/sync`)),

  async listProjectJiraIssues(projectId: string): Promise<JiraIssue[]> {
    await ensureSession();
    return api.get<JiraIssue[]>(`/projects/${projectId}/integrations/jira/issues`);
  },

  async listAvailableMiroBoards(): Promise<MiroBoard[]> {
    await ensureSession();
    return api.get<MiroBoard[]>("/integrations/miro/available-boards");
  },

  async getProjectMiro(projectId: string): Promise<ProjectMiroWorkspace> {
    await ensureSession();
    return api.get<ProjectMiroWorkspace>(`/projects/${projectId}/integrations/miro`);
  },

  addProjectMiroBoard: (input: { projectId: string; availableBoardId?: string; name?: string }) =>
    attempt(() =>
      api.post<ProjectMiroWorkspace>(`/projects/${input.projectId}/integrations/miro/boards`, {
        availableBoardId: input.availableBoardId,
        name: input.name,
      }),
    ),

  removeProjectMiroBoard: (projectId: string, boardId: string) =>
    attempt(() =>
      api.delete<ProjectMiroWorkspace>(
        `/projects/${projectId}/integrations/miro/boards/${boardId}`,
      ),
    ),

  disconnectAllProjectMiro: (projectId: string) =>
    attempt(() =>
      api.delete<ProjectMiroWorkspace>(`/projects/${projectId}/integrations/miro`),
    ),
};