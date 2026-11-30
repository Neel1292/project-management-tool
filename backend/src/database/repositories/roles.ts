import type { ProjectRoleAssignment } from "@frontend/lib/types";

import { COLLECTIONS } from "../collections";
import { deleteWhere, findAll, insertRecord, updateWhere, addToSet } from "./repo";

/**
 * `project_role_assignments` — one row per (project, member).
 *
 * This collection is the **authorization source of truth**: `assignmentFor`
 * feeds every permission check, so it has a unique index on
 * `(projectId, userId)` (see `indexes.ts`) that makes a double-grant a
 * database error rather than two rows with possibly different roles.
 *
 * Rows carry no `id` of their own — the pair *is* the identity — so `_id` is
 * set explicitly to `"<projectId>:<userId>"` and every update filters by the
 * pair rather than by a generated key.
 */

/** The deterministic `_id` for an assignment (the pair is the identity). */
function assignmentId(projectId: string, userId: string): string {
  return `${projectId}:${userId}`;
}

/** Every assignment for one project. */
export async function listAssignments(
  projectId: string,
): Promise<ProjectRoleAssignment[]> {
  return findAll<ProjectRoleAssignment>(
    COLLECTIONS.projectRoleAssignments,
    { projectId },
  );
}

/** The assignment for one (project, member), or null when none exists. */
export async function getAssignment(
  projectId: string,
  userId: string,
): Promise<ProjectRoleAssignment | null> {
  const rows = await findAll<ProjectRoleAssignment>(
    COLLECTIONS.projectRoleAssignments,
    { projectId, userId },
  );
  return rows[0] ?? null;
}

/** Inserts an assignment (fails loudly on a duplicate pair — the unique index). */
export async function insertAssignment(
  assignment: ProjectRoleAssignment,
): Promise<void> {
  await insertRecord(COLLECTIONS.projectRoleAssignments, {
    ...assignment,
    _id: assignmentId(assignment.projectId, assignment.userId),
  });
}

/** Changes an assignment's role in place. */
export async function setAssignmentRole(
  projectId: string,
  userId: string,
  roleId: string,
): Promise<void> {
  const result = await updateWhere(
    COLLECTIONS.projectRoleAssignments,
    { projectId, userId },
    { roleId },
  );
  if (result.matchedCount !== 1) throw new Error("Project role assignment not found.");
}

/**
 * Replaces an assignment's per-action overrides wholesale.
 *
 * Passing `undefined` for `overrides` clears the field entirely (`$unset`),
 * which is how "no overrides left" is represented — the same shape the old
 * object mutation produced when the last override was deleted.
 */
export async function setAssignmentOverrides(
  projectId: string,
  userId: string,
  overrides: Record<string, string> | undefined,
): Promise<void> {
  const result = await updateWhere(
    COLLECTIONS.projectRoleAssignments,
    { projectId, userId },
    { overrides },
  );
  if (result.matchedCount !== 1) throw new Error("Project role assignment not found.");
}

/** Deletes every assignment for a project (project teardown). */
export async function deleteAssignmentsForProject(projectId: string): Promise<void> {
  await deleteWhere(COLLECTIONS.projectRoleAssignments, { projectId });
}

/* ------------------------------------------------------------ membership -- */

/**
 * Adds a member to `project.memberIds` if not already present.
 *
 * `$addToSet` rather than a push: the roster is written from two directions
 * (project creation seeds it, role assignment appends to it) and a set is the
 * only shape that cannot accumulate duplicates.
 */
export async function addProjectMember(
  projectId: string,
  userId: string,
): Promise<void> {
  await addToSet(COLLECTIONS.projects, { _id: projectId }, "memberIds", userId);
}

/** Adds a project to `user.projectIds` if not already present. */
export async function addUserProject(userId: string, projectId: string): Promise<void> {
  await addToSet(COLLECTIONS.users, { _id: userId }, "projectIds", projectId);
}
