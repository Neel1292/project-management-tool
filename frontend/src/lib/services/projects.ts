import { api, attempt, ensureSession } from "@/lib/api/http";
import type {
  ActivityItem,
  Project,
  ProjectStatus,
  SetupGuide,
  User,
} from "@/lib/types";

/** Projects, their roster, activity feed and setup guide. */

async function list(status?: ProjectStatus | "all"): Promise<Project[]> {
  await ensureSession();
  const query = status && status !== "all" ? `?status=${status}` : "";
  return api.get<Project[]>(`/projects${query}`);
}

export const projectService = {
  list,

  async getById(id: string): Promise<Project | undefined> {
    await ensureSession();
    try {
      return await api.get<Project>(`/projects/${id}`);
    } catch {
      return undefined;
    }
  },

  async create(input: Partial<Project>): Promise<Project> {
    await ensureSession();
    return api.post<Project>("/projects", input);
  },

  update: (id: string, patch: Partial<Project>) =>
    attempt(() => api.patch<Project>(`/projects/${id}`, patch)),

  remove: (id: string) => attempt(() => api.delete<{ ok: true }>(`/projects/${id}`)),

  listMembers: async (projectId: string): Promise<User[]> => {
    await ensureSession();
    return api.get<User[]>(`/projects/${projectId}/members`);
  },

  /**
   * Adds an existing organization member to a project.
   *
   * "Existing" is the constraint that matters: this attaches someone who is
   * already in the org, it does not create an account. Account creation is a
   * separate concern with its own route.
   */
  addMember: (projectId: string, userId: string) =>
    attempt(() => api.post<Project>(`/projects/${projectId}/members`, { userId })),

  /**
   * Removes a member, their project role and their back-reference in one call.
   *
   * The API refuses when the target is the project manager, so the caller should
   * surface that message rather than pre-empting it with its own guess.
   */
  removeMember: (projectId: string, userId: string) =>
    attempt(() => api.delete<Project>(`/projects/${projectId}/members/${userId}`)),

  /**
 * Recent activity for a project.
 *
 * Defaults to 20 rather than 0. It used to default to `0`, which the API read as
 * "no limit", so opening a project's Overview fetched the *entire* activity
 * history — a list that grows on every task move, comment and secret reveal. The
 * API now clamps `0` to its maximum, but an explicit bound is both faster and
 * clearer about intent.
 */
listActivity: async (projectId: string, limit = 20): Promise<ActivityItem[]> => {
    await ensureSession();
    return api.get<ActivityItem[]>(`/projects/${projectId}/activity?limit=${limit}`);
  },
};

export const setupGuideService = {
  /** Returns undefined when a project has no guide authored yet. */
  async getByProject(projectId: string): Promise<SetupGuide | undefined> {
    await ensureSession();
    const guide = await api.get<SetupGuide | null>(`/projects/${projectId}/setup-guide`);
    return guide ?? undefined;
  },
};