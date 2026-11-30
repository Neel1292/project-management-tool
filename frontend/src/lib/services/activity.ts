import { api, attempt, ensureSession } from "@/lib/api/http";
import type {
  DailySummaryActivityItem,
  DailySummaryReport,
  NotificationItem,
  Project,
  Task,
} from "@/lib/types";

/* ---------------------------------------------------------- notifications -- */

/**
 * Notifications are per-recipient server-side, so the `userId` argument is
 * accepted for call-site compatibility and intentionally ignored — the API has
 * no route that could read somebody else's inbox.
 */
export const notificationService = {
  async listForUser(): Promise<NotificationItem[]> {
    await ensureSession();
    return api.get<NotificationItem[]>("/notifications");
  },

  async unreadCount(): Promise<number> {
    await ensureSession();
    const { count } = await api.get<{ count: number }>("/notifications/unread-count");
    return count;
  },

  async markAllRead(): Promise<NotificationItem[]> {
    await ensureSession();
    return api.patch<NotificationItem[]>("/notifications/read-all");
  },

  async markRead(id: string): Promise<NotificationItem | undefined> {
    await ensureSession();
    try {
      return await api.patch<NotificationItem>(`/notifications/${id}/read`);
    } catch {
      return undefined;
    }
  },

  async markUnread(id: string): Promise<NotificationItem | undefined> {
    await ensureSession();
    try {
      return await api.patch<NotificationItem>(`/notifications/${id}/unread`);
    } catch {
      return undefined;
    }
  },

  remove: (id: string) => attempt(() => api.delete<{ ok: true }>(`/notifications/${id}`)),
};

/* ---------------------------------------------------------- daily summary -- */

export const dailySummaryService = {
  /**
   * Returns the caller's own report for today. The API derives the task buckets
   * server-side, so this is one request instead of a client-side join.
   */
  async getToday(): Promise<{
    report: DailySummaryReport;
    tasks: Task[];
    projects: Project[];
  }> {
    await ensureSession();
    return api.get<{
      report: DailySummaryReport;
      tasks: Task[];
      projects: Project[];
    }>("/daily-summary");
  },

  async saveNotes(notes: string): Promise<DailySummaryReport> {
    await ensureSession();
    return api.put<DailySummaryReport>("/daily-summary/notes", { notes });
  },

  /**
   * Template-composed draft, not a live model call — the API keeps
   * `aiIsMock: true` and the UI labels it as such.
   */
  async generateSummary(): Promise<DailySummaryReport> {
    await ensureSession();
    return api.post<DailySummaryReport>("/daily-summary/generate");
  },

  async updateSummaryText(aiSummary: string): Promise<DailySummaryReport> {
    await ensureSession();
    return api.put<DailySummaryReport>("/daily-summary/summary", { aiSummary });
  },

  updateActivity: (activity: DailySummaryActivityItem[]) =>
    attempt(() => api.put<DailySummaryReport>("/daily-summary/activity", { activity })),
};