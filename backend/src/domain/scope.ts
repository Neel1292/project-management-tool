import type {
  Announcement,
  Project,
  ProjectDocument,
  ProjectRoleAssignment,
  Task,
  User,
} from "@frontend/lib/types";
import { can } from "./access";
import { conflict, notFound } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import { getPermissionMatrix } from "../database/repositories/appConfig";
import * as projectsRepo from "../database/repositories/projects";
import * as rolesRepo from "../database/repositories/roles";
import * as tasksRepo from "../database/repositories/tasks";
import * as usersRepo from "../database/repositories/users";
import { findAll, findById } from "../database/repositories/repo";

/**
 * Record lookups and cross-entity invariants.
 *
 * These are the joins and referential rules that would otherwise be duplicated
 * in every service: "find or 404", "is this user allowed to see that project",
 * "keep project counters honest after a task moves". Keeping them here means a
 * new route gets correct behavior by construction.
 *
 * Since Phase 6 every function that reads or writes is `async`: the synchronous
 * `getDb()` snapshot is gone, so a lookup is a query. Callers `await` these
 * exactly as they await any repository call.
 */

/** One project by id, or 404. */
export async function findProject(projectId: string): Promise<Project> {
  const project = await projectsRepo.getProjectById(projectId);
  if (!project) throw notFound("Project not found.");
  return project;
}

/** One task by id (comments attached), or 404. */
export async function findTask(taskId: string): Promise<Task> {
  const task = await tasksRepo.getTask(taskId);
  if (!task) throw notFound("Task not found.");
  return task;
}

/** One member by id, or 404. */
export async function findUser(userId: string): Promise<User> {
  const user = await usersRepo.getUserById(userId);
  if (!user) throw notFound("User not found.");
  return user;
}

/** One project document by id, or 404. */
export async function findDocument(documentId: string): Promise<ProjectDocument> {
  const document = await findById<ProjectDocument>(COLLECTIONS.documents, documentId);
  if (!document) throw notFound("Document not found.");
  return document;
}

/** One announcement by id, or 404. */
export async function findAnnouncement(
  announcementId: string,
): Promise<Announcement> {
  const announcement = await findById<Announcement>(
    COLLECTIONS.announcements,
    announcementId,
  );
  if (!announcement) throw notFound("Announcement not found.");
  return announcement;
}

/** The project-role assignment for one (project, member), if any. */
export async function assignmentFor(
  projectId: string,
  userId: string,
): Promise<ProjectRoleAssignment | undefined> {
  const assignment = await rolesRepo.getAssignment(projectId, userId);
  return assignment ?? undefined;
}

/**
 * Projects the actor may open.
 *
 * Visibility is permission-driven rather than membership-driven: a project is
 * listed when `project.view` resolves true through the org role or the project
 * role. This keeps organization-wide roles (admin, project manager) able to see
 * everything they are entitled to, while a project override can still hide a
 * single project from a member.
 *
 * All the member's assignments are fetched in one query and joined in memory —
 * one query per project would be an N+1 trap the moment the directory grows.
 */
export async function visibleProjects(user: User): Promise<Project[]> {
  const [projects, matrix, assignments] = await Promise.all([
    projectsRepo.listProjects(),
    getPermissionMatrix(),
    findAll<ProjectRoleAssignment>(COLLECTIONS.projectRoleAssignments, {
      userId: user.id,
    }),
  ]);
  const byProject = new Map(assignments.map((row) => [row.projectId, row]));

  return projects.filter((project) =>
    can(matrix, user, "project.view", byProject.get(project.id)),
  );
}

/**
 * Recomputes the denormalized counters on a project from its tasks.
 *
 * Call this after any task create/move/delete. Doing it centrally is what keeps
 * `openTasks`, `blockedTasks` and `progress` from drifting apart on the
 * dashboard and the projects directory.
 *
 * Only `status` and `updatedAt` are read from each task (a projection), so the
 * refresh stays cheap as a project grows.
 */
export async function refreshProjectStats(projectId: string): Promise<Project> {
  const project = await findProject(projectId);
  const tasks = await tasksRepo.listTaskStatsByProject(projectId);

  const done = tasks.filter((task) => task.status === "done").length;
  const openTasks = tasks.length - done;
  const blockedTasks = tasks.filter((task) => task.status === "blocked").length;
  const progress = tasks.length === 0 ? 0 : Math.round((done / tasks.length) * 100);

  const lastActivity = tasks.reduce(
    (max, task) => (task.updatedAt > max ? task.updatedAt : max),
    project.lastActivity,
  );

  await projectsRepo.updateProject(projectId, {
    openTasks,
    blockedTasks,
    progress,
    lastActivity,
  });

  return { ...project, openTasks, blockedTasks, progress, lastActivity };
}

/**
 * Next task key for a project (`CVH-129`).
 *
 * Derived from the highest existing numeric suffix rather than from a count, so
 * deleting a task can never produce a duplicate key. Only the project's task
 * keys are read (projected), not the tasks themselves.
 */
export async function nextTaskKey(project: Project): Promise<string> {
  const prefix = `${project.key}-`;
  const keys = await tasksRepo.listTaskKeysByProject(project.id);
  const highest = keys.reduce((max, key) => {
    if (!key.startsWith(prefix)) return max;
    const numeric = Number.parseInt(key.slice(prefix.length), 10);
    return Number.isFinite(numeric) && numeric > max ? numeric : max;
  }, 0);
  return `${prefix}${highest + 1}`;
}

/**
 * Derives a unique, human-readable project key from a name (`Cloud Vault` →
 * `CLOUD`).
 *
 * Falls back through short suffixes before giving up so repeated names such as
 * "Payments" and "Payments v2" both resolve instead of colliding.
 */
export async function nextProjectKey(name: string): Promise<string> {
  const base =
    name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "")
      .slice(0, 6) || "PROJ";
  const keys = await projectsRepo.listProjectKeys();
  const taken = new Set(keys.map((key) => key.toUpperCase()));

  if (!taken.has(base)) return base;
  for (let length = 2; length <= base.length + 3; length += 1) {
    const candidate = base.slice(0, length);
    if (!taken.has(candidate)) return candidate;
  }
  let suffix = 1;
  while (taken.has(`${base}${suffix}`)) suffix += 1;
  return `${base}${suffix}`;
}

/**
 * Rejects an email that another account already owns (case-insensitive).
 *
 * `exceptUserId` skips one account — the caller's own — so a member can
 * "change" their address to the one they already have without tripping the
 * duplicate guard, while any other collision still returns 409.
 */
export async function assertEmailAvailable(
  email: string,
  exceptUserId?: string,
): Promise<void> {
  if (await usersRepo.emailTaken(email, exceptUserId)) {
    throw conflict("That email address is already registered.");
  }
}

/** Rejects a project key that another project already uses. */
export async function assertProjectKeyAvailable(
  key: string,
  exceptProjectId?: string,
): Promise<void> {
  if (await projectsRepo.keyTaken(key, exceptProjectId)) {
    throw conflict("That project key is already in use.");
  }
}

/** Guards a mutation against being applied to a project being torn down. */
export function assertMutable(project: Project): void {
  if (project.status === "archived") {
    throw conflict("Archived projects are read-only.");
  }
}
