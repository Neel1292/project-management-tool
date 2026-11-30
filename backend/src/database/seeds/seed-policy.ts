/**
 * Demo fixtures are appropriate for local development and isolated tests only.
 *
 * A production database must be initialized deliberately through a separately
 * audited onboarding/migration process. In particular, never turn an empty
 * production database into a collection of known demo identities.
 */
export function assertAutoSeedAllowed(nodeEnv: string): void {
  if (nodeEnv === "production") {
    throw new Error(
      "Refusing to auto-seed demo fixtures in production. " +
      "Initialize a real account through approved onboarding and verify the " +
      "database connection before starting WorkSphere.",
    );
  }
}

/**
 * The destructive reset command is strictly non-production. The CLI also
 * demands the exact database name as a confirmation before calling reset.
 */
export function assertManualResetAllowed(nodeEnv: string): void {
  if (nodeEnv === "production") {
    throw new Error("Refusing to reset a production database.");
  }
}
