import { api, attempt, ensureSession } from "@/lib/api/http";
import type {
  Task,
  TaskPriority,
  TaskStatus,
} from "@/lib/types";

/** Tasks, the board and the personal `/my-work` view. */

export interface MyWork {
  today: Task[];
  upcoming: Task[];
  completed: Task[];
  blocked: Task[];
}

/**
 * Field-level edits accepted by the main task PATCH endpoint.
 *
 * Ownership is deliberately absent: `assigneeId` has its own endpoint and its
 * own capability, so it cannot be smuggled through a content edit.
 */
export type TaskDetailPatch = Partial<
  Pick<Task, "title" | "description" | "priority" | "status" | "labels">
> & {
  /**
   * `null` clears the date; an absent key leaves it alone. Wider than
   * `Task["dueDate"]` because `JSON.stringify` drops `undefined`, so a
   * cleared date would otherwise round-trip as "never changed".
   */
  dueDate?: string | null;
};

export const taskService = {
  /** Always the caller's own buckets — the API takes no `userId` here. */
  async getMyWork(): Promise<MyWork> {
    await ensureSession();
    return api.get<MyWork>("/tasks/my-work");
  },

  async listByProject(projectId: string): Promise<Task[]> {
    await ensureSession();
    return api.get<Task[]>(`/projects/${projectId}/tasks`);
  },

  async getById(id: string): Promise<Task | undefined> {
    await ensureSession();
    try {
      return await api.get<Task>(`/tasks/${id}`);
    } catch {
      return undefined;
    }
  },

  /**
   * Board drag-and-drop.
   *
   * Returns `undefined` on failure so the board can roll back its optimistic
   * update instead of guessing at server state.
   */
  async updateStatus(id: string, status: TaskStatus): Promise<Task | undefined> {
    await ensureSession();
    try {
      return await api.patch<Task>(`/tasks/${id}/status`, { status });
    } catch {
      return undefined;
    }
  },

  /**
   * Detail edits from the task drawer: everything the main patch endpoint
   * accepts except ownership, which has its own endpoint and capability.
   *
   * Returns the server's own error message on failure so the drawer can show
   * it as a toast instead of dropping the edit silently.
   */
  async update(
    id: string,
    patch: TaskDetailPatch,
  ): Promise<Task | { error: string }> {
    // `attempt` wraps the whole operation, session bootstrap included, so the
    // caller always gets a result it can show as a toast instead of an
    // exception that fails silently.
    return attempt(async () => {
      await ensureSession();
      return api.patch<Task>(`/tasks/${id}`, patch);
    });
  },

  /** Assignment is a separate capability, so it gets its own endpoint. */
  assign: (id: string, assigneeId: string | null) =>
    attempt(() => api.patch<Task>(`/tasks/${id}/assignee`, { assigneeId })),

  /**
   * The author is the caller — the API records the actor server-side, so it is
   * deliberately not part of the payload.
   */
  async addComment(id: string, body: string): Promise<Task | undefined> {
    await ensureSession();
    try {
      return await api.post<Task>(`/tasks/${id}/comments`, { body });
    } catch {
      return undefined;
    }
  },

  /**
   * `projectKey` is accepted for call-site compatibility but ignored: the API
   * derives task keys from the owning project so they cannot collide.
   */
  async create(input: {
    projectId: string;
    title: string;
    projectKey?: string;
    description?: string;
    priority?: TaskPriority;
    assigneeId?: string;
    status?: TaskStatus;
    dueDate?: string;
  }): Promise<Task> {
    await ensureSession();
    const { projectId, ...payload } = input;
    return api.post<Task>(`/projects/${projectId}/tasks`, payload);
  },

  remove: (id: string) => attempt(() => api.delete<{ ok: true }>(`/tasks/${id}`)),
};