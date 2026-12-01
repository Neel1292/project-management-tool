import { closeMongo, connectMongo } from "../../config/mongo";
import { auditTenantOwnership } from "./tenant-preflight";
import { migrationPreflightSummary } from "./tenant-preflight-types";

/**
 * Explicit opt-in, read-only preflight. No indexes, seed routines, writes, or
 * data repair are invoked. Review the anonymized report before any migration.
 */
async function main(): Promise<void> {
  if (process.argv.slice(2).join(" ") !== "--dry-run") {
    throw new Error("Read-only usage: npm run tenant:preflight -- --dry-run");
  }

  try {
    if (!(await connectMongo())) throw new Error("MONGODB_URI is required.");
    const report = await auditTenantOwnership();
    process.stdout.write(migrationPreflightSummary(report) + "\n");
  } finally {
    await closeMongo();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(
    "Tenant preflight failed: " + (error instanceof Error ? error.message : "Unknown error") + "\n",
  );
  process.exitCode = 1;
});
