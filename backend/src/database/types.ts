import type {
  ActivityItem,
  Announcement,
  AuditLogEntry,
  CommonVaultItem,
  ConnectedAccount,
  DailySummaryPreview,
  DailySummaryReport,
  DocumentAccess,
  DocumentFileType,
  GitProvider,
  GlobalIntegrationConnection,
  IntegrationCatalogItem,
  JiraRemoteProject,
  MiroBoard,
  NotificationItem,
  OrgSecuritySettings,
  Organization,
  PermissionAction,
  PermissionGrant,
  Project,
  ProjectDocument,
  ProjectGitWorkspace,
  ProjectJiraWorkspace,
  ProjectMiroWorkspace,
  ProjectRoleAssignment,
  RoleId,
  SetupGuide,
  Task,
  User,
  UserSecurityProfile,
  UserSession,
  VaultItem,
} from "@frontend/lib/types";

import type { SealedSecret } from "../domain/crypto";
import type { StoredRecoveryCode } from "../domain/recoveryCodes";

/**
 * The datastore's document shape — the JSON `Database`, minus persistence.
 *
 * ## Why this lives in `database/`
 *
 * This was the in-memory `store/store.ts` document that every service read
 * through `getDb()`. Migration Phase 6 removed that snapshot: services now
 * query repositories per collection. The *shape* survives in three places that
 * still legitimately talk about "the whole document at once":
 *
 *   - `assemble`/`disassemble` (round-trip fidelity — proven by `persist.test.ts`)
 *   - the fixture seed (`database/seeds/fixtures.ts`)
 *   - the JSON → Mongo importer, which reads the rollback artifact whole
 *
 * Nothing in the request path assembles a `Database` any more.
 */

export type PermissionMatrix = Record<
  RoleId,
  Record<PermissionAction, PermissionGrant>
>;

/** TOTP enrolment for one member. */
export interface MfaEnrollment {
  userId: string;
  /**
   * The shared TOTP secret, **encrypted** — it is a credential. Storing it in the
   * clear would let anyone who reads the datastore mint valid codes.
   */
  secret: SealedSecret;
  /**
   * false while enrolment is in progress: the member has a secret but has not yet
   * proven their app works. Nothing is enforced until they confirm.
   */
  active: boolean;
  enrolledAt?: string;
  lastUsedAt?: string;
  /** scrypt hashes only; the plaintext codes were shown once and discarded. */
  recoveryCodes: StoredRecoveryCode[];
}

export interface Credential {
  /** `scrypt$<saltHex>$<hashHex>` — never a plaintext password. */
  passwordHash: string;
  updatedAt: string;
}

export interface AuthSession {
  id: string;
  userId: string;
  /** Optional until tenant-scoped session issuance is introduced. Never trust client headers. */
  organizationId?: string;
  /** SHA-256 of the bearer token; the token itself is never stored. */
  tokenHash: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  userAgent?: string;
  ipMasked?: string;
  devIssued?: boolean;
}

/**
 * A single-use email-activation token (signup plan §5.3).
 *
 * Only `sha256(token)` is stored — never the raw token — so a leaked datastore
 * yields no usable activation link, exactly like `AuthSession.tokenHash`.
 * No `id`: the unique `tokenHash` is the natural key (records without an `id`
 * get a deterministic content-hash `_id` in the repository layer).
 */
export interface EmailVerificationToken {
  /** SHA-256 of the token; unique — also the replay-rejection key. */
  tokenHash: string;
  userId: string;
  /** ISO string on this side; a BSON Date in Mongo for the TTL index. */
  expiresAt: string;
  /** Set the moment the token is spent; single-use. */
  usedAt?: string;
  createdAt: string;
}

export interface Database {
  schemaVersion: number;
  seededAt: string;
  users: User[];
  /**
   * Organizations created by an Organization signup. Empty for an
   * Individual-only workspace — no membership sub-collection yet; the link
   * from a user to their org is `User.organizationId`.
   */
  organizations: Organization[];
  credentials: Record<string, Credential>;
  authSessions: AuthSession[];
  /** Pending/spent email-activation tokens. Rows are cleaned up by the TTL index. */
  emailVerificationTokens: EmailVerificationToken[];
  /** Keyed by userId. */
  mfa: Record<string, MfaEnrollment>;
  projects: Project[];
  tasks: Task[];
  activity: ActivityItem[];
  announcements: Announcement[];
  notifications: NotificationItem[];
  documents: ProjectDocument[];
  setupGuides: Record<string, SetupGuide>;
  vaultItems: VaultItem[];
  /**
   * Organization-wide secrets (the Common Secret Vault). Deliberately a
   * separate array rather than `vaultItems` with a nullable `projectId`:
   * keeping project rows unchanged means the project vault's "every item
   * belongs to a project" invariant still holds, and the two surfaces cannot
   * leak into each other by accident.
   */
  commonVaultItems: CommonVaultItem[];
  dailySummaryPreview: DailySummaryPreview;
  dailySummaries: Record<string, DailySummaryReport>;
  integrationCatalog: IntegrationCatalogItem[];
  globalConnections: GlobalIntegrationConnection[];
  projectGit: Record<string, Partial<Record<GitProvider, ProjectGitWorkspace>>>;
  jiraRemoteProjects: JiraRemoteProject[];
  projectJira: Record<string, ProjectJiraWorkspace>;
  miroAvailableBoards: MiroBoard[];
  projectMiro: Record<string, ProjectMiroWorkspace>;
  permissionMatrix: PermissionMatrix;
  projectRoleAssignments: ProjectRoleAssignment[];
  auditLogs: AuditLogEntry[];
  orgSecuritySettings: OrgSecuritySettings;
  userSessions: UserSession[];
  connectedAccounts: ConnectedAccount[];
  userSecurityProfiles: Record<string, UserSecurityProfile>;
  /** Enum catalogs the API validates against, kept on the record for filtering. */
  enums: {
    documentAccess: DocumentAccess[];
    documentTypes: DocumentFileType[];
  };
}
