import type {
  AccountType,
  AuditAction,
  CiStatus,
  DocumentAccess,
  DocumentFileType,
  GitProvider,
  IntegrationCategory,
  IntegrationConnectionStatus,
  IntegrationProvider,
  JiraIssuePriority,
  JiraIssueStatus,
  MfaPolicy,
  NotificationType,
  OrgRole,
  PermissionAction,
  PermissionGrant,
  ProjectStatus,
  PullRequestStatus,
  RoleId,
  SsoProviderStatus,
  TaskPriority,
  TaskStatus,
  VaultEnvironment,
  VaultSecretType,
} from "@frontend/lib/types";
import { AUDIT_ACTION_LABELS } from "@frontend/lib/mock/audit";
import { PERMISSION_LABELS } from "@frontend/lib/mock/roles";

/**
 * Canonical enum catalogs.
 *
 * Every request validator derives its `allowed` list from this module, so the
 * API and the TypeScript union types can never drift: adding a member to a union
 * in `lib/types` surfaces here as a type error rather than as a runtime
 * surprise. Nothing else in the backend should re-declare these lists.
 */

export const ORG_ROLES = [
  "admin",
  "project_manager",
  "team_lead",
  "member",
  "viewer",
] as const satisfies readonly OrgRole[];

/**
 * The account types a signup form may offer — an explicit choice, never
 * inferred from the email domain or anything else.
 */
export const ACCOUNT_TYPES = [
  "individual",
  "organization",
] as const satisfies readonly AccountType[];

/**
 * The only org roles public signup may grant, and only to the *creator* of an
 * Organization account — the "senior position" of the signup brief.
 *
 * A server-side allowlist, read from the payload only to check membership:
 * a request claiming `team_lead`, `viewer` or any system role is rejected, and
 * an Individual account is always `member` regardless of what it sends. This
 * list is the single place that decides; nothing else may widen it.
 */
export const SENIOR_ORG_ROLES = ["admin", "project_manager"] as const satisfies readonly OrgRole[];

export const PROJECT_STATUSES = [
  "active",
  "planning",
  "on_hold",
  "completed",
  "archived",
] as const satisfies readonly ProjectStatus[];

export const TASK_STATUSES = [
  "backlog",
  "todo",
  "in_progress",
  "review",
  "blocked",
  "done",
] as const satisfies readonly TaskStatus[];

export const TASK_PRIORITIES = [
  "low",
  "medium",
  "high",
  "critical",
] as const satisfies readonly TaskPriority[];

export const DOCUMENT_ACCESS_VALUES = [
  "project",
  "restricted",
  "organization",
] as const satisfies readonly DocumentAccess[];

export const DOCUMENT_TYPE_VALUES = [
  "pdf",
  "docx",
  "xlsx",
  "image",
  "text",
  "config",
  "other",
] as const satisfies readonly DocumentFileType[];

export const VAULT_SECRET_TYPES = [
  "api_key",
  "token",
  "password",
  "env_var",
  "ssh_key",
  "certificate",
  "credential",
  "other",
] as const satisfies readonly VaultSecretType[];

export const VAULT_ENVIRONMENTS = [
  "development",
  "staging",
  "production",
] as const satisfies readonly VaultEnvironment[];

export const INTEGRATION_PROVIDERS = [
  "github",
  "gitlab",
  "jira",
  "miro",
  "slack",
  "google_drive",
] as const satisfies readonly IntegrationProvider[];

export const GIT_PROVIDERS = [
  "github",
  "gitlab",
] as const satisfies readonly GitProvider[];

export const INTEGRATION_CATEGORIES = [
  "development",
  "project_management",
  "design",
  "communication",
  "storage",
] as const satisfies readonly IntegrationCategory[];

export const INTEGRATION_CONNECTION_STATUSES = [
  "connected",
  "available",
  "error",
] as const satisfies readonly IntegrationConnectionStatus[];

export const CI_STATUSES = [
  "success",
  "pending",
  "failure",
  "cancelled",
  "skipped",
] as const satisfies readonly CiStatus[];

export const PULL_REQUEST_STATUSES = [
  "open",
  "draft",
  "merged",
  "closed",
  "review_requested",
] as const satisfies readonly PullRequestStatus[];

export const JIRA_PRIORITIES = [
  "lowest",
  "low",
  "medium",
  "high",
  "highest",
] as const satisfies readonly JiraIssuePriority[];

export const JIRA_STATUSES = [
  "to_do",
  "in_progress",
  "in_review",
  "done",
  "blocked",
] as const satisfies readonly JiraIssueStatus[];

export const MFA_POLICIES = [
  "off",
  "optional",
  "required",
] as const satisfies readonly MfaPolicy[];

export const SSO_STATUSES = [
  "available",
  "configured",
  "enforced",
] as const satisfies readonly SsoProviderStatus[];

export const ANNOUNCEMENT_AUDIENCES = [
  "organization",
  "project",
] as const;

export const ANNOUNCEMENT_PRIORITIES = ["normal", "important"] as const;

export const PERMISSION_GRANTS = [
  "allow",
  "deny",
  "inherit",
] as const satisfies readonly PermissionGrant[];

/** Labeled catalogs that the frontend renders directly. */
export const AUDIT_ACTIONS = Object.keys(
  AUDIT_ACTION_LABELS,
) as readonly AuditAction[];

export const PERMISSION_ACTIONS = Object.keys(
  PERMISSION_LABELS,
) as readonly PermissionAction[];

/** Role templates, kept here so route validators do not import mock fixtures. */
export const ROLE_IDS = [
  "admin",
  "project_manager",
  "team_lead",
  "developer",
  "designer",
  "qa",
  "viewer",
  "custom_security_auditor",
] as const satisfies readonly RoleId[];

export const NOTIFICATION_TYPES = [
  "task_assigned",
  "task_updated",
  "mention",
  "comment",
  "announcement",
  "pr_created",
  "pr_merged",
  "document_uploaded",
  "vault_updated",
  "permission_changed",
  "integration_event",
] as const satisfies readonly NotificationType[];