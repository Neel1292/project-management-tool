import { createApp } from "./app";
import { config } from "./config";
import { connectMongo, closeMongo, mongoDbName } from "./config/mongo";
import { COLLECTIONS } from "./database/collections";
import { ensureIndexes } from "./database/bootstrap";
import { countWhere } from "./database/repositories/repo";
import { seedIfEmpty } from "./database/seeds/mongo-seed";
import { bootstrapEmptyProductionDatabase } from "./database/seeds/production-bootstrap";
import { configureMailerForEnvironment } from "./email/mailer";
import { validateProductionOrigins } from "./config/origin-policy";
import { validateProductionFixtureCredentials } from "./config/production-secrets-policy";
import { validateProductionVaultKey } from "./config/vault-key-policy";

/**
 * Server entrypoint.
 *
 * ## Boot order (Phase 6)
 *
 * MongoDB is the only datastore as of Phase 6 (the JSON file store was
 * removed), so every boot runs the same four steps before the port opens:
 *
 *  1. **Connect.** A missing `MONGODB_URI` or an unreachable server aborts
 *     the boot with a diagnosis — never a silent fallback to empty data,
 *     which would present an empty database as a valid one.
 *  2. **Indexes.** Unique indexes especially must exist before any write: a
 *     unique index created lazily, after rows are inserted, cannot backfill
 *     the uniqueness guarantee.
 *  3. **Seed if empty.** A fresh database gets the Phase 1–20 fixtures, the
 *     same thing a fresh JSON file used to do — so the first request never
 *     pays the seed cost.
 *  4. **Listen.** Only now does the port open.
 *
 * There is no in-memory snapshot any more: services query the database per
 * request, so nothing has to be "hydrated" before the first read.
 */

if (!config.mongo.uri) {
  console.error(
    "[api] MONGODB_URI is not set — WorkSphere requires MongoDB as of Phase 6 " +
      "of the migration. Add it to backend/.env (e.g. mongodb://127.0.0.1:27017/worksphere) " +
      "or export it before starting. See docs/MEMORY.md.",
  );
  process.exit(1);
}

// Fail closed on insecure production configuration before startup.
validateProductionFixtureCredentials(config.nodeEnv, config.seedPassword);
validateProductionVaultKey(config.nodeEnv, config.vaultMasterKey);

// Validate browser origins before making the API available.
validateProductionOrigins(config.nodeEnv, config.appUrl, config.corsOrigins);

// Validate email delivery before connecting or exposing the API.
configureMailerForEnvironment(config.nodeEnv, {
  apiKey: config.resendApiKey,
  from: config.resendFromEmail,
});

await connectMongo();
const bootstrap = await ensureIndexes();
const seeded = config.isProduction
  ? await bootstrapEmptyProductionDatabase()
  : await seedIfEmpty();

const [users, projects, tasks] = await Promise.all([
  countWhere(COLLECTIONS.users),
  countWhere(COLLECTIONS.projects),
  countWhere(COLLECTIONS.tasks),
]);

console.info(
  `[api] MongoDB connected — db "${mongoDbName()}" · ${bootstrap?.indexesDeclared ?? 0} indexes declared` +
    (seeded ? (config.isProduction ? " · initialized configuration (no demo users)" : " · seeded fixtures (empty database)") : ""),
);

const app = createApp();

const server = app.listen(config.port, () => {
  console.info(
    `[api] WorkSphere API listening on http://localhost:${config.port} (${config.nodeEnv})`,
  );
  console.info(
    `[api] backend: mongodb "${mongoDbName()}" · ${users} users · ${projects} projects · ${tasks} tasks`,
  );
  if (config.allowDevLogin) {
    console.info(
      `[api] dev sign-in enabled — POST /api/auth/dev-session as ${config.devLoginUserId}`,
    );
  }
});

async function shutdown(signal: string) {
  console.info(`[api] ${signal} received — closing`);
  // No coalesced writes to flush any more: every repository write is awaited
  // by the request that made it, so closing the connection is all that is
  // left to make the last state durable.
  await closeMongo();
  server.close(() => process.exit(0));
  // Don't hang forever if a connection refuses to drain.
  setTimeout(() => process.exit(1), 5_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
