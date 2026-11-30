import { config } from "../config";
import { closeMongo, connectMongo, mongoDbName } from "../config/mongo";
import { ensureIndexes } from "../database/bootstrap";
import { COLLECTIONS } from "../database/collections";
import { countWhere } from "../database/repositories/repo";
import { resetDatabase } from "../database/seeds/mongo-seed";
import { assertManualResetAllowed } from "../database/seeds/seed-policy";

/**
 * Destructive development-only fixture reset. Never run against user data.
 *
 * Usage:
 * npm run data:reset -- --confirm-db worksphere_local --allow-fixture-reset
 *
 * The flags are deliberately verbose. A typo, missing database name,
 * or NODE_ENV=production fails before any collections are modified.
 */
async function main(): Promise<void> {
  assertManualResetAllowed(config.nodeEnv);

  if (!config.mongo.uri) {
    throw new Error("MONGODB_URI is required; the JSON datastore was removed.");
  }

  const args = process.argv.slice(2);
  if (
    args.length !== 3 ||
    args[0] !== "--confirm-db" ||
    args[2] !== "--allow-fixture-reset" ||
    !args[1]
  ) {
    throw new Error(
      "Destructive reset refused. Run with --confirm-db <database-name> " +
      "--allow-fixture-reset, on an isolated development database only.",
    );
  }

  // A separate, non-default name reduces accidental production-data wipes
  // from a copy/pasted command or misconfigured environment.
  await connectMongo();
  try {
    const actualName = mongoDbName();
    if (!actualName || args[1] !== actualName) {
      throw new Error(
        `Reset refused: --confirm-db must exactly match connected database name (${actualName ?? "unknown"}).`,
      );
    }
    if (
      !(/^(worksphere_test_[a-zA-Z0-9_-]+)$/.test(actualName) || ["worksphere_dev", "worksphere_local", "worksphere_staging_test"].includes(actualName))
    ) {
      throw new Error(
        "Reset refused: database name must be explicitly designated for test or development.",
      );
    }

    await ensureIndexes();
    await resetDatabase();
    const [users, projects, tasks] = await Promise.all([
      countWhere(COLLECTIONS.users),
      countWhere(COLLECTIONS.projects),
      countWhere(COLLECTIONS.tasks),
    ]);
    console.info(
      `[reset] fixtures restored to ${actualName}: ${users} users, ${projects} projects, ${tasks} tasks.`,
    );
    console.info("[reset] all previous sessions and workspace content were deleted.");
  } finally {
    await closeMongo();
  }
}

main().catch((error: unknown) => {
  console.error("[reset]", error instanceof Error ? error.message : "Unknown failure");
  process.exitCode = 1;
});
