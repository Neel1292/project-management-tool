import { config } from "../config";
import { flush, resetStore } from "../store/store";

/**
 * `npm run data:reset` — drops the JSON datastore and re-seeds it from the
 * Phase 1–20 fixtures.
 *
 * Useful after pulling fixture changes or when experimenting with role and
 * policy edits. Destructive by design: all sessions, tasks and vault items
 * created since the last seed are discarded.
 */

const db = resetStore();
flush();

console.info(`[reset] data directory: ${config.dataDir}`);
console.info(
  `[reset] seeded ${db.users.length} users · ${db.projects.length} projects · ${db.tasks.length} tasks`,
);
console.info("[reset] auth sessions cleared — everyone must sign in again");