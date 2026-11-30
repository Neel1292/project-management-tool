import {
  orgRoleToRoleId,
  roleDefinitions,
} from "@frontend/lib/mock/roles";
import type {
  OrgRole,
  PermissionAction,
  PermissionGrant,
  ProjectRoleAssignment,
  RoleId,
  User,
} from "@frontend/lib/types";

/**
 * Authorization model (server side).
 *
 *   User → Org role → Project membership → Project role → Permission
 *
 * The Phase 1–20 UI only *hides* unauthorized actions; this module is the
 * enforcement point. Role templates live in the persisted permission matrix so
 * `/settings/roles` edits take effect on the next request.
 */

export type PermissionMatrix = Record<
  RoleId,
  Record<PermissionAction, PermissionGrant>
>;

/** Maps a user onto the role template that represents their org role. */
export function roleIdForOrgRole(orgRole: OrgRole): RoleId {
  return (orgRoleToRoleId as Record<string, RoleId>)[orgRole] ?? "viewer";
}

const inheritsFrom: Partial<Record<RoleId, RoleId>> = Object.fromEntries(
  roleDefinitions
    .filter((role) => role.inheritsFrom)
    .map((role) => [role.id, role.inheritsFrom as RoleId]),
);

/**
 * Resolves a role template grant, walking `inheritsFrom` when the template says
 * `inherit`. Unknown/cyclic chains deny.
 */
export function resolveRoleGrant(
  matrix: PermissionMatrix,
  roleId: RoleId,
  action: PermissionAction,
  visited: Set<RoleId> = new Set(),
): "allow" | "deny" {
  if (visited.has(roleId)) return "deny";
  visited.add(roleId);

  const grant = matrix[roleId]?.[action];
  if (grant === "allow" || grant === "deny") return grant;

  const parent = inheritsFrom[roleId];
  if (parent) return resolveRoleGrant(matrix, parent, action, visited);
  return "deny";
}

export interface ProjectGrantExplanation {
  effective: "allow" | "deny";
  source: "override" | "role" | "inherited";
  grant: PermissionGrant;
}

/** Explains how a single project assignment resolves one action. */
export function explainProjectGrant(
  matrix: PermissionMatrix,
  assignment: ProjectRoleAssignment,
  action: PermissionAction,
): ProjectGrantExplanation {
  const override = assignment.overrides?.[action];
  if (override === "allow" || override === "deny") {
    return { effective: override, source: "override", grant: override };
  }
  const roleGrant = matrix[assignment.roleId]?.[action];
  if (roleGrant === "allow" || roleGrant === "deny") {
    return { effective: roleGrant, source: "role", grant: roleGrant };
  }
  return {
    effective: resolveRoleGrant(matrix, assignment.roleId, action),
    source: "inherited",
    grant: "inherit",
  };
}

/** Organization-level decision — what `/auth/permissions` reports. */
export function canAtOrg(
  matrix: PermissionMatrix,
  user: User,
  action: PermissionAction,
): boolean {
  return resolveRoleGrant(matrix, roleIdForOrgRole(user.orgRole), action) === "allow";
}

/** Full organization permission map used by the UI for affordances. */
export function permissionMap(
  matrix: PermissionMatrix,
  user: User,
): Record<PermissionAction, boolean> {
  const roleId = roleIdForOrgRole(user.orgRole);
  const actions = Object.keys(matrix[roleId] ?? {}) as PermissionAction[];
  const map = {} as Record<PermissionAction, boolean>;
  for (const action of actions) {
    map[action] = resolveRoleGrant(matrix, roleId, action) === "allow";
  }
  return map;
}

/**
 * Actions that belong to the whole organization and can never be granted by a
 * project-level role or override.
 *
 * Without this, a project role such as `project_manager` (which allows
 * `team.manage`) would hand out organization-wide reach through a *project*
 * assignment — a privilege-escalation path that is easy to open by accident
 * with one `requireProjectAccess("team.manage")`.
 *
 * Project-scoped powers like `task.edit` or `vault.reveal` are deliberately
 * absent: those are exactly what a project role is *for*.
 */
const ORGANIZATION_SCOPED: ReadonlySet<PermissionAction> = new Set<PermissionAction>([
  "team.manage",
  "role.manage",
  "security.manage",
  "audit.view",
]);

/** True when only the organization role may grant this action. */
export function isOrganizationScoped(action: PermissionAction): boolean {
  return ORGANIZATION_SCOPED.has(action);
}

/**
 * Effective decision for a request.
 *
 * - An explicit `deny` override on the project assignment always wins.
 * - Otherwise an explicit/derived `allow` from either the project role or the
 *   organization role is sufficient.
 * - Membership is not required for organization-wide roles such as `admin`.
 * - Organization-scoped actions are decided by the organization role alone, so
 *   a project assignment cannot widen an organization's reach.
 */
export function can(
  matrix: PermissionMatrix,
  user: User,
  action: PermissionAction,
  assignment?: ProjectRoleAssignment,
): boolean {
  if (isOrganizationScoped(action)) {
    return canAtOrg(matrix, user, action);
  }

  if (assignment) {
    const explanation = explainProjectGrant(matrix, assignment, action);
    if (explanation.source === "override" && explanation.effective === "deny") {
      return false;
    }
    if (explanation.effective === "allow") return true;
  }
  return canAtOrg(matrix, user, action);
}