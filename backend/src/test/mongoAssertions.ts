import type { Database } from "../database/types";
type StringIdDoc = { _id: string; [field: string]: any };
import { hydrateFromMongo } from "../database/persist";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";

/**
 * Read-only, on-demand MongoDB fixture snapshot for assertions in tests.
 *
 * Unlike the removed JSON getDb(), this never keeps shared module state and
 * always reads current persisted data. Do not use from production services.
 */
export async function testSnapshot(): Promise<Database> {
  return (await hydrateFromMongo()).database;
}

/** Test-only direct updates to deliberately create malformed security states. */
export async function setTestOrgSecurity(patch: Record<string, unknown>): Promise<void> {
  await requireMongoDb().collection<StringIdDoc>(COLLECTIONS.appConfig).updateOne(
    { _id: "orgSecuritySettings" },
    { $set: patch },
  );
}

export async function disableTestUserByEmail(email: string): Promise<void> {
  const result = await requireMongoDb().collection<StringIdDoc>(COLLECTIONS.users).updateOne(
    { email }, { $set: { status: "disabled" } },
  );
  if (result.matchedCount !== 1) throw new Error("Test user not found");
}

export async function expireTestVerificationToken(tokenHash: string): Promise<void> {
  const result = await requireMongoDb().collection<StringIdDoc>(COLLECTIONS.emailVerificationTokens).updateOne(
    { tokenHash }, { $set: { expiresAt: new Date(Date.now() - 1000) } },
  );
  if (result.matchedCount !== 1) throw new Error("Test token not found");
}

export async function insertTestVerificationToken(row: Record<string, unknown>): Promise<void> {
  await requireMongoDb().collection<StringIdDoc>(COLLECTIONS.emailVerificationTokens).insertOne({
    _id: String(row.tokenHash),
    ...row,
    expiresAt: new Date(String(row.expiresAt)),
  });
}
