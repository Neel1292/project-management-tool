import fs from "node:fs";
import path from "node:path";

import type {
  ActivityItem,
  Announcement,
  AuditLogEntry,
  CommonVaultItem,
  ConnectedAccount,
  DailySummaryPreview,
  DailySummaryReport,
  DocumentAccess,
  DocumentFileType,
  GitProvider,
  GlobalIntegrationConnection,
  IntegrationCatalogItem,
  JiraRemoteProject,
  MiroBoard,
  NotificationItem,
  OrgSecuritySettings,
  Organization,
  PermissionAction,
  PermissionGrant,
  Project,
  ProjectDocument,
  ProjectGitWorkspace,
  ProjectJiraWorkspace,
  ProjectMiroWorkspace,
  ProjectRoleAssignment,
  RoleId,
  SetupGuide,
  Task,
  User,
  UserSecurityProfile,
  UserSession,
  VaultItem,
} from "@frontend/lib/types";
import { config } from "../config";
import { mongoConnected } from "../config/mongo";
import { hydrateFromMongo, replaceAll } from "../database/persist";
import type { SealedSecret } from "../domain/crypto";
import { openSecret, sealSecret, mfaAad, vaultAad } from "../domain/crypto";
import { getMasterKey } from "../domain/masterKey";
import type { StoredRecoveryCode } from "../domain/recoveryCodes";
import { buildSeed } from "./seed";

/**
 * File-backed datastore.
 *
 * ## What lives where
 *
 * ```
 *   worksphere.json         everything that is fine to read in plain text:
 *                           users, projects, tasks, policies, role templates
 *
 *   vault-payloads.json     ONLY encrypted vault secrets. Never a plaintext
 *                           secret, never a TOTP secret.
 *
 *   master.key              development-only key file (see domain/masterKey.ts)
 * ```
 *
 * Splitting the two files means a casual backup of the main document does not
 * drag the secrets along with it.
 *
 * ## Two rules that keep this file honest
 *
 * 1. **Every read goes through `getDb()` and every write through `mutate()`.**
 *    Swapping this module for Postgres is then a repository change, not a route
 *    change.
 * 2. **Nothing outside `store/` knows the file format.** Add a column here, not
 *    a new mechanism elsewhere.
 */

/**
 * Bumped for the Common Secret Vault (schema v3), which added
 * `commonVaultItems`; then for signup (schema v4), which added `organizations`
 * and `emailVerificationTokens`. Never reuse a number, and never delete a
 * migration — an older data file still needs the path that brings it forward.
 */
export const SCHEMA_VERSION = 4;

export type PermissionMatrix = Record<
  RoleId,
  Record<PermissionAction, PermissionGrant>
>;

/** TOTP enrolment for one member. */
export interface MfaEnrollment {
  userId: string;
  /**
   * The shared TOTP secret, **encrypted** — it is a credential. Storing it in the
   * clear would let anyone who reads the datastore mint valid codes.
   */
  secret: SealedSecret;
  /**
   * false while enrolment is in progress: the member has a secret but has not yet
   * proven their app works. Nothing is enforced until they confirm.
   */
  active: boolean;
  enrolledAt?: string;
  lastUsedAt?: string;
  /** scrypt hashes only; the plaintext codes were shown once and discarded. */
  recoveryCodes: StoredRecoveryCode[];
}

export interface Credential {
  /** `scrypt$<saltHex>$<hashHex>` — never a plaintext password. */
  passwordHash: string;
  updatedAt: string;
}

export interface AuthSession {
  id: string;
  userId: string;
  /** SHA-256 of the bearer token; the token itself is never stored. */
  tokenHash: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  userAgent?: string;
  ipMasked?: string;
  devIssued?: boolean;
}

/**
 * A single-use email-activation token (signup plan §5.3). Added in schema v4.
 *
 * Only `sha256(token)` is stored — never the raw token — so a leaked datastore
 * yields no usable activation link, exactly like `AuthSession.tokenHash`.
 * No `id`: the unique `tokenHash` is the natural key (records without an `id`
 * get a deterministic content-hash `_id` from `persist.ts`).
 */
export interface EmailVerificationToken {
  /** SHA-256 of the token; unique — also the replay-rejection key. */
  tokenHash: string;
  userId: string;
  /** ISO string on this side; a BSON Date in Mongo for the TTL index. */
  expiresAt: string;
  /** Set the moment the token is spent; single-use. */
  usedAt?: string;
  createdAt: string;
}

export interface Database {
  schemaVersion: number;
  seededAt: string;
  users: User[];
  /**
   * Organizations created by an Organization signup. Added in schema v4.
   * Empty for an Individual-only workspace — no membership sub-collection yet;
   * the link from a user to their org is `User.organizationId`.
   */
  organizations: Organization[];
  credentials: Record<string, Credential>;
  authSessions: AuthSession[];
  /**
   * Pending/spent email-activation tokens. Added in schema v4.
   * Rows are cleaned up by the TTL index on `expiresAt` in Mongo.
   */
  emailVerificationTokens: EmailVerificationToken[];
  /** Keyed by userId. Added in schema v2 (Phase 22). */
  mfa: Record<string, MfaEnrollment>;
  projects: Project[];
  tasks: Task[];
  activity: ActivityItem[];
  announcements: Announcement[];
  notifications: NotificationItem[];
  documents: ProjectDocument[];
  setupGuides: Record<string, SetupGuide>;
  vaultItems: VaultItem[];
  /**
   * Organization-wide secrets (the Common Secret Vault). Added in schema v3.
   *
   * Deliberately a separate array rather than `vaultItems` with a nullable
   * `projectId`: keeping project rows unchanged means the project vault's
   * "every item belongs to a project" invariant still holds, and the two
   * surfaces cannot leak into each other by accident.
   */
  commonVaultItems: CommonVaultItem[];
  dailySummaryPreview: DailySummaryPreview;
  dailySummaries: Record<string, DailySummaryReport>;
  integrationCatalog: IntegrationCatalogItem[];
  globalConnections: GlobalIntegrationConnection[];
  projectGit: Record<string, Partial<Record<GitProvider, ProjectGitWorkspace>>>;
  jiraRemoteProjects: JiraRemoteProject[];
  projectJira: Record<string, ProjectJiraWorkspace>;
  miroAvailableBoards: MiroBoard[];
  projectMiro: Record<string, ProjectMiroWorkspace>;
  permissionMatrix: PermissionMatrix;
  projectRoleAssignments: ProjectRoleAssignment[];
  auditLogs: AuditLogEntry[];
  orgSecuritySettings: OrgSecuritySettings;
  userSessions: UserSession[];
  connectedAccounts: ConnectedAccount[];
  userSecurityProfiles: Record<string, UserSecurityProfile>;
  /** Enum catalogs the API validates against, kept on the record for filtering. */
  enums: {
    documentAccess: DocumentAccess[];
    documentTypes: DocumentFileType[];
  };
}

/* ----------------------------------------------------------- migrations -- */

/**
 * Upgrades an older data file in place.
 *
 * Keyed by the version it *produces*, applied in ascending order. This is why
 * shipping schema v2 did not wipe the workspace: v1 data was migrated, not
 * discarded. Never delete an entry — old files still need it.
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
 * forward *in memory* — the importer reads the rollback artifact read-only and
 * may never rewrite it the way `loadData()` does.
 */
export function migrate(db: Record<string, unknown>, from: number, to: number): number {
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

/* ------------------------------------------------------------ payloads -- */

/**
 * Payload key. The project id is part of the key because it is also part of the
 * authenticated context (`vaultAad`) — a secret cannot be moved between projects.
 */
function payloadKey(projectId: string, vaultId: string): string {
  return `${projectId}::${vaultId}`;
}

/**
 * Scope used for the Common Secret Vault, whose items belong to no project.
 *
 * Passing this where a project id is expected reuses the entire payload
 * pipeline unchanged — same key format, same AES-256-GCM envelope, same AAD
 * (`vault:common:<id>`). Because the AAD namespaced to `common` differs from
 * every project's AAD, a common secret cannot be copied into a project vault
 * and decrypted there, or the other way round.
 *
 * Lives here rather than in the service because the key *format* is this
 * module's business; the service only chooses a scope.
 */
export const COMMON_VAULT_SCOPE = "common";

/**
 * A stored payload is either an encrypted envelope, or — for a file written
 * before Phase 22 — a bare plaintext string. The union is what makes the upgrade
 * non-destructive; the legacy branch is removed once every file has been rewritten.
 */
type StoredPayload = SealedSecret | string;

let database: Database | null = null;
let payloads: Map<string, StoredPayload> | null = null;
let dataTimer: NodeJS.Timeout | null = null;
let payloadTimer: NodeJS.Timeout | null = null;

/**
 * Serializes Mongo writes.
 *
 * In file mode `persist()` coalesces writes with a timer and writes JSON
 * synchronously. Mongo writes are asynchronous, so they are chained on a promise
 * to guarantee ordering: a `resetStore()` reseed always lands before a later
 * flush, and a shutdown flush never overtakes an in-flight write. Failures are
 * logged, never swallowed into an unhandled rejection.
 */
let mongoWriteChain: Promise<void> = Promise.resolve();

/** Queue one full-replace of the current in-memory state onto the write chain. */
function enqueueMongoWrite(): void {
  mongoWriteChain = mongoWriteChain
    .then(() => {
      const current = database;
      if (current && mongoConnected()) {
        return replaceAll(current, payloads ?? new Map());
      }
    })
    .catch((error) => {
      console.error("[store] mongo write failed:", (error as Error).message);
    });
}

const dataFile = () => path.join(config.dataDir, "worksphere.json");
const payloadFile = () => path.join(config.dataDir, "vault-payloads.json");

function writeAtomic(file: string, contents: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, contents, "utf8");
  fs.renameSync(tmp, file);
}

function loadData(): Database {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const file = dataFile();

  if (fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Database & {
        schemaVersion: number;
      };

      if (parsed.schemaVersion === SCHEMA_VERSION) return parsed;

      if (typeof parsed.schemaVersion === "number" && parsed.schemaVersion < SCHEMA_VERSION) {
        console.info(
          `[store] migrating data file v${parsed.schemaVersion} → v${SCHEMA_VERSION}`,
        );
        // Migrations operate on the untyped shape: that is the point of a
        // migration — the file no longer matches the current types.
        const version = migrate(
          parsed as unknown as Record<string, unknown>,
          parsed.schemaVersion,
          SCHEMA_VERSION,
        );
        (parsed as Database).schemaVersion = version;
        writeAtomic(dataFile(), JSON.stringify(parsed, null, 2));
        return parsed as Database;
      }

      console.warn("[store] data file is newer than this build — reseeding from fixtures");
    } catch {
      console.warn("[store] data file unreadable — reseeding from fixtures");
    }
  }

  const { database: seeded } = buildSeed();
  writeAtomic(dataFile(), JSON.stringify(seeded, null, 2));
  return seeded;
}

function loadPayloads(seed?: Record<string, string>): Map<string, StoredPayload> {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const file = payloadFile();

  if (seed === undefined && fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Record<
        string,
        StoredPayload
      >;
      return new Map(Object.entries(parsed));
    } catch {
      console.warn("[store] vault payload file unreadable — reseeding");
    }
  }

  // No file yet (or unreadable): start from the fixture secrets. Every one is
  // encrypted as it is written, so a fresh install is never briefly plaintext.
  const seedResult = buildSeed();
  const fixtures = seed ?? seedResult.vaultPayloads;
  const seedDatabase = seedResult.database;
  const map = new Map<string, StoredPayload>();

  for (const [vaultId, value] of Object.entries(fixtures)) {
    const projectId = seedDatabase.vaultItems.find((item) => item.id === vaultId)
      ?.projectId;
    if (!projectId) continue;
    map.set(payloadKey(projectId, vaultId), sealFor(projectId, vaultId, value));
  }

  // Common Vault fixtures belong to no project, so they are sealed under the
  // `common` scope instead of being looked up in `vaultItems`.
  //
  // Sealed unconditionally alongside the project fixtures: the `seed` argument
  // only overrides the *project* payload values, and a reset must refresh the
  // common secrets too — otherwise their metadata would be re-seeded while
  // their ciphertext was dropped, leaving rows that can never be revealed.
  for (const [vaultId, value] of Object.entries(seedResult.commonVaultPayloads)) {
    map.set(
      payloadKey(COMMON_VAULT_SCOPE, vaultId),
      sealFor(COMMON_VAULT_SCOPE, vaultId, value),
    );
  }

  // File mode: the payload file *is* the store, so seed it now. Mongo mode:
  // the payloads live in the `vault_payloads` collection — writing the file
  // here would leave a stale seed-only copy on disk that no longer reflects
  // the store, and (if real JSON files exist next to an empty Mongo DB) would
  // overwrite the rollback artifact with seed ciphertext.
  if (!mongoConnected()) {
    writeAtomic(payloadFile(), JSON.stringify(Object.fromEntries(map), null, 2));
  }
  return map;
}

export function getDb(): Database {
  if (!database) {
    // In Mongo mode the document must be hydrated before the first read. Falling
    // through to `loadData()` here would silently read the JSON file instead of
    // MongoDB — a data-source bug that would be very hard to spot — so we fail
    // loudly instead. `hydrate()` runs at boot, before this can happen.
    if (mongoConnected()) {
      throw new Error(
        "MongoDB is connected but the store is not hydrated. Call hydrate() before the first getDb().",
      );
    }
    database = loadData();
    console.info(
      `[store] ready — ${database.users.length} users, ${database.projects.length} projects, ${database.tasks.length} tasks (${config.dataDir})`,
    );
  }
  return database;
}

/**
 * Load the datastore into memory from the active backend.
 *
 * - **File mode** (`MONGODB_URI` unset): no-op — `getDb()` lazily loads the
 *   JSON file on first access, exactly as before.
 * - **Mongo mode**: reads every collection and assembles the `Database`. If the
 *   database is empty it seeds from the fixtures (mirroring what a fresh JSON
 *   file does) and writes the seed back.
 *
 * Must complete before the first `getDb()` — the boot path awaits it.
 */
export async function hydrate(): Promise<void> {
  if (!mongoConnected() || database) return;

  const { database: assembled, payloads: assembledPayloads } = await hydrateFromMongo();

  if (assembled.schemaVersion === 0 && assembled.users.length === 0) {
    // Fresh database: seed from the fixtures, exactly as a fresh JSON file
    // would, then persist the seed so the next boot hydrates it.
    const seed = buildSeed();
    database = seed.database;
    payloads = loadPayloads(seed.vaultPayloads);
    enqueueMongoWrite();
    console.info(
      `[store] mongo empty — seeded ${database.users.length} users, ${database.projects.length} projects, ${database.tasks.length} tasks`,
    );
    return;
  }

  database = assembled;
  // A database assembled from Mongo carries the schema version its
  // `app_config` meta document recorded. Bring an older marker forward with
  // the same migrations the file path uses: the *shape* is already current
  // (`assemble` reads the current collections, so a pre-v4 database simply
  // has empty new ones), and the rewritten meta makes the upgrade happen once.
  if (database.schemaVersion > 0 && database.schemaVersion < SCHEMA_VERSION) {
    const version = migrate(
      database as unknown as Record<string, unknown>,
      database.schemaVersion,
      SCHEMA_VERSION,
    );
    database.schemaVersion = version;
    enqueueMongoWrite();
  }
  payloads = assembledPayloads;
  if (upgradeLegacyPayloads(payloads)) persistPayloads();
  console.info(
    `[store] hydrated from mongo — ${database.users.length} users, ${database.projects.length} projects, ${database.tasks.length} tasks`,
  );
}

function payloadMap(): Map<string, StoredPayload> {
  if (!payloads) {
    payloads = loadPayloads();
    if (upgradeLegacyPayloads(payloads)) persistPayloads();
  }
  return payloads;
}

/**
 * Phase 22 upgrade for payload files written before encryption existed.
 *
 * Those files had two things this code does not want:
 *
 *   1. keys of the form `vault-4`      → now `proj-1::vault-4`, because the
 *      project id is part of the authenticated context that protects the bytes
 *   2. values that were bare plaintext  → now a sealed envelope
 *
 * Both are fixed in a single pass, eagerly. Doing it at load rather than on
 * first read matters: a file that only encrypts a secret once somebody happens
 * to display it is a file that still leaks in a backup taken beforehand.
 */
function upgradeLegacyPayloads(map: Map<string, StoredPayload>): boolean {
  const legacyKeys = [...map.keys()].filter((key) => !key.includes("::"));
  const legacyValues = [...map.values()].filter(
    (value): value is string => typeof value === "string",
  );
  if (legacyKeys.length === 0 && legacyValues.length === 0) return false;

  const db = getDb();
  let rekeyed = 0;
  let sealed = 0;

  for (const key of legacyKeys) {
    const value = map.get(key);
    map.delete(key);
    const projectId = db.vaultItems.find((item) => item.id === key)?.projectId;
    if (!projectId) {
      // No owning record: an orphan from a deleted project. Drop the secret
      // rather than keep ciphertext nothing can reach.
      continue;
    }
    map.set(payloadKey(projectId, key), typeof value === "string"
      ? sealFor(projectId, key, value)
      : (value as SealedSecret));
    rekeyed += 1;
  }

  for (const [key, value] of [...map.entries()]) {
    if (typeof value !== "string") continue;
    const [projectId, vaultId] = key.split("::");
    map.set(key, sealFor(projectId, vaultId, value));
    sealed += 1;
  }

  console.info(
    `[store] encrypted ${sealed} legacy vault payload(s), re-keyed ${rekeyed}`,
  );
  return true;
}

/** Marks the record dirty; writes are coalesced so bulk work stays cheap. */
export function persist() {
  if (dataTimer) return;
  dataTimer = setTimeout(() => {
    dataTimer = null;
    if (!database) return;
    if (mongoConnected()) {
      enqueueMongoWrite();
    } else {
      writeAtomic(dataFile(), JSON.stringify(database, null, 2));
    }
  }, 40);
  dataTimer.unref?.();
}

function persistPayloads() {
  if (payloadTimer) return;
  payloadTimer = setTimeout(() => {
    payloadTimer = null;
    if (!payloads) return;
    if (mongoConnected()) {
      // The payload map rides along with the same full-replace as the document,
      // so one queued write keeps both in step.
      enqueueMongoWrite();
    } else {
      writeAtomic(
        payloadFile(),
        JSON.stringify(Object.fromEntries(payloads), null, 2),
      );
    }
  }, 40);
  payloadTimer.unref?.();
}

/**
 * Applies a mutation and schedules a write. All writes funnel through here so
 * nothing can silently skip persistence.
 */
export function mutate<T>(fn: (db: Database) => T): T {
  const result = fn(getDb());
  persist();
  return result;
}

/* --------------------------------------------------- encrypted payloads -- */

/**
 * Encrypts a secret for storage.
 *
 * `aad` (additional authenticated data) is the record's identity. GCM folds it
 * into the tag, so a ciphertext cannot be moved to a different record or project
 * and still decrypt.
 */
export function sealFor(projectId: string, vaultId: string, value: string): SealedSecret {
  const { keyId, key } = getMasterKey();
  return sealSecret(value, key, keyId, vaultAad(projectId, vaultId));
}

/**
 * Reads a stored secret, decrypting it.
 *
 * Payloads are sealed at load time by `upgradeLegacyPayloads`, so anything still
 * stored as a bare string here would be a bug rather than an expected legacy case
 * — we still handle it rather than throwing, so a hand-edited file degrades to
 * "reads fine" instead of "unreadable".
 */
export function getVaultPayload(projectId: string, vaultId: string): string | undefined {
  const map = payloadMap();
  const key = payloadKey(projectId, vaultId);
  const entry = map.get(key);
  if (entry === undefined) return undefined;

  if (typeof entry === "string") {
    const sealed = sealFor(projectId, vaultId, entry);
    map.set(key, sealed);
    persistPayloads();
    return entry;
  }

  return openSecret(entry, getMasterKey().key, vaultAad(projectId, vaultId));
}

/** Drops every payload belonging to a project that is being deleted. */
export function deleteVaultPayloadsForProject(projectId: string): void {
  const map = payloadMap();
  const prefix = `${projectId}::`;
  for (const key of [...map.keys()]) {
    if (key.startsWith(prefix)) map.delete(key);
  }
  persistPayloads();
}

export function setVaultPayload(projectId: string, vaultId: string, value: string) {
  payloadMap().set(payloadKey(projectId, vaultId), sealFor(projectId, vaultId, value));
  persistPayloads();
}

/**
 * A member's TOTP secret is a credential, so it is encrypted exactly like a vault
 * secret — same key hierarchy, different AAD namespace.
 */
export function sealMfaSecret(userId: string, secret: string): SealedSecret {
  const { keyId, key } = getMasterKey();
  return sealSecret(secret, key, keyId, mfaAad(userId));
}

export function openMfaSecret(envelope: SealedSecret, userId: string): string {
  return openSecret(envelope, getMasterKey().key, mfaAad(userId));
}

export function deleteVaultPayload(projectId: string, vaultId: string) {
  payloadMap().delete(payloadKey(projectId, vaultId));
  persistPayloads();
}

/** Drops all state and re-seeds from the Phase 1–20 fixtures. */
export function resetStore(): Database {
  if (dataTimer) clearTimeout(dataTimer);
  if (payloadTimer) clearTimeout(payloadTimer);
  dataTimer = null;
  payloadTimer = null;

  const seed = buildSeed();
  database = seed.database;

  if (mongoConnected()) {
    // Reseed memory synchronously — tests read it immediately — then queue a
    // full-replace so the datastore matches. `enqueueMongoWrite` chains behind
    // any in-flight write, so ordering is preserved.
    payloads = loadPayloads(seed.vaultPayloads);
    enqueueMongoWrite();
    console.info("[store] data reset from fixtures (mongo)");
    return database;
  }

  for (const file of [dataFile(), payloadFile()]) {
    if (fs.existsSync(file)) fs.rmSync(file);
  }
  payloads = loadPayloads(seed.vaultPayloads);
  writeAtomic(dataFile(), JSON.stringify(database, null, 2));
  writeAtomic(payloadFile(), JSON.stringify(Object.fromEntries(payloads), null, 2));
  console.info("[store] data reset from fixtures");
  return database;
}

/**
 * Forces pending writes to disk (used on shutdown).
 *
 * Synchronous. In Mongo mode it queues the final write but cannot await it —
 * callers that need the write to land (process shutdown) use `flushAsync()`.
 */
export function flush(): void {
  if (dataTimer) clearTimeout(dataTimer);
  if (payloadTimer) clearTimeout(payloadTimer);
  dataTimer = null;
  payloadTimer = null;

  if (mongoConnected()) {
    if (database) enqueueMongoWrite();
    return;
  }
  if (database) writeAtomic(dataFile(), JSON.stringify(database, null, 2));
  if (payloads) {
    writeAtomic(payloadFile(), JSON.stringify(Object.fromEntries(payloads), null, 2));
  }
}

/**
 * Await every queued Mongo write. Used on shutdown so the last state is durable
 * before the process exits. In file mode it is just `flush()`.
 */
export async function flushAsync(): Promise<void> {
  if (mongoConnected()) {
    flush();
    await mongoWriteChain;
    return;
  }
  flush();
}