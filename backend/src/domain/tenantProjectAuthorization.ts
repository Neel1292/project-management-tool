import type { PermissionAction, Project, ProjectRoleAssignment, Task } from "@frontend/lib/types";

import { COLLECTIONS } from "../database/collections";
import { findOneWhere } from "../database/repositories/repo";
import { isOrganizationScoped } from "./access";
import { withTenantFilter, type TenantScope } from "./tenantScope";
import { forbidden, notFound } from "../http/errors";

/**
 * Phase T3 opt-in tenant authorization.
 *
 * Every lookup is constrained in MongoDB, not filtered after retrieval.
 * The legacy global permission matrix and User.orgRole MUST NOT grant tenant
 * permissions. Until per-tenant role templates exist, the only eligible grant
 * is an explicit project-assignment override for the requested action.
 * This deliberately denies some legitimate requests rather than widening
 * access using legacy global settings.
 *
 * No existing production route uses this module until its full service
 * read/write graph has been migrated to tenant-aware repositories.
 */
export interface TenantProjectAuthorization {
  readonly project: Project;
  readonly assignment: ProjectRoleAssignment;
}

async function scopedProject(scope: TenantScope, projectId: string): Promise<Project> {
  const project = await findOneWhere<Project>(
    COLLECTIONS.projects,
    withTenantFilter(scope, { _id: projectId }),
  );
  if (!project) throw notFound("Project not found.");
  return project;
}

async function scopedAssignment(
  scope: TenantScope,
  projectId: string,
): Promise<ProjectRoleAssignment | null> {
  return findOneWhere<ProjectRoleAssignment>(
    COLLECTIONS.projectRoleAssignments,
    withTenantFilter(scope, { projectId, userId: scope.actorId }),
  );
}

/**
 * Strict project-only grant: explicit 'allow' overrides on correctly owned
 * role-assignment records. Explicit deny, inheritance, global role and
 * legacy/unowned assignment all fail closed.
 */
export async function authorizeTenantProject(
  scope: TenantScope,
  projectId: string,
  action: PermissionAction,
): Promise<TenantProjectAuthorization> {
  const project = await scopedProject(scope, projectId);
  // Do not let a project role grant organization-wide administrative actions.
  if (isOrganizationScoped(action)) throw forbidden();

  const assignment = await scopedAssignment(scope, projectId);
  if (!assignment || assignment.overrides?.[action] !== "allow") {
    throw forbidden();
  }
  return { project, assignment };
}

/** A task must match BOTH tenant and owning project before it is returned. */
export async function authorizeTenantTask(
  scope: TenantScope,
  taskId: string,
  action: PermissionAction,
): Promise<TenantProjectAuthorization & { readonly task: Task }> {
  const task = await findOneWhere<Task>(
    COLLECTIONS.tasks,
    withTenantFilter(scope, { _id: taskId }),
  );
  if (!task) throw notFound("Task not found.");
  const result = await authorizeTenantProject(scope, task.projectId, action);
  return { ...result, task };
}
