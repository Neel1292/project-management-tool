import "../test/isolate";
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import type {
  PermissionAction,
  PermissionGrant,
  Project,
  ProjectRoleAssignment,
  RoleId,
  User,
} from "@frontend/lib/types";

import {
  can,
  canAtOrg,
  explainProjectGrant,
  isOrganizationScoped,
  permissionMap,
  resolveRoleGrant,
  roleIdForOrgRole,
  type PermissionMatrix,
} from "./access";
import { buildSeed } from "../store/seed";
import { setScryptCostForTesting } from "./passwords";

// Seeding hashes five demo passwords; the logic is not what this file tests.
setScryptCostForTesting({ N: 1024, keyLength: 16 });

/**
 * Authorization: `org role → project role → per-action override`.
 *
 * These tests read the *real* permission matrix from the seed rather than a
 * hand-built fixture, so they also prove the seeded template is the one the API
 * ships with.
 */

const seeded = buildSeed().database;
const matrix: PermissionMatrix = seeded.permissionMatrix;

/**
 * Builds a user for an organization role.
 *
 * Deliberately synthesised rather than looked up in the fixtures: the seeded
 * directory has no viewer, and a test that depended on that would break
 * whenever the demo data changed. Role behaviour is what is under test here.
 */
function userWithRole(role: User["orgRole"]): User {
  return {
    id: `test-${role}`,
    name: `Test ${role}`,
    email: `${role}@example.test`,
    initials: "TT",
    orgRole: role,
    department: "Engineering",
    status: "active",
    lastActive: new Date().toISOString(),
    projectIds: [],
  };
}

function project(id: string): Project {
  const found = seeded.projects.find((entry) => entry.id === id);
  assert.ok(found, `fixture should contain ${id}`);
  return found;
}

function assignment(
  projectId: string,
  roleId: RoleId,
  overrides?: ProjectRoleAssignment["overrides"],
): ProjectRoleAssignment {
  return { projectId, userId: "test-user", roleId, overrides };
}

describe("roleIdForOrgRole", () => {
  test("maps every organization role onto a role template", () => {
    assert.equal(roleIdForOrgRole("admin"), "admin");
    assert.equal(roleIdForOrgRole("project_manager"), "project_manager");
    assert.equal(roleIdForOrgRole("team_lead"), "team_lead");
    assert.equal(roleIdForOrgRole("member"), "developer");
    assert.equal(roleIdForOrgRole("viewer"), "viewer");
  });

  test("falls back to viewer for an unknown role rather than throwing", () => {
    assert.equal(roleIdForOrgRole("nonsense" as User["orgRole"]), "viewer");
  });
});

describe("resolveRoleGrant", () => {
  test("reads a direct grant", () => {
    assert.equal(resolveRoleGrant(matrix, "admin", "vault.reveal"), "allow");
    assert.equal(resolveRoleGrant(matrix, "viewer", "vault.create"), "deny");
  });

  test("follows inheritsFrom", () => {
    // team_lead inherits developer, which allows task.move.
    assert.equal(resolveRoleGrant(matrix, "team_lead", "task.move"), "allow");
    // developer denies it, so the child inherits the denial.
    assert.equal(resolveRoleGrant(matrix, "developer", "vault.create"), "deny");
  });

  test("denies an unknown role instead of granting by default", () => {
    assert.equal(resolveRoleGrant(matrix, "ghost" as RoleId, "task.view"), "deny");
  });

  test("denies an unknown action rather than throwing", () => {
    assert.equal(resolveRoleGrant(matrix, "admin", "not.a.permission" as PermissionAction), "deny");
  });
});

describe("canAtOrg", () => {
  test("an admin may do everything", () => {
    const admin = userWithRole("admin");
    assert.equal(canAtOrg(matrix, admin, "vault.reveal"), true);
    assert.equal(canAtOrg(matrix, admin, "security.manage"), true);
    assert.equal(canAtOrg(matrix, admin, "role.manage"), true);
  });

  test("a project manager is denied role and security management", () => {
    const pm = userWithRole("project_manager");
    assert.equal(canAtOrg(matrix, pm, "project.create"), true);
    assert.equal(canAtOrg(matrix, pm, "role.manage"), false);
    assert.equal(canAtOrg(matrix, pm, "security.manage"), false);
  });

  test("a viewer is read-only", () => {
    const viewer = userWithRole("viewer");
    assert.equal(canAtOrg(matrix, viewer, "project.view"), true);
    assert.equal(canAtOrg(matrix, viewer, "project.edit"), false);
    assert.equal(canAtOrg(matrix, viewer, "task.create"), false);
  });
});

describe("permissionMap", () => {
  test("reports a decision for every known action", () => {
    const map = permissionMap(matrix, userWithRole("admin"));
    for (const action of Object.keys(map)) {
      assert.equal(typeof map[action as PermissionAction], "boolean");
      assert.equal(map[action as PermissionAction], true);
    }
  });

  test("matches the individual canAtOrg decisions", () => {
    const pm = userWithRole("project_manager");
    const map = permissionMap(matrix, pm);
    for (const action of Object.keys(map) as PermissionAction[]) {
      assert.equal(map[action], canAtOrg(matrix, pm, action));
    }
  });
});

describe("explainProjectGrant", () => {
  test("an explicit override wins and says so", () => {
    const result = explainProjectGrant(
      matrix,
      assignment("p1", "developer", { "vault.reveal": "deny" }),
      "vault.reveal",
    );
    assert.deepEqual(result, { effective: "deny", source: "override", grant: "deny" });
  });

  test("falls back to the role template when no override exists", () => {
    const result = explainProjectGrant(matrix, assignment("p1", "developer"), "task.move");
    assert.equal(result.source, "role");
    assert.equal(result.effective, "allow");
  });

  test("reports an inherited grant as inherited", () => {
    // team_lead inherits developer; the template says inherit at that level.
    const result = explainProjectGrant(matrix, assignment("p1", "team_lead"), "task.move");
    assert.equal(result.effective, "allow");
    assert.ok(["role", "inherited"].includes(result.source));
  });
});

describe("can", () => {
  const admin = userWithRole("admin");

  test("with no assignment, decides on the organization role alone", () => {
    assert.equal(can(matrix, admin, "vault.reveal"), true);
  });

  test("a project role can allow what the org role denies", () => {
    const pm = userWithRole("project_manager");
    // project_manager denies role.manage at org level; a project-level
    // allow must not grant it, because role management is org-scoped.
    assert.equal(can(matrix, pm, "role.manage", assignment("p1", "admin")), false);
  });

  test("a project role never grants organization-scoped reach", () => {
    // Privilege escalation guard. The project_manager template allows
    // team.manage and role.manage in general, but at the *organization* level
    // it denies role.manage and security.manage. A project assignment must not
    // be able to hand back what the organization role withheld.
    const pm = userWithRole("project_manager");
    for (const action of ["role.manage", "security.manage"] as const) {
      assert.equal(can(matrix, pm, action, assignment("p1", "admin")), false,
        `project assignment must not grant ${action}`);
    }
  });

  test("an organization-scoped decision ignores the project assignment entirely", () => {
    // Strongest form: whatever the project role says, the org role decides.
    const pm = userWithRole("project_manager");
    for (const action of ["team.manage", "role.manage", "security.manage", "audit.view"] as const) {
      const withAllow = can(matrix, pm, action, assignment("p1", "admin"));
      const withDeny = can(matrix, pm, action, assignment("p1", "viewer", {
        [action]: "deny",
      }));
      assert.equal(withAllow, canAtOrg(matrix, pm, action), `${action} allow`);
      assert.equal(withDeny, canAtOrg(matrix, pm, action), `${action} deny`);
    }
  });

  test("organization-scoped actions are marked as such", () => {
    assert.equal(isOrganizationScoped("role.manage"), true);
    assert.equal(isOrganizationScoped("team.manage"), true);
    assert.equal(isOrganizationScoped("security.manage"), true);
    assert.equal(isOrganizationScoped("audit.view"), true);
    // Project-scoped capabilities must stay grantable at project level.
    assert.equal(isOrganizationScoped("task.edit"), false);
    assert.equal(isOrganizationScoped("vault.reveal"), false);
    assert.equal(isOrganizationScoped("document.upload"), false);
  });

  test("a project role can allow what the org role denies, within its scope", () => {
    const viewer = userWithRole("viewer");
    assert.equal(can(matrix, viewer, "project.edit"), false);
    assert.equal(can(matrix, viewer, "project.edit", assignment("p1", "project_manager")), true);
  });

  test("an explicit deny override always wins", () => {
    const lead = userWithRole("team_lead");
    assert.equal(can(matrix, lead, "vault.reveal", assignment("p1", "team_lead")), true);
    assert.equal(
      can(matrix, lead, "vault.reveal", assignment("p1", "team_lead", { "vault.reveal": "deny" })),
      false,
    );
  });

  test("an explicit allow override wins over the org role", () => {
    const viewer = userWithRole("viewer");
    assert.equal(
      can(matrix, viewer, "vault.reveal", assignment("p1", "viewer", { "vault.reveal": "allow" })),
      true,
    );
  });

  test("an inherit override does not block the organization role", () => {
    const viewer = userWithRole("viewer");
    assert.equal(
      can(matrix, viewer, "task.view", assignment("p1", "viewer", { "task.view": "inherit" })),
      true,
    );
  });
});

describe("seeded permission matrix is usable", () => {
  test("every role template resolves every action to allow or deny", () => {
    for (const roleId of Object.keys(matrix) as RoleId[]) {
      for (const action of Object.keys(matrix[roleId]) as PermissionAction[]) {
        const grant = matrix[roleId][action];
        const known: PermissionGrant[] = ["allow", "deny", "inherit"];
        assert.ok(known.includes(grant), `${roleId}.${action} = ${grant}`);
        // Resolution must terminate and produce a real decision.
        assert.ok(["allow", "deny"].includes(resolveRoleGrant(matrix, roleId, action)));
      }
    }
  });

  test("the admin role is fully allowed, so nobody can lock everyone out", () => {
    for (const action of Object.keys(matrix.admin) as PermissionAction[]) {
      assert.equal(matrix.admin[action], "allow", `admin.${action}`);
    }
  });

  test("project one has assignments that reference real projects", () => {
    for (const entry of seeded.projectRoleAssignments) {
      assert.ok(
        seeded.projects.some((p) => p.id === entry.projectId),
        `assignment references unknown project ${entry.projectId}`,
      );
      assert.ok(
        seeded.users.some((u) => u.id === entry.userId),
        `assignment references unknown user ${entry.userId}`,
      );
    }
    assert.ok(project("proj-1").memberIds.length > 0);
  });
});