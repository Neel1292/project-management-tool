import { api, attempt, ensureSession } from "@/lib/api/http";
import type {
  Announcement,
  ProjectDocument,
  DashboardData,
  VaultEnvironment,
  VaultItem,
  VaultSecretType,
} from "@/lib/types";

/* ------------------------------------------------------------ dashboard -- */

export const dashboardService = {
  /** One request returns the whole `/dashboard` payload as a single snapshot. */
  async get(): Promise<DashboardData> {
    await ensureSession();
    return api.get<DashboardData>("/dashboard");
  },
};

/* --------------------------------------------------------- announcements -- */

export const announcementService = {
  async listByProject(projectId: string, opts?: { includeArchived?: boolean }) {
    await ensureSession();
    const archived = opts?.includeArchived ? "&includeArchived=true" : "";
    return api.get<Announcement[]>(
      `/projects/${projectId}/announcements?includeArchived=${!!opts?.includeArchived}${archived}`,
    );
  },

  async listOrganization(opts?: { includeArchived?: boolean }) {
    await ensureSession();
    return api.get<Announcement[]>(
      `/announcements?includeArchived=${!!opts?.includeArchived}`,
    );
  },

  create: (input: {
    title: string;
    content: string;
    audience: "organization" | "project";
    projectId?: string;
    priority?: "normal" | "important";
  }) => attempt(() => api.post<Announcement>("/announcements", input)),

  update: (
    id: string,
    patch: Partial<
      Pick<Announcement, "title" | "content" | "priority" | "pinned" | "archived">
    >,
  ) => attempt(() => api.patch<Announcement>(`/announcements/${id}`, patch)),

  remove: (id: string) => attempt(() => api.delete<{ ok: true }>(`/announcements/${id}`)),
};

/* -------------------------------------------------------------- documents -- */

export const documentService = {
  async listByProject(projectId: string): Promise<ProjectDocument[]> {
    await ensureSession();
    return api.get<ProjectDocument[]>(`/documents?projectId=${projectId}`);
  },

  async listOrganization(): Promise<ProjectDocument[]> {
    await ensureSession();
    return api.get<ProjectDocument[]>("/documents?scope=organization");
  },

  async listRecent(limit = 8): Promise<ProjectDocument[]> {
    await ensureSession();
    return api.get<ProjectDocument[]>(`/documents?limit=${limit}`);
  },

  async getById(id: string): Promise<ProjectDocument | undefined> {
    await ensureSession();
    try {
      return await api.get<ProjectDocument>(`/documents/${id}`);
    } catch {
      return undefined;
    }
  },

  upload: (input: {
    projectId: string | null;
    name: string;
    sizeBytes?: number;
    folder?: string;
    access?: ProjectDocument["access"];
  }) => attempt(() => api.post<ProjectDocument>("/documents", input)),

  update: (
    id: string,
    patch: Partial<
      Pick<ProjectDocument, "name" | "folder" | "access" | "pinned" | "version">
    >,
  ) => attempt(() => api.patch<ProjectDocument>(`/documents/${id}`, patch)),

  remove: (id: string) => attempt(() => api.delete<{ ok: true }>(`/documents/${id}`)),
};

/* ------------------------------------------------------------------ vault -- */

export const vaultService = {
  /** Metadata only — the API never returns plaintext from a list or get. */
  async listByProject(projectId: string): Promise<VaultItem[]> {
    await ensureSession();
    return api.get<VaultItem[]>(`/projects/${projectId}/vault`);
  },

  async getById(projectId: string, id: string): Promise<VaultItem | undefined> {
    await ensureSession();
    try {
      return await api.get<VaultItem>(`/projects/${projectId}/vault/${id}`);
    } catch {
      return undefined;
    }
  },

  /**
   * Returns ephemeral plaintext for the reveal dialog only.
   *
   * The result must not be written to `localStorage`, logged, or kept in state
   * longer than the auto-hide window the organization policy defines.
   */
  reveal: (projectId: string, id: string) =>
    attempt(() =>
      api.post<{ value: string }>(`/projects/${projectId}/vault/reveal`, { vaultId: id }),
    ),

  create: (input: {
    projectId: string;
    name: string;
    type: VaultSecretType;
    environment: VaultEnvironment;
    value: string;
    description?: string;
  }) => attempt(() => api.post<VaultItem>(`/projects/${input.projectId}/vault`, input)),

  update: (
    projectId: string,
    id: string,
    patch: Partial<
      Pick<VaultItem, "name" | "type" | "environment" | "description" | "pinned">
    > & { value?: string },
  ) => attempt(() => api.patch<VaultItem>(`/projects/${projectId}/vault/${id}`, patch)),

  rotate: (projectId: string, id: string) =>
    attempt(() => api.post<VaultItem>(`/projects/${projectId}/vault/rotate`, { vaultId: id })),

  remove: (projectId: string, id: string) =>
    attempt(() => api.delete<{ ok: true }>(`/projects/${projectId}/vault/${id}`)),
};