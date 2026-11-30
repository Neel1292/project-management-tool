import type { ActivityItem, DashboardData, Project, Task, User } from "@frontend/lib/types";
import { today } from "../domain/ids";
import { visibleProjects } from "../domain/scope";
import { COLLECTIONS } from "../database/collections";
import { findAll } from "../database/repositories/repo";
import * as tasksRepo from "../database/repositories/tasks";
import { previewFor } from "./dailySummary";

/**
 * Global dashboard aggregation.
 *
 * A single request returns the whole `/dashboard` payload so the page shows one
 * consistent snapshot instead of a handful of independently-refetched widgets
 * that can disagree with each other. Every number is derived from the datastore
 * — nothing here is hardcoded.
 */

const PRIORITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const;

export async function get(actor: User): Promise<DashboardData> {
  const projects = await visibleProjects(actor);
  const projectIds = new Set(projects.map((project) => project.id));

  // Only tasks inside projects the actor can see are ever counted.
  const projectTasks = await tasksRepo.listTasks({ projectId: { $in: [...projectIds] } });
  const currentDate = today();

  const myOpen = projectTasks.filter(
    (task) => task.assigneeId === actor.id && task.status !== "done",
  );

  const dueTodayTasks = projectTasks.filter((task) => task.dueDate === currentDate);

  return {
    kpis: {
      activeProjects: projects.filter((project) => project.status === "active").length,
      activeProjectsDelta: countRecentlyStarted(projects),
      myOpenTasks: myOpen.length,
      highPriorityCount: myOpen.filter(
        (task) => task.priority === "high" || task.priority === "critical",
      ).length,
      dueTodayDone: dueTodayTasks.filter((task) => task.status === "done").length,
      dueTodayTotal: dueTodayTasks.length,
      teamUtilization: utilization(projectTasks),
      utilizationLabel: utilizationLabel(projectTasks),
      blockedTasks: projectTasks.filter((task) => task.status === "blocked").length,
    },
    projects: projects.filter((project) => project.status !== "archived"),
    myTasks: focusTasks(myOpen),
    activity: await recentActivity(projectIds),
    dailySummary: await previewFor(actor, projects),
  };
}

/**
 * The "My Work Today" strip: everything due today or overdue, or — when nothing
 * is due — the highest-priority open work.
 */
function focusTasks(myOpen: Task[]): Task[] {
  const currentDate = today();
  const due = myOpen.filter((task) => task.dueDate && task.dueDate <= currentDate);
  const source = due.length > 0 ? due : myOpen;

  return [...source]
    .sort((a, b) => {
      const rank =
        (PRIORITY_RANK[a.priority] ?? 4) - (PRIORITY_RANK[b.priority] ?? 4);
      if (rank !== 0) return rank;
      return (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999");
    })
    .slice(0, 6);
}

/** Projects that started in the trailing 30 days — the KPI trend indicator. */
function countRecentlyStarted(projects: Project[]): number {
  const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  return projects.filter(
    (project) => project.status === "active" && project.startDate >= cutoff,
  ).length;
}

/**
 * Share of open work that has a named owner.
 *
 * Chosen over a fabricated "hours booked" number: it is computable from the
 * datastore and is what actually predicts delivery risk on a board.
 */
function utilization(projectTasks: Task[]): number {
  const open = projectTasks.filter((task) => task.status !== "done");
  if (open.length === 0) return 0;
  const assigned = open.filter((task) => Boolean(task.assigneeId)).length;
  return Math.round((assigned / open.length) * 100);
}

function utilizationLabel(projectTasks: Task[]): string {
  const value = utilization(projectTasks);
  if (value >= 85) return "Nominal";
  if (value >= 60) return "Watch";
  return "Underassigned";
}

async function recentActivity(projectIds: ReadonlySet<string>, limit = 12): Promise<ActivityItem[]> {
  const activity = await findAll<ActivityItem>(COLLECTIONS.activity);
  return activity
    .filter((item) => !item.projectId || projectIds.has(item.projectId))
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
    .slice(0, limit);
}