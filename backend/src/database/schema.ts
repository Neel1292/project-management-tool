/**
 * Schema version and the migrations that bring older data forward.
 *
 * ## Why this lives in `database/`
 *
 * This was `store/store.ts`'s `SCHEMA_VERSION` + `migrate()`. Phase 6 removed
 * the file store, but two callers still need them:
 *
 *   - the JSON → Mongo importer, which must bring the rollback artifact (a
 *     pre-v4 JSON file) forward **in memory** before writing it — it may never
 *     rewrite the artifact the way the old `loadData()` did;
 *   - boot, which reads the `app_config` meta document's recorded version.
 *
 * ## The rules
 *
 * Migrations are keyed by the version they *produce* and applied in ascending
 * order. That is why shipping schema v2 did not wipe the workspace: v1 data
 * was migrated, not discarded. **Never delete an entry** — an old file still
 * needs the path that brings it forward, and **never reuse a number**.
 *
 * Migrations operate on the untyped `Record<string, unknown>` shape on
 * purpose: the whole point is that the input no longer matches the current
 * types (a v3 file has no `organizations` array).
 */

/** The schema this build reads and writes. Bump only with a migration entry. */
export const SCHEMA_VERSION = 4;

/**
 * Upgrades an older document in place, one version at a time.
 *
 * Keyed by the version it *produces*. Applied to the JSON rollback artifact
 * (importer) and to the in-memory shape during a fresh-seed check.
 */
const MIGRATIONS: Record<number, (db: Record<string, unknown>) => void> = {
  2(db) {
    if (!db.mfa) db.mfa = {};
  },
  3(db) {
    // The Common Secret Vault ships empty; seeded examples are added on the
    // next fresh seed, never injected into a live workspace.
    if (!db.commonVaultItems) db.commonVaultItems = [];
  },
  4(db) {
    // Signup: organizations and single-use email-verification tokens. Both
    // start empty — an older workspace has neither, and making room for them
    // must not invent rows.
    if (!db.organizations) db.organizations = [];
    if (!db.emailVerificationTokens) db.emailVerificationTokens = [];
  },
};

/**
 * Applies every migration between `from` and `to`. Returns the new version.
 *
 * Exported for the JSON → Mongo importer, which must bring an older file
 * forward *in memory* — the importer reads the rollback artifact read-only.
 */
export function migrate(
  db: Record<string, unknown>,
  from: number,
  to: number,
): number {
  let version = from;
  while (version < to) {
    const next = version + 1;
    const step = MIGRATIONS[next];
    if (!step) {
      throw new Error(`No migration defined for schema version ${next}.`);
    }
    step(db);
    version = next;
  }
  return version;
}
