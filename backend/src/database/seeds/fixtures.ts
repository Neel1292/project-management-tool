import { AUDIT_ACTION_LABELS, auditLogs } from "@frontend/lib/mock/audit";
import {
  activity,
  announcements,
  dailySummary,
  projects,
  tasks,
  users,
} from "@frontend/lib/mock/data";
import { documents } from "@frontend/lib/mock/documents";
import { globalConnections, integrationCatalog, projectGitStore } from "@frontend/lib/mock/integrations";
import { jiraRemoteProjects, projectJiraStore } from "@frontend/lib/mock/jira";
import { miroAvailableBoards, projectMiroStore } from "@frontend/lib/mock/miro";
import { notifications } from "@frontend/lib/mock/notifications";
import {
  projectRoleAssignments,
  rolePermissionMatrix,
} from "@frontend/lib/mock/roles";
import {
  connectedAccounts,
  orgSecuritySettings,
  userSecurityProfile,
  userSessions,
} from "@frontend/lib/mock/security";
import { setupGuides } from "@frontend/lib/mock/setup-guides";
import {
  commonVaultItems,
  allCommonVaultPayloads,
} from "@frontend/lib/mock/common-vault-store";
import { allVaultPayloads, vaultItems } from "@frontend/lib/mock/vault-store";
import type { DocumentAccess, DocumentFileType } from "@frontend/lib/types";
import { nowIso } from "../../domain/ids";
import { hashPassword } from "../../domain/passwords";
import { config } from "../../config";
import { SCHEMA_VERSION } from "../schema";
import type { Database } from "../types";

/**
 * Seeds the API from the Phase 1–20 fixtures so switching the frontend from
 * mocks to HTTP does not change what any screen shows. Fixtures are evaluated
 * on every seed, which keeps relative timestamps ("due today") meaningful.
 *
 * Moved here from `store/seed.ts` when the file store was removed: this is
 * the *data*, and `database/seeds/mongo-seed.ts` is the *writer* that puts it
 * into MongoDB (boot on an empty database, and every test reset).
 */

const clone = <T>(value: T): T => structuredClone(value);

export const AUDIT_ACTIONS = Object.keys(AUDIT_ACTION_LABELS) as Array<
  keyof typeof AUDIT_ACTION_LABELS
>;

export const DOCUMENT_ACCESS_VALUES: DocumentAccess[] = [
  "project",
  "restricted",
  "organization",
];

export const DOCUMENT_TYPE_VALUES: DocumentFileType[] = [
  "pdf",
  "docx",
  "xlsx",
  "image",
  "text",
  "config",
  "other",
];

export function buildSeed(): {
  database: Database;
  vaultPayloads: Record<string, string>;
  commonVaultPayloads: Record<string, string>;
} {
  const now = nowIso();

  const credentials = Object.fromEntries(
    users.map((user) => [
      user.id,
      {
        passwordHash: config.seedPassword ? hashPassword(config.seedPassword) : "",
        updatedAt: now,
      },
    ]),
  );

  const database: Database = {
    schemaVersion: SCHEMA_VERSION,
    seededAt: now,
    users: clone(users),
    credentials,
    authSessions: [],
    /** Signup (schema v4): no organizations until an Organization signs up. */
    organizations: [],
    /** Signup (schema v4): tokens are minted per signup, none at seed time. */
    emailVerificationTokens: [],
    /** Phase 22: nobody is enrolled until they opt in. */
    mfa: {},
    projects: clone(projects),
    tasks: clone(tasks),
    activity: clone(activity),
    announcements: clone(announcements),
    notifications: clone(notifications),
    documents: clone(documents),
    setupGuides: clone(setupGuides),
    vaultItems: clone(vaultItems),
    commonVaultItems: clone(commonVaultItems),
    dailySummaryPreview: clone(dailySummary),
    dailySummaries: {},
    integrationCatalog: clone(integrationCatalog),
    globalConnections: clone(globalConnections),
    projectGit: clone(projectGitStore),
    jiraRemoteProjects: clone(jiraRemoteProjects),
    projectJira: clone(projectJiraStore),
    miroAvailableBoards: clone(miroAvailableBoards),
    projectMiro: clone(projectMiroStore),
    permissionMatrix: clone(rolePermissionMatrix),
    projectRoleAssignments: clone(projectRoleAssignments),
    auditLogs: clone(auditLogs),
    orgSecuritySettings: clone(orgSecuritySettings),
    userSessions: clone(userSessions),
    connectedAccounts: clone(connectedAccounts),
    userSecurityProfiles: { [userSecurityProfile.userId]: clone(userSecurityProfile) },
    enums: {
      documentAccess: [...DOCUMENT_ACCESS_VALUES],
      documentTypes: [...DOCUMENT_TYPE_VALUES],
    },
  };

  return {
    database,
    vaultPayloads: allVaultPayloads(),
    commonVaultPayloads: allCommonVaultPayloads(),
  };
}
