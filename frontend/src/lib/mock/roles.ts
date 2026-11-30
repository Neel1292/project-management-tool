import type {
  PermissionAction,
  PermissionGrant,
  PermissionGroup,
  ProjectRoleAssignment,
  RoleDefinition,
  RoleId,
} from "@/lib/types";

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    id: "projects",
    label: "Projects",
    actions: [
      "project.view",
      "project.create",
      "project.edit",
      "project.delete",
    ],
  },
  {
    id: "tasks",
    label: "Tasks",
    actions: [
      "task.view",
      "task.create",
      "task.assign",
      "task.edit",
      "task.move",
      "task.delete",
    ],
  },
  {
    id: "vault",
    label: "Vault",
    actions: [
      "vault.view",
      "vault.reveal",
      "vault.create",
      "vault.edit",
      "vault.delete",
    ],
  },
  {
    id: "documents",
    label: "Documents",
    actions: [
      "document.view",
      "document.upload",
      "document.edit",
      "document.delete",
    ],
  },
  {
    id: "announcements",
    label: "Announcements",
    actions: [
      "announcement.create",
      "announcement.edit",
      "announcement.delete",
    ],
  },
  {
    id: "integrations",
    label: "Integrations",
    actions: [
      "integration.view",
      "integration.configure",
      "integration.manage",
    ],
  },
  {
    id: "team",
    label: "Team & roles",
    actions: ["team.manage", "role.manage", "audit.view", "security.manage"],
  },
];

export const PERMISSION_LABELS: Record<PermissionAction, string> = {
  "project.view": "View",
  "project.create": "Create",
  "project.edit": "Edit",
  "project.delete": "Delete",
  "task.view": "View",
  "task.create": "Create",
  "task.assign": "Assign",
  "task.edit": "Edit",
  "task.move": "Move",
  "task.delete": "Delete",
  "vault.view": "View",
  "vault.reveal": "Reveal",
  "vault.create": "Create",
  "vault.edit": "Edit",
  "vault.delete": "Delete",
  "document.view": "View",
  "document.upload": "Upload",
  "document.edit": "Edit",
  "document.delete": "Delete",
  "announcement.create": "Create",
  "announcement.edit": "Edit",
  "announcement.delete": "Delete",
  "integration.view": "View",
  "integration.configure": "Configure",
  "integration.manage": "Manage",
  "team.manage": "Manage team",
  "role.manage": "Manage roles",
  "audit.view": "View audit logs",
  "security.manage": "Manage security",
};

function all(grant: PermissionGrant): Record<PermissionAction, PermissionGrant> {
  const actions = Object.keys(PERMISSION_LABELS) as PermissionAction[];
  return Object.fromEntries(actions.map((a) => [a, grant])) as Record<
    PermissionAction,
    PermissionGrant
  >;
}

function merge(
  base: Record<PermissionAction, PermissionGrant>,
  patch: Partial<Record<PermissionAction, PermissionGrant>>,
): Record<PermissionAction, PermissionGrant> {
  return { ...base, ...patch };
}

/** Role template grants — inherit resolves against inheritsFrom at read time */
export const rolePermissionMatrix: Record<
  RoleId,
  Record<PermissionAction, PermissionGrant>
> = {
  admin: all("allow"),
  project_manager: merge(all("allow"), {
    "role.manage": "deny",
    "security.manage": "deny",
  }),
  team_lead: merge(all("deny"), {
    "project.view": "allow",
    "project.edit": "allow",
    "task.view": "allow",
    "task.create": "allow",
    "task.assign": "allow",
    "task.edit": "allow",
    "task.move": "allow",
    "task.delete": "allow",
    "vault.view": "allow",
    "vault.reveal": "allow",
    "document.view": "allow",
    "document.upload": "allow",
    "document.edit": "allow",
    "announcement.create": "allow",
    "announcement.edit": "allow",
    "integration.view": "allow",
    "integration.configure": "allow",
  }),
  developer: merge(all("deny"), {
    "project.view": "allow",
    "task.view": "allow",
    "task.create": "allow",
    "task.edit": "allow",
    "task.move": "allow",
    "vault.view": "allow",
    "document.view": "allow",
    "document.upload": "allow",
    "integration.view": "allow",
  }),
  designer: merge(all("deny"), {
    "project.view": "allow",
    "task.view": "allow",
    "task.create": "allow",
    "task.edit": "allow",
    "task.move": "allow",
    "document.view": "allow",
    "document.upload": "allow",
    "document.edit": "allow",
    "integration.view": "allow",
  }),
  qa: merge(all("deny"), {
    "project.view": "allow",
    "task.view": "allow",
    "task.create": "allow",
    "task.edit": "allow",
    "task.move": "allow",
    "document.view": "allow",
    "integration.view": "allow",
  }),
  viewer: merge(all("deny"), {
    "project.view": "allow",
    "task.view": "allow",
    "document.view": "allow",
    "integration.view": "allow",
  }),
  custom_security_auditor: merge(all("deny"), {
    "project.view": "allow",
    "task.view": "allow",
    "vault.view": "allow",
    "vault.reveal": "allow",
    "document.view": "allow",
    "integration.view": "allow",
    "audit.view": "allow",
  }),
};

export const roleDefinitions: RoleDefinition[] = [
  {
    id: "admin",
    name: "Admin",
    description: "Full organization control including roles and security.",
    scope: "organization",
    builtin: true,
    memberCount: 1,
  },
  {
    id: "project_manager",
    name: "Project Manager",
    description: "Owns projects, team assignment, vault, and announcements.",
    scope: "organization",
    builtin: true,
    inheritsFrom: undefined,
    memberCount: 1,
  },
  {
    id: "team_lead",
    name: "Team Lead",
    description: "Leads delivery inside assigned projects; limited org admin.",
    scope: "project",
    builtin: true,
    inheritsFrom: "developer",
    memberCount: 1,
  },
  {
    id: "developer",
    name: "Developer",
    description: "Implements work: tasks, documents, integration view.",
    scope: "project",
    builtin: true,
    memberCount: 1,
  },
  {
    id: "designer",
    name: "Designer",
    description: "Design delivery with document edit and task updates.",
    scope: "project",
    builtin: true,
    memberCount: 1,
  },
  {
    id: "qa",
    name: "QA",
    description: "Validates delivery; can move and comment on tasks.",
    scope: "project",
    builtin: true,
    memberCount: 0,
  },
  {
    id: "viewer",
    name: "Viewer",
    description: "Read-only access to projects, tasks, and documents.",
    scope: "organization",
    builtin: true,
    memberCount: 0,
  },
  {
    id: "custom_security_auditor",
    name: "Security Auditor",
    description: "Custom role: read projects and reveal vault for audits.",
    scope: "organization",
    builtin: false,
    inheritsFrom: "viewer",
    memberCount: 0,
  },
];

/** Maps org user roles onto role templates */
export const orgRoleToRoleId: Record<string, RoleId> = {
  admin: "admin",
  project_manager: "project_manager",
  team_lead: "team_lead",
  member: "developer",
  viewer: "viewer",
};

export const projectRoleAssignments: ProjectRoleAssignment[] = [
  {
    projectId: "proj-1",
    userId: "user-1",
    roleId: "project_manager",
  },
  {
    projectId: "proj-1",
    userId: "user-2",
    roleId: "team_lead",
  },
  {
    projectId: "proj-1",
    userId: "user-3",
    roleId: "developer",
    overrides: {
      "vault.reveal": "deny",
    },
  },
  {
    projectId: "proj-1",
    userId: "user-5",
    roleId: "admin",
  },
  {
    projectId: "proj-2",
    userId: "user-1",
    roleId: "project_manager",
  },
  {
    projectId: "proj-2",
    userId: "user-2",
    roleId: "team_lead",
  },
  {
    projectId: "proj-2",
    userId: "user-4",
    roleId: "designer",
  },
];

export function resolveRoleGrant(
  roleId: RoleId,
  action: PermissionAction,
  visited: Set<RoleId> = new Set(),
): "allow" | "deny" {
  if (visited.has(roleId)) return "deny";
  visited.add(roleId);
  const matrix = rolePermissionMatrix[roleId];
  const grant = matrix[action];
  if (grant === "allow" || grant === "deny") return grant;
  const role = roleDefinitions.find((r) => r.id === roleId);
  if (role?.inheritsFrom) {
    return resolveRoleGrant(role.inheritsFrom, action, visited);
  }
  return "deny";
}

export function effectiveProjectGrant(
  assignment: ProjectRoleAssignment,
  action: PermissionAction,
): {
  effective: "allow" | "deny";
  source: "override" | "role" | "inherited";
  grant: PermissionGrant;
} {
  const override = assignment.overrides?.[action];
  if (override === "allow" || override === "deny") {
    return { effective: override, source: "override", grant: override };
  }
  const roleGrant = rolePermissionMatrix[assignment.roleId][action];
  if (roleGrant === "allow" || roleGrant === "deny") {
    return { effective: roleGrant, source: "role", grant: roleGrant };
  }
  const effective = resolveRoleGrant(assignment.roleId, action);
  return { effective, source: "inherited", grant: "inherit" };
}
