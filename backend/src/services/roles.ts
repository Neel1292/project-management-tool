import type {
  PermissionAction,
  PermissionGrant,
  ProjectRoleAssignment,
  RoleDefinition,
  RoleId,
  User,
} from "@frontend/lib/types";
import {
  explainProjectGrant,
  resolveRoleGrant,
  roleIdForOrgRole,
  type PermissionMatrix,
} from "../domain/access";
import { ORG_ROLES } from "../domain/enums";
import { assignmentFor, findUser } from "../domain/scope";
import { badRequest, conflict, notFound } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import { findAll } from "../database/repositories/repo";
import { getPermissionMatrix, setSingleton } from "../database/repositories/appConfig";
import * as rolesRepo from "../database/repositories/roles";
import * as audit from "./audit";
import * as rolesFixtures from "@frontend/lib/mock/roles";

/**
 * Role templates and per-project assignments.
 *
 * Role *definitions* (name, description, `inheritsFrom`, member counts) are
 * static metadata; role *grants* live in the persisted `permissionMatrix`
 * document so an edit on `/settings/roles` takes effect on the very next
 * request rather than after a restart.
 *
 * Every function that touches the datastore is `async` since Phase 6: counts,
 * grants and assignments are queries against MongoDB.
 */

/** Inverse of the org-role → role-template mapping. */
function orgRoleForRoleId(roleId: RoleId) {
  const match = ORG_ROLES.find(
    (orgRole) => roleIdForOrgRole(orgRole) === roleId,
  );
  return match ?? "viewer";
}

/**
 * Role definitions with live member counts derived from the directory.
 *
 * Counts are recomputed per request because they must reflect org-role changes
 * immediately; the seeded `memberCount` is only a fallback.
 */
export async function listRoles(): Promise<RoleDefinition[]> {
  const [users, assignments] = await Promise.all([
    findAll<User>(COLLECTIONS.users),
    findAll<ProjectRoleAssignment>(COLLECTIONS.projectRoleAssignments),
  ]);

  const orgCounts = new Map<RoleId, number>();
  for (const user of users) {
    const roleId = roleIdForOrgRole(user.orgRole);
    orgCounts.set(roleId, (orgCounts.get(roleId) ?? 0) + 1);
  }

  const projectCounts = new Map<RoleId, number>();
  for (const assignment of assignments) {
    projectCounts.set(
      assignment.roleId,
      (projectCounts.get(assignment.roleId) ?? 0) + 1,
    );
  }

  return rolesFixtures.roleDefinitions.map((role) => ({
    ...role,
    memberCount: orgCounts.get(role.id) ?? projectCounts.get(role.id) ?? 0,
  }));
}

export function getPermissionGroups() {
  return rolesFixtures.PERMISSION_GROUPS.map((group) => ({
    ...group,
    actions: [...group.actions],
  }));
}

export function getPermissionLabels() {
  return { ...rolesFixtures.PERMISSION_LABELS };
}

export async function getRoleMatrix(): Promise<PermissionMatrix> {
  const matrix = await getPermissionMatrix();
  return Object.fromEntries(
    Object.keys(matrix).map((roleId) => [roleId, { ...matrix[roleId as RoleId] }]),
  ) as PermissionMatrix;
}

export async function resolveEffective(
  roleId: RoleId,
  action: PermissionAction,
): Promise<"allow" | "deny"> {
  return resolveRoleGrant(await getPermissionMatrix(), roleId, action);
}

/**
 * Updates one grant on a role template.
 *
 * The `admin` template is pinned to fully-allowed so an organization cannot
 * lock itself out of role management; the check belongs here rather than in the
 * UI because the UI is not a security boundary.
 *
 * Read-modify-write of the whole matrix document: it is one small document
 * read once per permission check anyway, and a dotted-field `$set` would
 * duplicate the matrix's shape in the query string.
 */
export async function updateRolePermission(
  actor: User,
  roleId: RoleId,
  action: PermissionAction,
  grant: PermissionGrant,
): Promise<void> {
  const matrix = await getPermissionMatrix();
  const roleMatrix = matrix[roleId];
  if (!roleMatrix) throw notFound("Role not found.");

  if (roleId === "admin" && grant !== "allow") {
    throw conflict("Administrator permissions cannot be reduced.");
  }

  roleMatrix[action] = grant;
  await setSingleton(
    "permissionMatrix",
    matrix as unknown as Record<string, unknown>,
  );

  await audit.record({
    userId: actor.id,
    action: "permission.changed",
    summary: `${actor.name} set ${roleId} · ${action} to ${grant}`,
    resourceType: "role",
    resourceId: roleId,
    resourceLabel: roleId,
    metadata: { action, grant },
  });
}

export async function listProjectAssignments(
  projectId: string,
): Promise<ProjectRoleAssignment[]> {
  const rows = await rolesRepo.listAssignments(projectId);
  return rows.map((entry) => ({
    ...entry,
    overrides: entry.overrides ? { ...entry.overrides } : undefined,
  }));
}

/**
 * Assigns a project role, creating the assignment if needed.
 *
 * Also keeps `project.memberIds` in step, because membership is what makes a
 * person appear on the project roster.
 */
export async function setProjectRole(
  actor: User,
  input: { projectId: string; userId: string; roleId: RoleId },
): Promise<ProjectRoleAssignment> {
  const user = await findUser(input.userId);

  const existing = await assignmentFor(input.projectId, input.userId);
  if (existing) {
    if (existing.roleId === input.roleId) return existing;
    const previous = existing.roleId;
    await rolesRepo.setAssignmentRole(
      input.projectId,
      input.userId,
      input.roleId,
    );
    await audit.record({
      userId: actor.id,
      action: "role.assigned",
      summary: `${actor.name} changed ${user.name}'s project role to ${input.roleId}`,
      resourceType: "user",
      resourceId: user.id,
      resourceLabel: user.name,
      projectId: input.projectId,
      metadata: { from: previous, to: input.roleId },
    });
    return { ...existing, roleId: input.roleId };
  }

  const assignment: ProjectRoleAssignment = {
    projectId: input.projectId,
    userId: input.userId,
    roleId: input.roleId,
  };

  await rolesRepo.insertAssignment(assignment);
  await rolesRepo.addProjectMember(input.projectId, input.userId);
  await rolesRepo.addUserProject(input.userId, input.projectId);

  await audit.record({
    userId: actor.id,
    action: "role.assigned",
    summary: `${actor.name} assigned ${user.name} as ${input.roleId}`,
    resourceType: "user",
    resourceId: user.id,
    resourceLabel: user.name,
    projectId: input.projectId,
    metadata: { roleId: input.roleId },
  });

  return assignment;
}

/**
 * Sets or clears a single per-action override.
 *
 * Passing `grant: null` removes the key entirely so the action falls back to the
 * role template, which is the only way back to "inherit". The overrides object
 * is always written back as a whole — it holds at most a handful of keys.
 */
export async function setProjectOverride(
  actor: User,
  input: {
    projectId: string;
    userId: string;
    action: PermissionAction;
    grant: PermissionGrant | null;
  },
): Promise<ProjectRoleAssignment> {
  const assignment = await assignmentFor(input.projectId, input.userId);
  if (!assignment) {
    throw notFound("No project role assignment found for this member.");
  }

  const overrides: Record<string, string> = { ...(assignment.overrides ?? {}) };
  if (input.grant === null) {
    delete overrides[input.action];
  } else {
    overrides[input.action] = input.grant;
  }
  await rolesRepo.setAssignmentOverrides(
    input.projectId,
    input.userId,
    overrides,
  );

  const user = await findUser(input.userId);
  await audit.record({
    userId: actor.id,
    action: "permission.changed",
    summary: `${actor.name} set an override for ${user.name} · ${input.action}`,
    resourceType: "user",
    resourceId: user.id,
    resourceLabel: user.name,
    projectId: input.projectId,
    metadata: { action: input.action, grant: input.grant ?? "inherit" },
  });

  return {
    ...assignment,
    overrides: { ...overrides },
  };
}

/**
 * Explains a single decision for the permission inspector on the project
 * settings screen: which layer (override / role / inherited) produced it.
 */
export async function explainProjectPermission(
  projectId: string,
  userId: string,
  action: PermissionAction,
) {
  const assignment = await assignmentFor(projectId, userId);
  if (!assignment) {
    throw badRequest("This member has no project role assignment.");
  }
  return explainProjectGrant(await getPermissionMatrix(), assignment, action);
}

export { orgRoleForRoleId };
