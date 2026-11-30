import type {
  DailySummaryActivityItem,
  DailySummaryEodItem,
  DailySummaryPreview,
  DailySummaryReport,
  Project,
  Task,
  User,
} from "@frontend/lib/types";
import { nowIso, today } from "../domain/ids";
import { badRequest } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import { findById, replaceRecord } from "../database/repositories/repo";
import * as projectsRepo from "../database/repositories/projects";
import * as tasksRepo from "../database/repositories/tasks";

/**
 * Daily work / end-of-day report.
 *
 * One report per user per day, keyed `userId:date` in the `daily_summaries`
 * collection. The task-derived buckets are always recomputed from the live
 * task list on read, so the report reflects the board rather than a snapshot
 * that drifts; only the parts a human writes (notes, activity breakdown,
 * edited AI text) are stored.
 *
 * Every function is `async` since Phase 6: the report is a document, so
 * reading it and writing it are queries.
 */

const DEFAULT_ACTIVITY: DailySummaryActivityItem[] = [
  {
    id: "act-sum-1",
    label: "Deep work",
    detail: "Implementation and review cycles",
    minutes: 210,
  },
  {
    id: "act-sum-2",
    label: "Collaboration",
    detail: "Standup, PR comments, unblock sync",
    minutes: 75,
  },
  {
    id: "act-sum-3",
    label: "Admin",
    detail: "Planning updates and documentation",
    minutes: 45,
  },
];

/** The document key: the same `userId:date` string the JSON store used. */
function storageKey(userId: string, date: string): string {
  return `${userId}:${date}`;
}

/** Tasks that belong in the EOD digest, per the Phase 11 rules. */
function digestTasks(tasks: Task[]): Task[] {
  const currentDate = today();
  return tasks.filter(
    (task) =>
      task.status === "done" ||
      task.status === "in_progress" ||
      task.status === "review" ||
      task.status === "blocked" ||
      (task.dueDate !== undefined && task.dueDate <= currentDate),
  );
}

/**
 * Resolves the caller's report for today and refreshes the task-derived fields.
 *
 * Returns the report *as stored* (a fresh copy now that reads are queries) plus
 * the member's tasks, which is what the EOD narrative is composed from.
 */
async function reportFor(
  user: User,
): Promise<{ report: DailySummaryReport; tasks: Task[] }> {
  const date = today();
  const mine = await tasksRepo.listTasks({ assigneeId: user.id });

  const doneToday = mine.filter(
    (task) => task.status === "done" && task.updatedAt.slice(0, 10) === date,
  );
  // A seeded workspace rarely has anything completed *today*; fall back to all
  // completed work so the EOD screen is never empty on a fresh install.
  const completed =
    doneToday.length > 0 ? doneToday : mine.filter((task) => task.status === "done");

  const inProgress = mine.filter(
    (task) => task.status === "in_progress" || task.status === "review",
  );
  const blocked = mine.filter((task) => task.status === "blocked");

  const key = storageKey(user.id, date);
  const existing = await findById<DailySummaryReport>(
    COLLECTIONS.dailySummaries,
    key,
  );

  const report: DailySummaryReport = existing ?? {
    date,
    completedTaskIds: [],
    inProgressTaskIds: [],
    blockedTaskIds: [],
    projectIds: [],
    notes: "",
    activity: DEFAULT_ACTIVITY.map((entry) => ({ ...entry })),
    aiSummary: "",
    aiGeneratedAt: undefined,
    aiIsMock: true,
  };

  // Task-derived buckets always track the board, never a stale snapshot.
  report.date = date;
  report.completedTaskIds = completed.map((task) => task.id);
  report.inProgressTaskIds = inProgress.map((task) => task.id);
  report.blockedTaskIds = blocked.map((task) => task.id);
  report.projectIds = [
    ...new Set([...completed, ...inProgress, ...blocked].map((task) => task.projectId)),
  ];

  if (!existing) {
    await replaceRecord(
      COLLECTIONS.dailySummaries,
      key,
      report as unknown as Record<string, unknown>,
    );
  }

  return { report, tasks: mine };
}

/** Detached copy for responses — never hand out the stored object itself. */
function snapshot(report: DailySummaryReport): DailySummaryReport {
  return {
    ...report,
    activity: report.activity.map((entry) => ({ ...entry })),
  };
}

export async function getToday(user: User): Promise<{
  report: DailySummaryReport;
  tasks: Task[];
  projects: Project[];
}> {
  const { report, tasks } = await reportFor(user);
  return {
    report: snapshot(report),
    tasks,
    projects: await projectsRepo.listProjects(),
  };
}

export async function saveNotes(
  user: User,
  notes: string,
): Promise<DailySummaryReport> {
  return patchReport(user, (report) => {
    report.notes = notes;
  });
}

export async function updateActivity(
  user: User,
  activity: DailySummaryActivityItem[],
): Promise<DailySummaryReport> {
  if (activity.length === 0) {
    throw badRequest("An activity breakdown needs at least one entry.");
  }
  return patchReport(user, (report) => {
    report.activity = activity.map((entry) => ({ ...entry }));
  });
}

export async function updateSummaryText(
  user: User,
  text: string,
): Promise<DailySummaryReport> {
  return patchReport(user, (report) => {
    report.aiSummary = text;
  });
}

/**
 * Builds the end-of-day narrative.
 *
 * Template composition over the day's task buckets — deliberately not a claim
 * of live model inference. `aiIsMock` stays true and the UI labels it as such
 * until a real provider is wired in a later phase.
 */
export async function generateSummary(user: User): Promise<DailySummaryReport> {
  const { report, tasks } = await reportFor(user);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const pick = (ids: string[]) =>
    ids.map((id) => byId.get(id)).filter((task): task is Task => Boolean(task));

  const completed = pick(report.completedTaskIds);
  const inProgress = pick(report.inProgressTaskIds);
  const blocked = pick(report.blockedTaskIds);

  const projects = await projectsRepo.listProjects();
  const projectNames = projects
    .filter((project) => report.projectIds.includes(project.id))
    .map((project) => project.name);

  return patchReport(user, (draft) => {
    draft.aiSummary = composeSummary({ completed, inProgress, blocked, projectNames, notes: draft.notes });
    draft.aiGeneratedAt = nowIso();
  });
}

function composeSummary(input: {
  completed: Task[];
  inProgress: Task[];
  blocked: Task[];
  projectNames: string[];
  notes: string;
}): string {
  const lower = (task: Task) => task.title.toLowerCase();
  const parts: string[] = [];

  const completed = input.completed.slice(0, 3).map(lower);
  parts.push(
    completed.length > 0
      ? `Today I completed ${completed.join(" and ")}.`
      : "Today I focused on in-progress delivery work.",
  );

  const inProgress = input.inProgress.slice(0, 2).map((task) => {
    const text = lower(task);
    return text.charAt(0).toUpperCase() + text.slice(1);
  });
  if (inProgress.length > 0) {
    parts.push(`${inProgress.join("; ")} remain${inProgress.length === 1 ? "s" : ""} in progress.`);
  }

  const blocked = input.blocked.slice(0, 2).map(lower);
  if (blocked.length > 0) {
    parts.push(`Blocked items include ${blocked.join(" and ")}.`);
  }

  if (input.projectNames.length > 0) {
    parts.push(`Projects touched: ${input.projectNames.join(", ")}.`);
  }
  if (input.notes.trim()) {
    parts.push(`Notes: ${input.notes.trim()}`);
  }

  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** Shared read-modify-write for every field on the daily report. */
async function patchReport(
  user: User,
  apply: (report: DailySummaryReport) => void,
): Promise<DailySummaryReport> {
  const { report } = await reportFor(user);
  apply(report);
  // One whole-document write: the report is small, always read in full, and
  // the alternative (per-field `$set`) would need the field list repeated
  // for every patch.
  await replaceRecord(
    COLLECTIONS.dailySummaries,
    storageKey(user.id, report.date),
    report as unknown as Record<string, unknown>,
  );
  return snapshot(report);
}

/**
 * Point-wise EOD preview used by the dashboard widget: project → task/ticket
 * lines, plus the flat clipboard text that mirrors the same structure.
 */
export async function previewFor(
  user: User,
  projects: Project[],
): Promise<DailySummaryPreview> {
  const nameById = new Map(projects.map((project) => [project.id, project.name]));
  const assigned = await tasksRepo.listTasks({ assigneeId: user.id });

  const grouped = new Map<string, Task[]>();
  for (const task of digestTasks(assigned)) {
    const bucket = grouped.get(task.projectId) ?? [];
    bucket.push(task);
    grouped.set(task.projectId, bucket);
  }

  const items: DailySummaryEodItem[] = [...grouped.entries()].map(
    ([projectId, projectTasks]) => ({
      projectId,
      projectName: nameById.get(projectId) ?? "Unknown project",
      tasks: projectTasks.map((task) => ({ key: task.key, title: task.title })),
    }),
  );

  return {
    completed: assigned.filter((task) => task.status === "done").length,
    inProgress: assigned.filter(
      (task) => task.status === "in_progress" || task.status === "review",
    ).length,
    blocked: assigned.filter((task) => task.status === "blocked").length,
    projectsWorkedOn: items.map((item) => item.projectName),
    items,
    draftSummary: items
      .map((item, index) => {
        const lines = item.tasks.map((task) => `   → ${task.key}: ${task.title}`);
        return `${index + 1}. ${item.projectName}\n${lines.join("\n")}`;
      })
      .join("\n"),
    syncedLabel: "Auto-synced just now",
  };
}
