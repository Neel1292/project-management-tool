export type OrgRole = "admin" | "project_manager" | "team_lead" | "member" | "viewer";

export type ProjectStatus =
  | "active"
  | "planning"
  | "on_hold"
  | "completed"
  | "archived";

export type TaskStatus =
  | "backlog"
  | "todo"
  | "in_progress"
  | "review"
  | "blocked"
  | "done";

export type TaskPriority = "low" | "medium" | "high" | "critical";

export type PermissionAction =
  | "project.view"
  | "project.create"
  | "project.edit"
  | "project.delete"
  | "task.view"
  | "task.create"
  | "task.assign"
  | "task.edit"
  | "task.move"
  | "task.delete"
  | "vault.view"
  | "vault.reveal"
  | "vault.create"
  | "vault.edit"
  | "vault.delete"
  | "document.view"
  | "document.upload"
  | "document.edit"
  | "document.delete"
  | "team.manage"
  | "announcement.create"
  | "announcement.edit"
  | "announcement.delete"
  | "integration.view"
  | "integration.configure"
  | "integration.manage"
  | "role.manage"
  | "audit.view"
  | "security.manage";

export type RoleScope = "organization" | "project";

export type RoleId =
  | "admin"
  | "project_manager"
  | "team_lead"
  | "developer"
  | "designer"
  | "qa"
  | "viewer"
  | "custom_security_auditor";

/** allowed | denied | inherits from parent/org role */
export type PermissionGrant = "allow" | "deny" | "inherit";

export interface RoleDefinition {
  id: RoleId;
  name: string;
  description: string;
  scope: RoleScope;
  builtin: boolean;
  inheritsFrom?: RoleId;
  memberCount: number;
}

export interface PermissionGroup {
  id: string;
  label: string;
  actions: PermissionAction[];
}

export interface ProjectRoleAssignment {
  projectId: string;
  userId: string;
  roleId: RoleId;
  /** Per-action overrides; missing keys inherit from role template */
  overrides?: Partial<Record<PermissionAction, PermissionGrant>>;
}

export type DocumentFileType =
  | "pdf"
  | "docx"
  | "xlsx"
  | "image"
  | "text"
  | "config"
  | "other";

export type DocumentAccess = "project" | "restricted" | "organization";

export interface ProjectDocument {
  id: string;
  projectId: string | null;
  name: string;
  type: DocumentFileType;
  sizeLabel: string;
  sizeBytes: number;
  ownerId: string;
  updatedAt: string;
  version: string;
  access: DocumentAccess;
  folder: string;
  pinned: boolean;
  previewText?: string;
}

export type VaultSecretType =
  | "api_key"
  | "token"
  | "password"
  | "env_var"
  | "ssh_key"
  | "certificate"
  | "credential"
  | "other";

export type VaultEnvironment = "development" | "staging" | "production";

/** Public vault metadata — never includes plaintext values */
export interface VaultItem {
  id: string;
  projectId: string;
  name: string;
  type: VaultSecretType;
  environment: VaultEnvironment;
  ownerId: string;
  updatedAt: string;
  lastAccessedAt?: string;
  updatedById: string;
  pinned: boolean;
  description?: string;
}

/**
 * Everything a vault row shows, minus the project it belongs to.
 *
 * Shared by the project vault and the organization-wide Common Secret Vault.
 * The presentational pieces (table, editor dialog) are typed against this shape
 * precisely so they can serve both without pretending a common secret lives in
 * a project.
 */
export type VaultItemMeta = Omit<VaultItem, "projectId">;

/**
 * An item in the Common Secret Vault: shared credentials that belong to the
 * whole workspace rather than to any one project. Same public metadata as a
 * project vault row, with no project attached.
 */
export type CommonVaultItem = VaultItemMeta;

export const VAULT_TYPE_LABELS: Record<VaultSecretType, string> = {
  api_key: "API Keys",
  token: "Tokens",
  password: "Passwords",
  env_var: "Environment Variables",
  ssh_key: "SSH Keys",
  certificate: "Certificates",
  credential: "Credentials",
  other: "Other Secrets",
};

export const VAULT_ENV_LABELS: Record<VaultEnvironment, string> = {
  development: "Development",
  staging: "Staging",
  production: "Production",
};

/**
 * The explicit choice on the signup form.
 *
 * Never inferred from the email domain or anything else: the person picks
 * Individual or Organization, and the server validates against this union.
 */
export type AccountType = "individual" | "organization";

/**
 * A workspace record created by an **Organization** signup.
 *
 * Deliberately minimal — name, unique slug, who created it, when. There is no
 * membership sub-collection yet: the link to people is `User.organizationId`
 * plus the creator's org role. A fuller membership model belongs with real
 * multi-tenancy, not with signup.
 */
export interface Organization {
  id: string;
  name: string;
  slug: string;
  /** The user who created it — the account granted the senior org role. */
  createdBy: string;
  createdAt: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  initials: string;
  orgRole: OrgRole;
  department: string;
  status: "active" | "invited" | "disabled";
  lastActive: string;
  projectIds: string[];
  /** Present only on Organization accounts; absent for Individual ones. */
  organizationId?: string;
  /**
   * Absent = email not yet verified (the pending state after signup).
   * Tracked separately from `status`, so the account-lifecycle enum is
   * untouched by the verification flow.
   */
  emailVerifiedAt?: string;
}

export interface ProjectMember {
  userId: string;
  role: "project_manager" | "team_lead" | "developer" | "designer" | "qa" | "viewer";
}

export interface Project {
  id: string;
  key: string;
  name: string;
  description: string;
  status: ProjectStatus;
  progress: number;
  iconColor: string;
  managerId: string;
  memberIds: string[];
  startDate: string;
  targetDate: string;
  openTasks: number;
  blockedTasks: number;
  lastActivity: string;
}

export interface TaskComment {
  id: string;
  authorId: string;
  body: string;
  createdAt: string;
}

export interface TaskChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface TaskAttachment {
  id: string;
  name: string;
  sizeLabel: string;
}

export interface Task {
  id: string;
  key: string;
  title: string;
  description: string;
  projectId: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId?: string;
  reporterId: string;
  dueDate?: string;
  labels: string[];
  commentCount: number;
  hasAttachment: boolean;
  hasPr: boolean;
  checklist: TaskChecklistItem[];
  comments: TaskComment[];
  attachments: TaskAttachment[];
  gitBranch?: string;
  pullRequest?: { number: number; title: string; status: string };
  jiraIssue?: {
    id: string;
    title: string;
    priority?: string;
    status?: string;
    assigneeName?: string;
    labels?: string[];
    url?: string;
  };
  updatedAt: string;
}

export const KANBAN_COLUMNS: { id: TaskStatus; label: string }[] = [
  { id: "backlog", label: "Backlog" },
  { id: "todo", label: "Todo" },
  { id: "in_progress", label: "In Progress" },
  { id: "review", label: "Review" },
  { id: "blocked", label: "Blocked" },
  { id: "done", label: "Done" },
];

export interface ActivityItem {
  id: string;
  type:
    | "task_completed"
    | "pr_created"
    | "document_uploaded"
    | "announcement"
    | "member_added"
    | "vault_updated";
  title: string;
  description: string;
  projectId?: string;
  userId: string;
  createdAt: string;
}

export interface AnnouncementAttachment {
  id: string;
  name: string;
  sizeLabel: string;
}

export interface Announcement {
  id: string;
  title: string;
  content: string;
  authorId: string;
  audience: "organization" | "project";
  projectId?: string;
  priority: "normal" | "important";
  createdAt: string;
  pinned: boolean;
  archived: boolean;
  attachments: AnnouncementAttachment[];
}

export type NotificationType =
  | "task_assigned"
  | "task_updated"
  | "mention"
  | "comment"
  | "announcement"
  | "pr_created"
  | "pr_merged"
  | "document_uploaded"
  | "vault_updated"
  | "permission_changed"
  | "integration_event";

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  projectId?: string;
  href: string;
  read: boolean;
  createdAt: string;
  type: NotificationType;
  userId: string;
}

export interface SetupGuideBlock {
  id: string;
  kind: "paragraph" | "heading" | "code" | "command" | "list" | "callout";
  text?: string;
  language?: string;
  items?: string[];
  tone?: "info" | "warning";
}

export interface SetupGuideSection {
  id: string;
  title: string;
  blocks: SetupGuideBlock[];
}

export interface SetupGuideVersion {
  id: string;
  label: string;
  updatedAt: string;
  authorId: string;
  summary: string;
}

export interface SetupGuide {
  projectId: string;
  title: string;
  currentVersionId: string;
  sections: SetupGuideSection[];
  versions: SetupGuideVersion[];
}

export interface DailySummaryEodTask {
  key: string;
  title: string;
}

export interface DailySummaryEodItem {
  projectId?: string;
  projectName: string;
  tasks: DailySummaryEodTask[];
}

export interface DailySummaryPreview {
  completed: number;
  inProgress: number;
  blocked: number;
  projectsWorkedOn: string[];
  /** Point-wise EOD: project → tasks/tickets */
  items: DailySummaryEodItem[];
  /** Flat text for clipboard (mirrors `items`) */
  draftSummary: string;
  syncedLabel?: string;
}

export interface DailySummaryActivityItem {
  id: string;
  label: string;
  detail: string;
  minutes: number;
}

export interface DailySummaryReport {
  date: string;
  completedTaskIds: string[];
  inProgressTaskIds: string[];
  blockedTaskIds: string[];
  projectIds: string[];
  notes: string;
  activity: DailySummaryActivityItem[];
  aiSummary: string;
  aiGeneratedAt?: string;
  aiIsMock: true;
}

export type ProjectHealth = "on_track" | "needs_attention" | "at_risk";

export interface DashboardData {
  kpis: {
    activeProjects: number;
    activeProjectsDelta: number;
    myOpenTasks: number;
    highPriorityCount: number;
    dueTodayDone: number;
    dueTodayTotal: number;
    teamUtilization: number;
    utilizationLabel: string;
    blockedTasks: number;
  };
  projects: Project[];
  myTasks: Task[];
  activity: ActivityItem[];
  dailySummary: DailySummaryPreview;
}

export type IntegrationProvider =
  | "github"
  | "gitlab"
  | "jira"
  | "miro"
  | "slack"
  | "google_drive";

export type IntegrationCategory =
  | "development"
  | "project_management"
  | "design"
  | "communication"
  | "storage";

export type IntegrationConnectionStatus =
  | "connected"
  | "available"
  | "error";

export type GitProvider = "github" | "gitlab";

export type CiStatus =
  | "success"
  | "pending"
  | "failure"
  | "cancelled"
  | "skipped";

export type PullRequestStatus =
  | "open"
  | "draft"
  | "merged"
  | "closed"
  | "review_requested";

export interface IntegrationCatalogItem {
  provider: IntegrationProvider;
  name: string;
  category: IntegrationCategory;
  description: string;
  supportsGlobal: boolean;
  supportsProject: boolean;
  /** Phase-ready providers have interactive mock flows */
  phaseReady: boolean;
}

export interface GlobalIntegrationConnection {
  id: string;
  provider: IntegrationProvider;
  status: IntegrationConnectionStatus;
  accountLabel?: string;
  connectedAt?: string;
  connectedById?: string;
  lastSyncAt?: string;
  errorMessage?: string;
  /** Mock only — never a live OAuth session */
  isMock: true;
}

export interface GitRepositoryLink {
  id: string;
  projectId: string;
  provider: GitProvider;
  fullName: string;
  defaultBranch: string;
  url: string;
  connectedAt: string;
  connectedById: string;
  lastSyncAt: string;
  ciStatus: CiStatus;
  private: boolean;
  isMock: true;
}

export interface GitBranch {
  id: string;
  name: string;
  protected: boolean;
  lastCommitSha: string;
  lastCommitMessage: string;
  lastCommitAt: string;
  authorName: string;
}

export interface GitPullRequest {
  id: string;
  number: number;
  title: string;
  status: PullRequestStatus;
  authorName: string;
  sourceBranch: string;
  targetBranch: string;
  createdAt: string;
  updatedAt: string;
  url: string;
  linkedTaskKey?: string;
  ciStatus: CiStatus;
  reviewLabel?: string;
}

export interface GitCommit {
  id: string;
  sha: string;
  message: string;
  authorName: string;
  committedAt: string;
  branch: string;
  url: string;
}

export interface GitIssue {
  id: string;
  number: number;
  title: string;
  state: "open" | "closed";
  authorName: string;
  labels: string[];
  updatedAt: string;
  url: string;
}

export interface ProjectGitWorkspace {
  repository: GitRepositoryLink | null;
  branches: GitBranch[];
  pullRequests: GitPullRequest[];
  commits: GitCommit[];
  issues: GitIssue[];
}

export type JiraIssuePriority =
  | "lowest"
  | "low"
  | "medium"
  | "high"
  | "highest";

export type JiraIssueStatus =
  | "to_do"
  | "in_progress"
  | "in_review"
  | "done"
  | "blocked";

export interface JiraRemoteProject {
  id: string;
  key: string;
  name: string;
  url: string;
}

export interface ProjectJiraLink {
  id: string;
  projectId: string;
  jiraProjectId: string;
  jiraProjectKey: string;
  jiraProjectName: string;
  siteUrl: string;
  connectedAt: string;
  connectedById: string;
  lastSyncAt: string;
  isMock: true;
}

export interface JiraIssue {
  id: string;
  key: string;
  title: string;
  priority: JiraIssuePriority;
  status: JiraIssueStatus;
  assigneeName: string;
  labels: string[];
  updatedAt: string;
  url: string;
  linkedTaskId?: string;
  linkedTaskKey?: string;
}

export interface ProjectJiraWorkspace {
  link: ProjectJiraLink | null;
  issues: JiraIssue[];
}

export interface MiroBoard {
  id: string;
  name: string;
  ownerName: string;
  ownerId?: string;
  updatedAt: string;
  url: string;
  description?: string;
}

export interface ProjectMiroWorkspace {
  boards: MiroBoard[];
}

export type AuditAction =
  | "vault.updated"
  | "vault.revealed"
  | "task.moved"
  | "task.created"
  | "task.updated"
  | "document.uploaded"
  | "document.deleted"
  | "announcement.created"
  | "permission.changed"
  | "role.assigned"
  | "integration.connected"
  | "integration.disconnected"
  | "member.added"
  | "member.removed"
  | "project.created"
  | "project.updated"
  | "project.archived"
  | "project.deleted"
  | "login.success"
  | "settings.updated"
  | "profile.updated";

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  userId: string;
  action: AuditAction;
  /** Human-readable summary, e.g. "User updated vault item" */
  summary: string;
  resourceType: string;
  resourceId?: string;
  resourceLabel: string;
  projectId?: string;
  metadata?: Record<string, string>;
}

export type MfaPolicy = "off" | "optional" | "required";

export type SsoProviderStatus = "available" | "configured" | "enforced";

export interface OrgSecuritySettings {
  passwordMinLength: number;
  passwordRequireUppercase: boolean;
  passwordRequireNumber: boolean;
  passwordRequireSymbol: boolean;
  passwordExpiryDays: number | null;
  mfaPolicy: MfaPolicy;
  sessionTimeoutMinutes: number;
  idleLockMinutes: number;
  maxSessionsPerUser: number;
  ssoProvider: string;
  ssoStatus: SsoProviderStatus;
  ipAllowlistEnabled: boolean;
  ipAllowlist: string[];
  vaultRevealRequiresConfirm: boolean;
  vaultRevealAutoHideSeconds: number;
  loginAlertEmail: boolean;
  updatedAt: string;
  updatedById: string;
}

export interface SecurityPostureItem {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}

export interface UserSession {
  id: string;
  userId: string;
  deviceLabel: string;
  browser: string;
  location: string;
  ipMasked: string;
  lastActiveAt: string;
  createdAt: string;
  current: boolean;
}

export interface ConnectedAccount {
  id: string;
  userId: string;
  provider: "google" | "github" | "microsoft" | "okta";
  label: string;
  email?: string;
  connectedAt: string;
  status: "connected" | "expired";
}

export interface UserSecurityProfile {
  userId: string;
  mfaEnabled: boolean;
  mfaMethod?: "authenticator" | "sms";
  passwordLastChangedAt: string;
  recoveryCodesRemaining: number;
}
