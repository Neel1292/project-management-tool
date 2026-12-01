/**
 * MongoDB collection names — the single place they are declared.
 *
 * Every place that touches the database refers to a collection by one of these
 * constants rather than a string literal. That means a rename is one edit here,
 * and a typo in a collection name is a compile error instead of an empty result
 * set at runtime.
 *
 * ## Naming
 *
 * Collections are `snake_case` and plural. This is not the existing JSON key
 * (`users`, `authSessions`, …) — those keys describe the shape of one flat
 * document, whereas these describe discrete collections. The mapping between a
 * JSON field and its collection is declared once, in the importer
 * (`database/migrations/json-to-mongo.ts`), so the two vocabularies never mix
 * inside the repository code.
 *
 * ## Keyed maps and singletons
 *
 * The JSON store models some data as `Record<key, value>` maps and singletons
 * (`credentials`, `mfa`, `orgSecuritySettings`, …). In Mongo each becomes a real
 * collection of documents keyed by their natural key — `credentials` is one
 * document per user, `app_config` holds the four named singletons. See
 * `indexes.ts` for the unique constraints that make those keys authoritative.
 */

export const COLLECTIONS = {
  /** Users, with 1:1 credential / MFA / security-profile embedded. */
  users: "users",
  /** Projects, with their integration workspaces embedded. */
  projects: "projects",
  /** Tasks. Comments live in `task_comments` (unbounded → referenced). */
  tasks: "tasks",
  /** Task comments, extracted from the embedded `tasks[].comments[]`. */
  taskComments: "task_comments",
  /** Login sessions. TTL-indexed on `expiresAt`. */
  authSessions: "auth_sessions",
  /** Vault item metadata — never a secret value. */
  vaultItems: "vault_items",
  /** AES-256-GCM-sealed vault payloads, opaque ciphertext only. */
  vaultPayloads: "vault_payloads",
  /** Organization-wide secrets (the Common Secret Vault). */
  commonVaultItems: "common_vault_items",
  /** Audit log — highest growth, retention-managed. */
  auditLogs: "audit_logs",
  notifications: "notifications",
  documents: "documents",
  announcements: "announcements",
  activity: "activity",
  /** Project role assignments — the authorization source of truth. */
  projectRoleAssignments: "project_role_assignments",
  /** Per-user daily summary reports, keyed by user. */
  dailySummaries: "daily_summaries",
  globalConnections: "global_connections",
  connectedAccounts: "connected_accounts",
  /** Per-user UI/session preferences (distinct from `authSessions`). */
  userSessions: "user_sessions",
  /** Read-mostly catalog of available integrations. */
  integrationCatalog: "integration_catalog",
  jiraRemoteProjects: "jira_remote_projects",
  miroAvailableBoards: "miro_boards",

  /**
   * The four named singletons, one document per `_id`:
   * `orgSecuritySettings`, `permissionMatrix`, `enums`, `dailySummaryPreview`.
   *
   * Grouping them keeps the tiny, read-on-every-request config in one place
   * instead of scattering it across collections where copies could diverge.
   */
  appConfig: "app_config",

  // --- Added by the secure-signup / onboarding work -------------------------
  /** Organizations created by "Organization" signup (lightweight, no tenancy). */
  organizations: "organizations",
  /** Tenant memberships, independent of globally unique login identity. */
  organizationMemberships: "organization_memberships",
  /** Single-use email-verification tokens, stored as SHA-256 hashes. */
  emailVerificationTokens: "email_verification_tokens",
} as const;

/** The name of every collection the app knows about, in declaration order. */
export const ALL_COLLECTION_NAMES: readonly string[] = Object.values(COLLECTIONS);
