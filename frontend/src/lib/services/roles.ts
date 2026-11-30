import { api, attempt, ensureSession } from "@/lib/api/http";
import type {
  AuditAction,
  AuditLogEntry,
  PermissionAction,
  PermissionGrant,
  ProjectRoleAssignment,
  RoleDefinition,
  RoleId,
} from "@/lib/types";

/* ------------------------------------------------------------------ roles -- */

/**
 * Client-side mirrors of the role-template ↔ org-role mapping.
 *
 * These only drive dropdown labels; the API is the enforcement point, so a
 * mismatch here cannot grant access.
 */
const ORG_ROLE_BY_ROLE_ID: Record<string, string> = {
  admin: "admin",
  project_manager: "project_manager",
  team_lead: "team_lead",
  developer: "member",
  designer: "member",
  qa: "member",
  viewer: "viewer",
  custom_security_auditor: "viewer",
};

const ROLE_ID_BY_ORG_ROLE: Record<string, RoleId> = {
  admin: "admin",
  project_manager: "project_manager",
  team_lead: "team_lead",
  member: "developer",
  viewer: "viewer",
};

export const roleService = {
  listRoles: async (): Promise<RoleDefinition[]> => {
    await ensureSession();
    return api.get<RoleDefinition[]>("/roles");
  },

  async getPermissionGroups() {
    await ensureSession();
    return api.get<import("@/lib/types").PermissionGroup[]>("/roles/groups");
  },

  async getPermissionLabels() {
    await ensureSession();
    return api.get<Record<PermissionAction, string>>("/roles/labels");
  },

  async getRoleMatrix() {
    await ensureSession();
    return api.get<
      Record<RoleId, Record<PermissionAction, PermissionGrant>>
    >("/roles/matrix");
  },

  async resolveEffective(roleId: RoleId, action: PermissionAction) {
    await ensureSession();
    const { effective } = await api.get<{ effective: "allow" | "deny" }>(
      `/roles/${roleId}/resolve?action=${action}`,
    );
    return effective;
  },

  updateRolePermission: (roleId: RoleId, action: PermissionAction, grant: PermissionGrant) =>
    attempt(() =>
      api.patch<{ ok: true }>(`/roles/${roleId}/permissions`, { action, grant }),
    ),

  async listProjectAssignments(projectId: string): Promise<ProjectRoleAssignment[]> {
    await ensureSession();
    return api.get<ProjectRoleAssignment[]>(`/roles/projects/${projectId}`);
  },

  setProjectRole: (input: { projectId: string; userId: string; roleId: RoleId }) =>
    attempt(() =>
      api.put<ProjectRoleAssignment>(`/roles/projects/${input.projectId}`, {
        userId: input.userId,
        roleId: input.roleId,
      }),
    ),

  /** Omitting `grant` (or passing null) clears the override and restores inherit. */
  setProjectOverride: (input: {
    projectId: string;
    userId: string;
    action: PermissionAction;
    grant: PermissionGrant | null;
  }) =>
    attempt(() =>
      api.put<ProjectRoleAssignment>(`/roles/projects/${input.projectId}/overrides`, {
        userId: input.userId,
        action: input.action,
        grant: input.grant,
      }),
    ),

  async explainProjectPermission(
    projectId: string,
    userId: string,
    action: PermissionAction,
  ) {
    await ensureSession();
    return api.get<{
      effective: "allow" | "deny";
      source: "override" | "role" | "inherited";
      grant: PermissionGrant;
    }>(`/roles/projects/${projectId}/${userId}/explain?action=${action}`);
  },

  orgRoleForRoleId: (roleId: RoleId): string => ORG_ROLE_BY_ROLE_ID[roleId] ?? "viewer",

  roleIdForOrgRole: (orgRole: string): RoleId =>
    ROLE_ID_BY_ORG_ROLE[orgRole] ?? "viewer",
};

/* ------------------------------------------------------------------ audit -- */

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  "vault.updated": "Vault updated",
  "vault.revealed": "Vault revealed",
  "task.moved": "Task moved",
  "task.created": "Task created",
  "task.updated": "Task updated",
  "document.uploaded": "Document uploaded",
  "document.deleted": "Document deleted",
  "announcement.created": "Announcement created",
  "permission.changed": "Permission changed",
  "role.assigned": "Role assigned",
  "integration.connected": "Integration connected",
  "integration.disconnected": "Integration disconnected",
  "member.added": "Member added",
  "member.removed": "Member removed",
  "project.created": "Project created",
  "project.updated": "Project updated",
  "project.archived": "Project archived",
  "project.deleted": "Project deleted",
  "login.success": "Signed in",
  "settings.updated": "Settings updated",
  "profile.updated": "Profile updated",
};

export const auditService = {
  actionLabels: AUDIT_ACTION_LABELS,

  async list(filters?: {
    query?: string;
    userId?: string | "all";
    projectId?: string | "all";
    action?: AuditAction | "all";
    from?: string;
    to?: string;
  }): Promise<AuditLogEntry[]> {
    await ensureSession();
    const params = new URLSearchParams();
    if (filters?.query) params.set("query", filters.query);
    if (filters?.userId) params.set("userId", filters.userId);
    if (filters?.projectId) params.set("projectId", filters.projectId);
    if (filters?.action) params.set("action", filters.action);
    if (filters?.from) params.set("from", filters.from);
    if (filters?.to) params.set("to", filters.to);
    // 0 means "everything" — the screen has an explicit show-all control.
    params.set("limit", "0");

    return api.get<AuditLogEntry[]>(`/audit?${params.toString()}`);
  },

  async listActions(): Promise<AuditAction[]> {
    await ensureSession();
    return api.get<AuditAction[]>("/audit/actions");
  },
};