import type { Task } from "@frontend/lib/types";

import { COLLECTIONS } from "../collections";
import { attachTaskComments } from "../translate";
import {
  deleteWhere,
  findAll,
  findById,
  insertRecord,
  updateRecord,
  type DocFilter,
} from "./repo";

/**
 * The `tasks` collection — plus its extracted `task_comments` rows.
 *
 * ## Why comments are separate rows
 *
 * A task's comment thread is unbounded: a busy task accumulates hundreds of
 * bodies, and every board query would then drag all of them along. Storing
 * them in `task_comments` (one row per comment, keyed `taskId`) keeps the task
 * document small for list reads; `attachComments` puts the thread back on the
 * task before it reaches a service, so callers still see `task.comments[]`
 * exactly as the shared `Task` type declares.
 *
 * Read helpers in this file therefore always return **tasks with their
 * comments attached** — that is the invariant callers may rely on.
 */

/** Fetches the comment rows for these tasks and folds them back on. */
export async function attachComments<T extends Task>(tasks: T[]): Promise<T[]> {
  if (tasks.length === 0) return tasks;
  const comments = await findAll(COLLECTIONS.taskComments, {
    taskId: { $in: tasks.map((task) => task.id) },
  });
  return attachTaskComments(
    tasks as unknown as Record<string, unknown>[],
    comments,
  ) as unknown as T[];
}

/** Every task matching `filter`, comments attached. Sorting is the caller's job (JS sort, parity). */
export async function listTasks(filter: DocFilter = {}): Promise<Task[]> {
  const docs = await findAll<Task>(COLLECTIONS.tasks, filter);
  return attachComments(docs);
}

/** One task by id (comments attached), or null. */
export async function getTask(taskId: string): Promise<Task | null> {
  const doc = await findById<Task>(COLLECTIONS.tasks, taskId);
  if (!doc) return null;
  const [withComments] = await attachComments([doc]);
  return withComments;
}

/** Inserts a new task. Its comment thread starts empty. */
export async function insertTask(task: Task): Promise<void> {
  await insertRecord(COLLECTIONS.tasks, {
    ...(task as unknown as Record<string, unknown>),
    comments: [],
  });
}

/**
 * Applies a partial update to one task.
 *
 * Fields set to `undefined` are removed (the "clear assignee / due date"
 * semantics of `TaskPatch`), which `updateRecord` maps to `$unset`.
 */
export async function updateTask(
  taskId: string,
  changes: Record<string, unknown>,
): Promise<void> {
  await updateRecord(COLLECTIONS.tasks, taskId, changes);
}

/** Deletes a task and every comment on it (the thread has no other parent). */
export async function deleteTaskCascade(taskId: string): Promise<void> {
  await deleteWhere(COLLECTIONS.tasks, { _id: taskId });
  await deleteWhere(COLLECTIONS.taskComments, { taskId });
}

/**
 * Appends one comment and returns the task's new comment count.
 *
 * The comment's own `id` (from `newId("cm")`, globally unique) becomes the row's
 * `_id` through the normal `recordsToDocs` mirroring, and `i` records its
 * position in the thread — which is what keeps insertion order after
 * `attachComments` re-sorts them.
 */
export async function insertComment(
  task: Task,
  comment: { id: string; authorId: string; body: string; createdAt: string },
): Promise<number> {
  const count = task.comments.length;
  await insertRecord(COLLECTIONS.taskComments, {
    taskId: task.id,
    projectId: task.projectId,
    i: count,
    ...comment,
  });
  return count + 1;
}

/**
 * Replaces a task's checklist wholesale.
 *
 * The checklist is a bounded, always-read-together array, so a read-modify-
 * write of the whole array is simpler (and no less correct) than an
 * `arrayFilters` update for a single item toggle.
 */
export async function updateChecklist(
  taskId: string,
  checklist: Task["checklist"],
  updatedAt: string,
): Promise<void> {
  await updateRecord(COLLECTIONS.tasks, taskId, { checklist, updatedAt });
}

/**
 * Task keys of one project — the input to `nextTaskKey`.
 *
 * Projection only: keys are what key allocation needs, so the rest of each
 * task (description, comments count, …) never leaves the database.
 */
export async function listTaskKeysByProject(projectId: string): Promise<string[]> {
  const rows = await findAll<{ key: string }>(COLLECTIONS.tasks, { projectId }, {
    projection: { key: 1 },
  });
  return rows.map((row) => row.key);
}

/**
 * The fields `refreshProjectStats` recomputes from, for one project.
 *
 * A projection again: counters need `status` and `updatedAt` only, so the
 * stats refresh stays cheap even as tasks grow.
 */
export async function listTaskStatsByProject(
  projectId: string,
): Promise<Pick<Task, "status" | "updatedAt">[]> {
  return findAll<Pick<Task, "status" | "updatedAt">>(
    COLLECTIONS.tasks,
    { projectId },
    { projection: { status: 1, updatedAt: 1 } },
  );
}
