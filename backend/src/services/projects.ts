import type {
  ActivityItem,
  Project,
  ProjectStatus,
  SetupGuide,
  User,
} from "@frontend/lib/types";
import { newId, nowIso } from "../domain/ids";
import {
  assertMutable,
  assertProjectKeyAvailable,
  findProject,
  findUser,
  nextProjectKey,
  visibleProjects,
} from "../domain/scope";
import { badRequest, notFound } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import { addToSet, deleteWhere, findAll, removeFromSet } from "../database/repositories/repo";
import * as projectsRepo from "../database/repositories/projects";
import { deleteVaultPayloadsForProject } from "../database/payloads";
import * as audit from "./audit";
import { notifyMany } from "./notifications";

/**
 * Projects and their membership.
 *
 * Membership is stored twice by design: `project.memberIds` drives the fast
 * "who is on this project" read, while `projectRoleAssignments` carries the
 * permission-bearing role. Both are written together here so they cannot drift.
 *
 * Every function is `async` since Phase 6: projects, members and the cascade
 * tables are collections, so reads and writes are queries.
 */

export interface ProjectInput {
  name: string;
  key?: string;
  description?: string;
  status?: ProjectStatus;
  iconColor?: string;
  managerId?: string;
  startDate?: string;
  targetDate?: string;
}

export interface ProjectPatch {
  name?: string;
  key?: string;
  description?: string;
  status?: ProjectStatus;
  iconColor?: string;
  managerId?: string;
  startDate?: string;
  targetDate?: string;
}

/** Projects the actor can open, optionally filtered by lifecycle status. */
export async function list(
  actor: User,
  status?: ProjectStatus | "all",
): Promise<Project[]> {
  const visible = await visibleProjects(actor);
  if (!status || status === "all") return visible;
  return visible.filter((project) => project.status === status);
}

export async function get(actor: User, projectId: string): Promise<Project> {
  // Reuse the same visibility rule as `list` so detail and index agree.
  const project = await findProject(projectId);
  const visible = await visibleProjects(actor);
  if (!visible.some((entry) => entry.id === project.id)) {
    throw notFound("Project not found.");
  }
  return project;
}

export async function create(
  actor: User,
  input: ProjectInput,
): Promise<Project> {
  const key = (
    input.key?.trim() || (await nextProjectKey(input.name))
  ).toUpperCase();
  await assertProjectKeyAvailable(key);

  const managerId = input.managerId ?? actor.id;
  await findUser(managerId);

  const today = nowIso().slice(0, 10);
  const project: Project = {
    id: newId("proj"),
    key,
    name: input.name,
    description: input.description ?? "",
    status: input.status ?? "planning",
    progress: 0,
    iconColor: input.iconColor ?? "#4F46E5",
    managerId,
    memberIds: [...new Set([actor.id, managerId])],
    startDate: input.startDate ?? today,
    targetDate: input.targetDate ?? today,
    openTasks: 0,
    blockedTasks: 0,
    lastActivity: nowIso(),
  };

  await projectsRepo.insertProject(project);

  await audit.record({
    userId: actor.id,
    action: "project.created",
    summary: `${actor.name} created project ${project.name}`,
    resourceType: "project",
    resourceId: project.id,
    resourceLabel: project.name,
    projectId: project.id,
  });

  return project;
}

export async function update(
  actor: User,
  projectId: string,
  patch: ProjectPatch,
): Promise<Project> {
  const project = await findProject(projectId);

  // An archived project is frozen, except for the status transition that
  // restores it. Guarding unconditionally made archiving a one-way door: every
  // later PATCH — including the one setting it back to "active" — hit the same
  // guard and 409'd, so there was no way to undo it short of deletion.
  //
  // The patch is counted by *defined* fields, not by `Object.keys`: the route
  // passes every optional field through, so absent ones are present as
  // `undefined` and a key count would never see a single-field patch.
  const definedKeys = Object.entries(patch)
    .filter(([, value]) => value !== undefined)
    .map(([field]) => field);
  const statusOnlyPatch =
    definedKeys.length === 1 && definedKeys[0] === "status";

  if (!statusOnlyPatch || project.status !== "archived") {
    assertMutable(project);
  }

  if (patch.key !== undefined) {
    const key = patch.key.trim().toUpperCase();
    await assertProjectKeyAvailable(key, project.id);
    patch.key = key;
  }
  if (patch.managerId !== undefined) {
    await findUser(patch.managerId);
  }

  // `patch` arrives with every optional field present and `undefined` when the
  // caller omitted it, so a verbatim copy would overwrite stored values with
  // `undefined` — a status-only PATCH would silently erase the key,
  // description, icon colour and dates. Only defined fields are applied.
  const defined = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  );

  const changes: Record<string, unknown> = {
    ...defined,
    lastActivity: nowIso(),
  };
  // A new manager joins the roster, exactly as the old in-place push did.
  if (
    patch.managerId !== undefined &&
    !project.memberIds.includes(patch.managerId)
  ) {
    changes.memberIds = [...project.memberIds, patch.managerId];
  }

  await projectsRepo.updateProject(projectId, changes as Partial<Project>);

  await audit.record({
    userId: actor.id,
    action: defined.status === "archived" ? "project.archived" : "project.updated",
    summary:
      defined.status === "archived"
        ? `${actor.name} archived project ${project.name}`
        : `${actor.name} updated project ${project.name}`,
    resourceType: "project",
    resourceId: project.id,
    resourceLabel: project.name,
    projectId: project.id,
    metadata: { fields: definedKeys.join(", ") },
  });

  return { ...project, ...changes } as Project;
}

/**
 * Removes a project and everything scoped to it.
 *
 * Deletion cascades explicitly rather than by scanning every collection: the
 * list is the single place to update when a new project-scoped table appears.
 */
export async function remove(actor: User, projectId: string): Promise<void> {
  const project = await findProject(projectId);

  await deleteWhere(COLLECTIONS.tasks, { projectId });
  await deleteWhere(COLLECTIONS.documents, { projectId });
  await deleteWhere(COLLECTIONS.announcements, { projectId });
  await deleteWhere(COLLECTIONS.activity, { projectId });
  await deleteWhere(COLLECTIONS.vaultItems, { projectId });
  await deleteWhere(COLLECTIONS.notifications, { projectId });
  // Secrets live in a separate collection, so they need removing explicitly —
  // otherwise a deleted project would leave its ciphertext behind forever.
  await deleteVaultPayloadsForProject(projectId);
  // Drop the project id from every member's roster (embedded workspaces go
  // with the project document itself).
  await removeFromSet(COLLECTIONS.users, { projectIds: projectId }, "projectIds", projectId);
  // Also removes the project's role assignments and task comments.
  await projectsRepo.deleteProjectCascade(projectId);

  await audit.record({
    userId: actor.id,
    action: "project.deleted",
    summary: `${actor.name} deleted project ${project.name}`,
    resourceType: "project",
    resourceId: project.id,
    resourceLabel: project.name,
  });
}

/** Members of a project, in directory order. */
export async function listMembers(projectId: string): Promise<User[]> {
  const project = await findProject(projectId);
  const users = await findAll<User>(COLLECTIONS.users);
  return users
    .filter((user) => project.memberIds.includes(user.id))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function addMember(
  actor: User,
  projectId: string,
  userId: string,
): Promise<Project> {
  const project = await findProject(projectId);
  const user = await findUser(userId);

  if (project.memberIds.includes(userId)) {
    throw badRequest(`${user.name} is already a member of this project.`);
  }

  await projectsRepo.updateProject(projectId, {
    memberIds: [...project.memberIds, userId],
  });
  // `$addToSet` on the member's roster: the project id is written from two
  // directions (creation seeds it, membership adds it) and a set is the only
  // shape that cannot accumulate duplicates.
  await addToSet(COLLECTIONS.users, { _id: userId }, "projectIds", projectId);

  await audit.record({
    userId: actor.id,
    action: "member.added",
    summary: `${actor.name} added ${user.name} to ${project.name}`,
    resourceType: "project",
    resourceId: project.id,
    resourceLabel: project.name,
    projectId: project.id,
    metadata: { member: user.email },
  });

  await notifyMany([userId], {
    title: `Added to ${project.name}`,
    description: `${actor.name} added you to the project workspace.`,
    type: "task_updated",
    href: `/projects/${project.id}/overview`,
    projectId: project.id,
  });

  return { ...project, memberIds: [...project.memberIds, userId] };
}

export async function removeMember(
  actor: User,
  projectId: string,
  userId: string,
): Promise<Project> {
  const project = await findProject(projectId);
  const user = await findUser(userId);

  if (!project.memberIds.includes(userId)) {
    throw badRequest(`${user.name} is not a member of this project.`);
  }
  if (project.managerId === userId) {
    throw badRequest("Reassign the project manager before removing them.");
  }

  await projectsRepo.updateProject(projectId, {
    memberIds: project.memberIds.filter((id) => id !== userId),
  });
  await removeFromSet(
    COLLECTIONS.users,
    { _id: userId },
    "projectIds",
    projectId,
  );
  await deleteWhere(COLLECTIONS.projectRoleAssignments, { projectId, userId });

  await audit.record({
    userId: actor.id,
    action: "member.removed",
    summary: `${actor.name} removed ${user.name} from ${project.name}`,
    resourceType: "project",
    resourceId: project.id,
    resourceLabel: project.name,
    projectId: project.id,
    metadata: { member: user.email },
  });

  return { ...project, memberIds: project.memberIds.filter((id) => id !== userId) };
}

/** Project activity feed, newest first. */
export async function listActivity(
  projectId: string,
  limit: number,
): Promise<ActivityItem[]> {
  const items = await findAll<ActivityItem>(COLLECTIONS.activity, { projectId });
  return items
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
    .slice(0, limit);
}

/** Setup guide for a project, or undefined when none has been authored. */
export async function setupGuide(
  projectId: string,
): Promise<SetupGuide | undefined> {
  const guide = await projectsRepo.getSetupGuide<SetupGuide>(projectId);
  return guide ?? undefined;
}
