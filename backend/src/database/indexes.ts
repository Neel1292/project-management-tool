import { COLLECTIONS } from "./collections";

/**
 * Index declarations — the single place they are defined.
 *
 * An index is described here as plain data (a name, a key, options). Nothing in
 * this file touches a database; `bootstrap.ts` turns these declarations into
 * `createIndex` calls on boot. That split keeps the *what* (the data model)
 * reviewable on its own, separate from the *how* (connection lifecycle).
 *
 * ## Why indexes are code, not a manual step
 *
 * Several invariants the app relies on — a unique login email, a unique project
 * key, a unique session token — are only truly enforced **by the database**. An
 * application-level "does this email already exist?" check is a fast path, not a
 * guarantee: two concurrent requests can both pass the check and both insert.
 * The unique index is what turns that race into a deterministic error. If an
 * index could be missing because someone forgot a manual step, the guarantee is
 * gone. Declaring them here means every environment bootstraps the same
 * constraints.
 *
 * ## Field order
 *
 * Compound indexes follow the **equality → range → sort** rule: fields matched
 * exactly come first, then fields filtered by a range, then the sort field. A
 * `(projectId, status)` index serves `?projectId=X&status=todo` and also
 * `?projectId=X` alone (a prefix), but not `?status=todo` alone.
 */

/** Options accepted by a declaration, mirroring the driver's `CreateIndexesOptions`. */
export interface IndexDeclaration {
  /** Collection to build the index on. */
  collection: string;
  /** The index key, e.g. `{ email: 1 }` or `{ userId: 1, lastSeenAt: -1 }`. */
  key: Record<string, 1 | -1>;
  /**
   * Human-readable name. Using an explicit name (rather than letting the driver
   * derive one) means `createIndex` is idempotent — re-running bootstrap with a
   * changed key produces a *new* named index instead of silently colliding with
   * an auto-generated name.
   */
  name: string;
  /** Enforce uniqueness at the database level. */
  unique?: boolean;
  /**
   * Expire documents this many seconds after the indexed date field. Used for
   * session and token cleanup — Mongo's TTL monitor deletes them in the
   * background. `0` means "expire immediately once the field is in the past".
   */
  expireAfterSeconds?: number;
}

/* -------------------------------------------------------------------------- */
/* Indexes                                                                    */
/* -------------------------------------------------------------------------- */

export const INDEXES: readonly IndexDeclaration[] = [
  // --- users ----------------------------------------------------------------
  // Login looks up by email. Unique because "one account per email" is the
  // identity policy; this is the authoritative duplicate guard for signup.
  { collection: COLLECTIONS.users, key: { email: 1 }, name: "users_email_unique", unique: true },

  // --- auth_sessions --------------------------------------------------------
  // Every authenticated request resolves a token by its SHA-256 hash.
  {
    collection: COLLECTIONS.authSessions,
    key: { tokenHash: 1 },
    name: "auth_sessions_tokenHash_unique",
    unique: true,
  },
  // Automatic cleanup of expired sessions (the TTL monitor reaps them).
  {
    collection: COLLECTIONS.authSessions,
    key: { expiresAt: 1 },
    name: "auth_sessions_expiresAt_ttl",
    expireAfterSeconds: 0,
  },
  // "My sessions" list and the least-recently-seen eviction policy.
  {
    collection: COLLECTIONS.authSessions,
    key: { userId: 1, lastSeenAt: -1 },
    name: "auth_sessions_userId_lastSeenAt",
  },

  // --- projects -------------------------------------------------------------
  // Project creation conflicts → 409. Unique keys are the human-facing ID.
  { collection: COLLECTIONS.projects, key: { key: 1 }, name: "projects_key_unique", unique: true },

  // --- tasks ----------------------------------------------------------------
  // Task key allocation and conflict detection.
  { collection: COLLECTIONS.tasks, key: { key: 1 }, name: "tasks_key_unique", unique: true },
  // Board columns and status filters within a project.
  { collection: COLLECTIONS.tasks, key: { projectId: 1, status: 1 }, name: "tasks_projectId_status" },
  // "/tasks/my-work": tasks assigned to me, sorted by due date.
  {
    collection: COLLECTIONS.tasks,
    key: { assigneeId: 1, dueDate: 1, status: 1 },
    name: "tasks_assigneeId_dueDate_status",
  },

  // --- task_comments --------------------------------------------------------
  { collection: COLLECTIONS.taskComments, key: { taskId: 1, createdAt: 1 }, name: "task_comments_taskId_createdAt" },

  // --- vault ----------------------------------------------------------------
  // Vault list, pinned first then most-recent.
  {
    collection: COLLECTIONS.vaultItems,
    key: { projectId: 1, pinned: -1, updatedAt: -1 },
    name: "vault_items_projectId_pinned_updatedAt",
  },
  // `vault_payloads` needs no index beyond `_id` — point lookups only.

  // --- common vault ---------------------------------------------------------
  {
    collection: COLLECTIONS.commonVaultItems,
    key: { pinned: -1, updatedAt: -1 },
    name: "common_vault_items_pinned_updatedAt",
  },

  // --- audit ----------------------------------------------------------------
  // The `/audit` filters. `timestamp` descending is the default view.
  { collection: COLLECTIONS.auditLogs, key: { timestamp: -1 }, name: "audit_logs_timestamp" },
  { collection: COLLECTIONS.auditLogs, key: { userId: 1, timestamp: -1 }, name: "audit_logs_userId_timestamp" },
  { collection: COLLECTIONS.auditLogs, key: { action: 1 }, name: "audit_logs_action" },
  { collection: COLLECTIONS.auditLogs, key: { projectId: 1 }, name: "audit_logs_projectId" },

  // --- notifications --------------------------------------------------------
  // Unread badge count and the notifications list, newest first.
  {
    collection: COLLECTIONS.notifications,
    key: { userId: 1, read: 1, createdAt: -1 },
    name: "notifications_userId_read_createdAt",
  },

  // --- documents / announcements / activity ---------------------------------
  { collection: COLLECTIONS.documents, key: { projectId: 1, updatedAt: -1 }, name: "documents_projectId_updatedAt" },
  {
    collection: COLLECTIONS.announcements,
    key: { projectId: 1, createdAt: -1 },
    name: "announcements_projectId_createdAt",
  },
  { collection: COLLECTIONS.activity, key: { projectId: 1, at: -1 }, name: "activity_projectId_at" },

  // --- project_role_assignments ---------------------------------------------
  // Authorization source of truth: one assignment per (project, user). Unique so
  // a double-grant cannot create two rows with potentially different roles.
  {
    collection: COLLECTIONS.projectRoleAssignments,
    key: { projectId: 1, userId: 1 },
    name: "project_role_assignments_projectId_userId_unique",
    unique: true,
  },

  // --- organizations (signup) -----------------------------------------------
  // Unique org slug — the de-duplicated, URL-safe handle derived from the name.
  { collection: COLLECTIONS.organizations, key: { slug: 1 }, name: "organizations_slug_unique", unique: true },

  // --- tenant membership (future tenant-aware authorization) -----------------
  {
    collection: COLLECTIONS.organizationMemberships,
    key: { organizationId: 1, userId: 1 },
    name: "organization_memberships_organizationId_userId_unique",
    unique: true,
  },
  {
    collection: COLLECTIONS.organizationMemberships,
    key: { userId: 1, status: 1 },
    name: "organization_memberships_userId_status",
  },

  // --- email verification tokens (signup) -----------------------------------
  // Token lookup by hash; unique so a replayed token cannot match two rows.
  {
    collection: COLLECTIONS.emailVerificationTokens,
    key: { tokenHash: 1 },
    name: "email_verification_tokens_tokenHash_unique",
    unique: true,
  },
  // Auto-expire tokens once past their validity window.
  {
    collection: COLLECTIONS.emailVerificationTokens,
    key: { expiresAt: 1 },
    name: "email_verification_tokens_expiresAt_ttl",
    expireAfterSeconds: 0,
  },
];

/** Every index declared for a given collection (used by tests and bootstrap). */
export function indexesFor(collection: string): IndexDeclaration[] {
  return INDEXES.filter((index) => index.collection === collection);
}
