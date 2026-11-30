import type {
  Task,
  TaskPriority,
  TaskStatus,
  User,
} from "@frontend/lib/types";
import { newId, nowIso, today } from "../domain/ids";
import {
  assertMutable,
  findProject,
  findTask,
  findUser,
  nextTaskKey,
  refreshProjectStats,
} from "../domain/scope";
import { badRequest } from "../http/errors";
import * as tasksRepo from "../database/repositories/tasks";
import * as audit from "./audit";
import { notify } from "./notifications";

/**
 * Task lifecycle.
 *
 * Every mutation refreshes the owning project's counters and writes an audit
 * entry, so the board, the dashboard KPIs and `/settings/audit` can never tell
 * three different stories about the same task.
 *
 * Every function is `async` since Phase 6: tasks, comments and project stats
 * live in MongoDB, so reads and writes are queries. Comments are stored in
 * their own collection and re-attached by `tasksRepo` — callers still see
 * `task.comments[]` exactly as before.
 */

export interface TaskFilters {
  status?: TaskStatus;
  assigneeId?: string;
  priority?: TaskPriority;
  query?: string;
}

export interface TaskCreateInput {
  title: string;
  description?: string;
  priority?: TaskPriority;
  assigneeId?: string;
  status?: TaskStatus;
  dueDate?: string;
  labels?: string[];
}

export interface TaskPatch {
  title?: string;
  description?: string;
  priority?: TaskPriority;
  assigneeId?: string | null;
  status?: TaskStatus;
  dueDate?: string | null;
  labels?: string[];
}

export async function listByProject(
  projectId: string,
  filters: TaskFilters = {},
): Promise<Task[]> {
  await findProject(projectId);

  const query = filters.query?.trim().toLowerCase();
  const tasks = await tasksRepo.listTasks({ projectId });

  return tasks
    .filter((task) => !filters.status || task.status === filters.status)
    .filter((task) => !filters.assigneeId || task.assigneeId === filters.assigneeId)
    .filter((task) => !filters.priority || task.priority === filters.priority)
    .filter(
      (task) =>
        !query ||
        task.title.toLowerCase().includes(query) ||
        task.key.toLowerCase().includes(query) ||
        task.description.toLowerCase().includes(query),
    )
    .sort(byStatusThenDue);
}

export async function listByAssignee(assigneeId: string): Promise<Task[]> {
  const tasks = await tasksRepo.listTasks({ assigneeId });
  return tasks.sort(byStatusThenDue);
}

function byStatusThenDue(a: Task, b: Task): number {
  if (a.status !== b.status) return a.status.localeCompare(b.status);
  return (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999");
}

function byDueDate(a: Task, b: Task): number {
  return (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999");
}

export interface MyWork {
  today: Task[];
  upcoming: Task[];
  completed: Task[];
  blocked: Task[];
}

/**
 * Buckets the actor's own tasks for `/my-work`.
 *
 * Overdue open work is folded into `today` on purpose — it is the column a
 * manager actually works from, and hiding it under "upcoming" loses it.
 */
export async function myWork(actor: User): Promise<MyWork> {
  const mine = await listByAssignee(actor.id);
  const currentDate = today();

  const result: MyWork = { today: [], upcoming: [], completed: [], blocked: [] };

  for (const task of mine) {
    if (task.status === "done") {
      result.completed.push(task);
    } else if (task.status === "blocked") {
      result.blocked.push(task);
    } else if (task.dueDate === currentDate || (task.dueDate && task.dueDate < currentDate)) {
      result.today.push(task);
    } else {
      result.upcoming.push(task);
    }
  }

  result.today.sort(byDueDate);
  result.upcoming.sort(byDueDate);
  result.blocked.sort(byDueDate);
  result.completed.sort(
    (a, b) =>
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );

  return result;
}

export async function get(taskId: string): Promise<Task> {
  return findTask(taskId);
}

export async function create(
  actor: User,
  projectId: string,
  input: TaskCreateInput,
): Promise<Task> {
  const project = await findProject(projectId);
  assertMutable(project);

  if (input.assigneeId) await findUser(input.assigneeId);

  const task: Task = {
    id: newId("task"),
    key: await nextTaskKey(project),
    title: input.title,
    description: input.description ?? "",
    projectId: project.id,
    status: input.status ?? "todo",
    priority: input.priority ?? "medium",
    assigneeId: input.assigneeId,
    reporterId: actor.id,
    dueDate: input.dueDate,
    labels: input.labels ?? [],
    commentCount: 0,
    hasAttachment: false,
    hasPr: false,
    checklist: [],
    comments: [],
    attachments: [],
    updatedAt: nowIso(),
  };

  await tasksRepo.insertTask(task);
  await refreshProjectStats(project.id);

  await audit.record({
    userId: actor.id,
    action: "task.created",
    summary: `${actor.name} created ${task.key} · ${task.title}`,
    resourceType: "task",
    resourceId: task.id,
    resourceLabel: task.key,
    projectId: project.id,
  });

  if (task.assigneeId && task.assigneeId !== actor.id) {
    await notify({
      userId: task.assigneeId,
      title: `${task.key} assigned to you`,
      description: task.title,
      type: "task_assigned",
      href: `/projects/${project.id}/tasks`,
      projectId: project.id,
    });
  }

  return task;
}

/**
 * Applies a partial update.
 *
 * `assigneeId` and `dueDate` accept `null` to clear, which is why they are
 * declared as `| null` rather than optional — omitting means "leave alone",
 * `null` means "remove" (`undefined` in the change set becomes `$unset`).
 */
export async function update(
  actor: User,
  taskId: string,
  patch: TaskPatch,
): Promise<Task> {
  const task = await findTask(taskId);
  const project = await findProject(task.projectId);
  assertMutable(project);

  if (patch.assigneeId) await findUser(patch.assigneeId);

  const previousAssignee = task.assigneeId;
  const previousStatus = task.status;

  const changes: Record<string, unknown> = {};
  if (patch.title !== undefined) changes.title = patch.title;
  if (patch.description !== undefined) changes.description = patch.description;
  if (patch.priority !== undefined) changes.priority = patch.priority;
  if (patch.assigneeId !== undefined) {
    changes.assigneeId = patch.assigneeId ?? undefined;
  }
  if (patch.status !== undefined) changes.status = patch.status;
  if (patch.dueDate !== undefined) changes.dueDate = patch.dueDate ?? undefined;
  if (patch.labels !== undefined) changes.labels = patch.labels;
  changes.updatedAt = nowIso();

  await tasksRepo.updateTask(taskId, changes);
  await refreshProjectStats(project.id);

  await audit.record({
    userId: actor.id,
    action: patch.status && patch.status !== previousStatus ? "task.moved" : "task.updated",
    summary: `${actor.name} updated ${task.key} · ${task.title}`,
    resourceType: "task",
    resourceId: task.id,
    resourceLabel: task.key,
    projectId: project.id,
    metadata: { fields: Object.keys(patch).join(", ") },
  });

  if (patch.assigneeId && patch.assigneeId !== previousAssignee) {
    await notify({
      userId: patch.assigneeId,
      title: `${task.key} assigned to you`,
      description: task.title,
      type: "task_assigned",
      href: `/projects/${project.id}/tasks`,
      projectId: project.id,
    });
  } else if (patch.status && patch.status !== previousStatus && previousAssignee) {
    await notify({
      userId: previousAssignee,
      title: `${task.key} moved to ${labelFor(patch.status)}`,
      description: task.title,
      type: "task_updated",
      href: `/projects/${project.id}/tasks`,
      projectId: project.id,
    });
  }

  // Reads are queries now: hand back the same shape the in-place mutation did.
  return { ...task, ...changes } as Task;
}

const STATUS_LABELS: Record<TaskStatus, string> = {
  backlog: "Backlog",
  todo: "Todo",
  in_progress: "In Progress",
  review: "Review",
  blocked: "Blocked",
  done: "Done",
};

function labelFor(status: TaskStatus): string {
  return STATUS_LABELS[status];
}

/** Board drag-and-drop: the single most frequent task write. */
export async function updateStatus(
  actor: User,
  taskId: string,
  status: TaskStatus,
): Promise<Task> {
  return update(actor, taskId, { status });
}

export async function addComment(
  actor: User,
  taskId: string,
  body: string,
): Promise<Task> {
  const task = await findTask(taskId);
  const project = await findProject(task.projectId);
  assertMutable(project);

  const trimmed = body.trim();
  if (!trimmed) throw badRequest("Comment text is required.");

  const comment = {
    id: newId("cm"),
    authorId: actor.id,
    body: trimmed,
    createdAt: nowIso(),
  };
  const commentCount = await tasksRepo.insertComment(task, comment);
  const updatedAt = nowIso();
  await tasksRepo.updateTask(task.id, { commentCount, updatedAt });

  if (task.assigneeId && task.assigneeId !== actor.id) {
    await notify({
      userId: task.assigneeId,
      title: `New comment on ${task.key}`,
      description: `${actor.name}: ${trimmed.slice(0, 120)}`,
      type: "comment",
      href: `/projects/${project.id}/tasks`,
      projectId: project.id,
    });
  }

  return {
    ...task,
    comments: [...task.comments, comment],
    commentCount,
    updatedAt,
  };
}

/** Toggles one definition-of-done item. */
export async function setChecklistItem(
  taskId: string,
  itemId: string,
  done: boolean,
): Promise<Task> {
  const task = await findTask(taskId);
  const project = await findProject(task.projectId);
  assertMutable(project);

  const item = task.checklist.find((entry) => entry.id === itemId);
  if (!item) throw badRequest("Checklist item not found.");

  const checklist = task.checklist.map((entry) =>
    entry.id === itemId ? { ...entry, done } : entry,
  );
  const updatedAt = nowIso();
  await tasksRepo.updateChecklist(task.id, checklist, updatedAt);

  return { ...task, checklist, updatedAt };
}

export async function remove(actor: User, taskId: string): Promise<void> {
  const task = await findTask(taskId);
  const project = await findProject(task.projectId);
  assertMutable(project);

  await tasksRepo.deleteTaskCascade(taskId);
  await refreshProjectStats(project.id);

  await audit.record({
    userId: actor.id,
    action: "task.updated",
    summary: `${actor.name} deleted ${task.key} · ${task.title}`,
    resourceType: "task",
    resourceId: task.id,
    resourceLabel: task.key,
    projectId: project.id,
  });
}
