# T2 — project-dependent ownership migration component

This change introduces a **library-only** migration for four project-bound collections: `tasks`, `task_comments`, `vault_items` (metadata only), and `project_role_assignments`. It is intentionally not wired to an HTTP route, package command, application startup, background worker or automatic database migration.

## Preconditions

1. Every project already has an independently verified `organizationId`, assigned by an approved project migration. The supplied `worksphere-tenant-mapping-v1` manifest must cover every project exactly once and match the existing ownership in MongoDB.
2. The operator has verified a restorable database backup, entered the exact database name and approved the canonical SHA-256 manifest digest. The code validates those assertions but **cannot independently verify a backup**.
3. A maintenance window must prevent concurrent writes while migrating. A MongoDB replica set is required for transactions.
4. This component deliberately handles at most 1,000 dependent rows in one transaction. Larger installations **fail closed** and require a separately designed, restartable batch migration with recovery and reconciliation.

## Behavior

All child documents must have a valid `projectId` referencing one of the approved projects. Existing child ownership may be missing or already match the parent. Missing project references or conflicting `organizationId` values abort the transaction. For each previously unowned row, the migration conditionally assigns the verified parent organization's ID and reconciles the result in the same transaction. A rerun with unchanged approvals is idempotent.

Errors cause the entire transaction to abort, including any earlier collection writes. This is a transaction-level rollback **before commit**, not a post-commit undo mechanism. If a committed operation needs reversal, restore a verified database backup under a controlled maintenance procedure and reconcile data afterward.

## Explicit exclusions

Do **not** infer an owner for `vault_payloads`: encrypted data can bind to project-specific keys/AAD and requires an encryption-aware migration and key-rotation plan. This change also does not migrate documents, activity, notifications, common vault, announcements, integrations, sessions, audit history, or memberships. Some of those use missing or indirect project relationships requiring a separate inventory and migration strategy.

This library **does not** make API routes tenant-safe, and **does not** enable public production registration. Keep the existing production signup restriction until T3/T4 authorization and cross-tenant integration tests pass.

## Validation

The isolated MongoDB integration tests cover two separate tenant owners, four collection types, idempotent reruns, unknown project IDs, conflicting child ownership, stale parent mappings, approval rejection and oversized transaction rollback. No real database was touched.
