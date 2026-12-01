import fs from "node:fs";

import { connectMongo, closeMongo } from "../../config/mongo";
import { parseOwnershipManifest, reviewOwnershipMapping } from "./tenant-mapping-review";

/**
 * Read-only validation of an explicitly prepared operator mapping.
 * This intentionally never creates indexes, seeds, or updates any record.
 * The manifest is never logged; output contains aggregate counts only.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--dry-run" || !args[1]?.startsWith("--manifest=")) {
    throw new Error("Usage: npm run tenant:mapping-review -- --dry-run --manifest=/path/to/manifest.json");
  }
  const filePath = args[1].slice("--manifest=".length);
  if (!filePath) throw new Error("Manifest path is required.");

  // Require a real existing regular file; do not allow reads from a directory.
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw new Error("Manifest must be a regular JSON file.");
  const manifest = parseOwnershipManifest(JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown);

  try {
    if (!(await connectMongo())) throw new Error("MONGODB_URI is required.");
    const report = await reviewOwnershipMapping(manifest);
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } finally {
    await closeMongo();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(
    "Tenant mapping review failed: " +
    (error instanceof Error ? error.message : "Unknown error") + "\n",
  );
  process.exitCode = 1;
});
