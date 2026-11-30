import { createHash } from "node:crypto";

import type { ClientSession, Document } from "mongodb";

import type { SealedSecret } from "../domain/crypto";
import { COLLECTIONS } from "./collections";
import { requireMongoDb } from "../config/mongo";

/**
 * Translation between the in-memory `Database` document and MongoDB collections.
 *
 * ## Why this module exists
 *
 * The rest of the app reads the datastore through the **synchronous** `getDb()`
 * and writes through `mutate()` — 174 call sites across 19 files, none of which
 * know anything about MongoDB. The driver is asynchronous. Rather than rewrite
 * every service at once (migration Phase 6), we keep the whole `Database` in
 * memory exactly as today and change only *where it is persisted*:
 *
 *   - `assemble()`   — collections → the in-memory `Database` (boot / hydrate)
 *   - `disassemble()`— the in-memory `Database` → collections (flush / write)
 *
 * So `getDb()` still returns a plain object synchronously; the async work
 * happens once at startup and once per coalesced write.
 *
 * ## Round-trip fidelity is the whole job
 *
 * `assemble(disassemble(db))` must equal `db`, byte for byte. The 232-test
 * suite does deep-equality on API responses, so any dropped, renamed or
 * type-shifted field fails loudly. Two rules keep it exact:
 *
 *   1. **Store scalars as-is.** Dates are ISO *strings* in the shared types, so
 *      they are stored as BSON strings — never converted to `Date` — except for
 *      the two fields that carry a TTL index (see below). A string in is a
 *      string out.
 *   2. **`_id` mirrors the record's `id`.** Each array element already has a
 *      string `id` (the API puts it in every URL). We store it as `_id` and do
 *      *not* keep a duplicate `id` field, then restore `id = _id` on read.
 *
 * ## Consolidation
 *
 * Following the migration plan §4.1, the JSON store's keyed maps are folded
 * into their parent document where the relationship is 1:1 and bounded:
 * `credentials`, `mfa` and `userSecurityProfiles` embed into `users`;
 * `setupGuides`, `projectGit`, `projectJira`, `projectMiro` embed into
 * `projects`. The four config singletons become named documents in `app_config`.
 * Unbounded data (task comments) is *extracted* into its own collection.
 */

/** A stored vault payload — an encrypted envelope, or a pre-Phase-22 plaintext. */
export type StoredPayloadValue = SealedSecret | string;

/** The `Database` shape, imported type-only to avoid a runtime import cycle. */
type DatabaseDoc = import("../store/store").Database;

/* -------------------------------------------------------------------------- */
/* Date handling                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Fields that carry a TTL index. MongoDB's TTL monitor only expires documents
 * whose indexed field is a BSON **Date**, so these two are stored as real dates
 * (and converted back to the shared type's ISO string on read).
 *
 * Every other date stays a string: converting them would risk a format shift
 * (e.g. losing milliseconds) that breaks deep-equality in tests for no benefit,
 * because only TTL fields need the BSON date type.
 */
const TTL_DATE_FIELDS: Record<string, readonly string[]> = {
  [COLLECTIONS.authSessions]: ["expiresAt"],
  [COLLECTIONS.emailVerificationTokens]: ["expiresAt"],
};

function isTtlField(collection: string, field: string): boolean {
  return (TTL_DATE_FIELDS[collection] ?? []).includes(field);
}

/** Write side: convert a TTL field's ISO string to a BSON Date. */
function toStoredValue(collection: string, field: string, value: unknown): unknown {
  if (!isTtlField(collection, field)) return value;
  if (typeof value !== "string" || value === "") return value;
  const date = new Date(value);
  // An unparseable string would become `Invalid Date`, which BSON rejects —
  // keep the original rather than corrupt the field.
  return Number.isNaN(date.getTime()) ? value : date;
}

/** Read side: convert a TTL field's BSON Date back to the shared ISO string. */
function fromStoredValue(collection: string, field: string, value: unknown): unknown {
  if (!isTtlField(collection, field)) return value;
  if (value instanceof Date) return value.toISOString();
  return value;
}

/* -------------------------------------------------------------------------- */
/* Generic record helpers                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Disassemble one array of records into storable documents.
 *
 * Two rules make the round trip exact:
 *
 *  1. **`id` is kept**, not stripped. A record that has an `id` stores it as a
 *     normal field *and* mirrors it into `_id` (MongoDB's unique key), so the
 *     read path never has to guess whether to re-create `id`.
 *  2. **Records with no `id` get a deterministic `_id`** derived from their
 *     content. Without this MongoDB would auto-generate an `ObjectId`, which the
 *     read path would then surface as an `id` field the record never had — a
 *     silent shape change. (Catalog rows like `integration_catalog` have no `id`.)
 */
function recordsToDocs(
  collection: string,
  records: readonly Record<string, unknown>[],
  transform?: (record: Record<string, unknown>) => Record<string, unknown>,
): Document[] {
  return records.map((record) => {
    const transformed = transform ? transform({ ...record }) : { ...record };
    const doc: Document = { ...transformed };
    doc._id = doc.id !== undefined ? doc.id : syntheticId(collection, doc);
    return applyTtlDates(collection, doc);
  });
}

/**
 * A stable `_id` for a record that has none of its own.
 *
 * Content-derived (SHA-256 of the collection + canonical JSON), so the same row
 * re-imports to the same `_id` — idempotent — without an external counter. Two
 * byte-identical rows would collide, but those are duplicates the `--dry-run`
 * duplicate check already flags.
 */
function syntheticId(collection: string, doc: Document): string {
  const canonical = JSON.stringify(doc);
  const hash = createHash("sha256").update(`${collection}:${canonical}`).digest("hex");
  return `gen-${hash.slice(0, 24)}`;
}

/** Apply TTL date conversion to every declared field present on the doc. */
function applyTtlDates(collection: string, doc: Document): Document {
  const fields = TTL_DATE_FIELDS[collection];
  if (!fields) return doc;
  const out: Document = { ...doc };
  for (const field of fields) {
    if (field in out) out[field] = toStoredValue(collection, field, out[field]);
  }
  return out;
}

/**
 * Read side inverse of `recordsToDocs`.
 *
 * Strips only MongoDB's `_id`. A record that had an `id` still has it (it was
 * stored as a real field), and a record that never had one is left without —
 * we never invent an `id` from `_id`, because for content-hashed catalog rows
 * that `_id` is synthetic and must not leak into the data.
 */
function docsToRecords(
  collection: string,
  docs: readonly Document[],
  transform?: (doc: Document) => Document,
): Record<string, unknown>[] {
  return docs.map((raw) => {
    const { _id, ...rest } = raw;
    const withTtl: Record<string, unknown> = { ...rest };
    for (const field of TTL_DATE_FIELDS[collection] ?? []) {
      if (field in withTtl) withTtl[field] = fromStoredValue(collection, field, withTtl[field]);
    }
    return transform ? transform(withTtl) : withTtl;
  });
}

/* -------------------------------------------------------------------------- */
/* Task comments — extracted (unbounded → referenced)                          */
/* -------------------------------------------------------------------------- */

/** A comment as it lives inside a task, before extraction. */
interface EmbeddedComment {
  id: string;
  authorId: string;
  body: string;
  createdAt: string;
  [key: string]: unknown;
}

/**
 * Disassemble: pull `task.comments[]` out into `task_comments` rows, remembering
 * each comment's position (`i`) so the original order survives the round trip.
 * The task keeps an empty `comments` array (the type requires it).
 */
function extractTaskComments(
  tasks: readonly Record<string, unknown>[],
): { taskDocs: Record<string, unknown>[]; commentDocs: Document[] } {
  const commentDocs: Document[] = [];
  const taskDocs = tasks.map((task) => {
    const { comments, ...taskRest } = task;
    const list = Array.isArray(comments) ? (comments as EmbeddedComment[]) : [];
    list.forEach((comment, i) => {
      commentDocs.push({
        _id: `${task.id}:${comment.id}`,
        taskId: task.id,
        projectId: task.projectId,
        i,
        ...comment,
      });
    });
    return { ...taskRest, comments: [] };
  });
  return { taskDocs, commentDocs };
}

/** Read side inverse: reattach `task_comments` rows to their task, in order. */
function attachTaskComments(
  taskRecords: Record<string, unknown>[],
  commentDocs: readonly Document[],
): Record<string, unknown>[] {
  if (commentDocs.length === 0) return taskRecords;
  const byTask = new Map<string, Document[]>();
  for (const doc of commentDocs) {
    const list = byTask.get(doc.taskId as string) ?? [];
    list.push(doc);
    byTask.set(doc.taskId as string, list);
  }
  for (const list of byTask.values()) {
    list.sort((a, b) => (a.i as number) - (b.i as number));
  }
  return taskRecords.map((task) => {
    const rows = byTask.get(task.id as string) ?? [];
    const comments = rows.map(({ _id, taskId, projectId, i, ...comment }) => comment);
    return { ...task, comments };
  });
}

/* -------------------------------------------------------------------------- */
/* Config singletons → app_config                                             */
/* -------------------------------------------------------------------------- */

/** The named singletons stored in `app_config`, plus a `meta` document. */
const CONFIG_SINGLETONS = [
  "orgSecuritySettings",
  "permissionMatrix",
  "enums",
  "dailySummaryPreview",
] as const;

type ConfigSingleton = (typeof CONFIG_SINGLETONS)[number];

/* -------------------------------------------------------------------------- */
/* disassemble — Database → collections                                        */
/* -------------------------------------------------------------------------- */

/**
 * Split the in-memory `Database` into a map of collection → documents, ready to
 * write. Pure: touches no database.
 */
export function disassemble(database: DatabaseDoc): Map<string, Document[]> {
  const out = new Map<string, Document[]>();

  /* --- users + embedded credential / MFA / security profile --------------- */
  const userDocs = recordsToDocs(COLLECTIONS.users, database.users as never, (user) => {
    const { id } = user;
    const doc = { ...user };
    // Fold the three 1:1 maps in as embedded sub-documents (or null when absent).
    doc.credential = database.credentials[id as string] ?? null;
    doc.mfa = database.mfa[id as string] ?? null;
    doc.userSecurityProfile = database.userSecurityProfiles[id as string] ?? null;
    return doc;
  });
  out.set(COLLECTIONS.users, userDocs);

  /* --- projects + embedded integration workspaces ------------------------- */
  const projectDocs = recordsToDocs(COLLECTIONS.projects, database.projects as never, (project) => {
    const { id } = project;
    const doc = { ...project };
    const pid = id as string;
    doc.setupGuide = database.setupGuides[pid] ?? null;
    doc.projectGit = database.projectGit[pid] ?? null;
    doc.projectJira = database.projectJira[pid] ?? null;
    doc.projectMiro = database.projectMiro[pid] ?? null;
    return doc;
  });
  out.set(COLLECTIONS.projects, projectDocs);

  /* --- tasks + extracted comments ---------------------------------------- */
  const { taskDocs, commentDocs } = extractTaskComments(database.tasks as never);
  out.set(COLLECTIONS.tasks, recordsToDocs(COLLECTIONS.tasks, taskDocs));
  out.set(COLLECTIONS.taskComments, commentDocs);

  /* --- simple 1:1 arrays -------------------------------------------------- */
  const simple: [string, readonly unknown[]][] = [
    [COLLECTIONS.organizations, database.organizations],
    [COLLECTIONS.authSessions, database.authSessions],
    [COLLECTIONS.emailVerificationTokens, database.emailVerificationTokens],
    [COLLECTIONS.activity, database.activity],
    [COLLECTIONS.announcements, database.announcements],
    [COLLECTIONS.notifications, database.notifications],
    [COLLECTIONS.documents, database.documents],
    [COLLECTIONS.vaultItems, database.vaultItems],
    [COLLECTIONS.commonVaultItems, database.commonVaultItems],
    [COLLECTIONS.integrationCatalog, database.integrationCatalog],
    [COLLECTIONS.globalConnections, database.globalConnections],
    [COLLECTIONS.jiraRemoteProjects, database.jiraRemoteProjects],
    [COLLECTIONS.miroAvailableBoards, database.miroAvailableBoards],
    [COLLECTIONS.projectRoleAssignments, database.projectRoleAssignments],
    [COLLECTIONS.auditLogs, database.auditLogs],
    [COLLECTIONS.userSessions, database.userSessions],
    [COLLECTIONS.connectedAccounts, database.connectedAccounts],
  ];
  for (const [collection, records] of simple) {
    out.set(collection, recordsToDocs(collection, records as never));
  }

  /* --- daily summaries (keyed by user) ------------------------------------ */
  out.set(
    COLLECTIONS.dailySummaries,
    Object.entries(database.dailySummaries).map(([userId, report]) => ({
      _id: userId,
      ...(report as unknown as Document),
    })),
  );

  /* --- app_config: four singletons + a meta document ---------------------- */
  const configDocs: Document[] = [
    { _id: "meta", schemaVersion: database.schemaVersion, seededAt: database.seededAt },
  ];
  for (const name of CONFIG_SINGLETONS) {
    const value = (database as unknown as Record<string, unknown>)[name];
    // `{_id, ...singleton}` — the singleton's own keys become top-level fields.
    configDocs.push({ _id: name, ...(value as Document) });
  }
  out.set(COLLECTIONS.appConfig, configDocs);

  return out;
}

/* -------------------------------------------------------------------------- */
/* assemble — collections → Database                                          */
/* -------------------------------------------------------------------------- */

/** Everything read back from Mongo, grouped for reassembly. */
export interface AssembledParts {
  database: DatabaseDoc;
  payloads: Map<string, StoredPayloadValue>;
}

/** Strip the `_id` we added, leaving the original singleton object. */
function singletonFromDoc(doc: Document): Record<string, unknown> {
  const { _id, ...rest } = doc;
  return rest;
}

/**
 * Rebuild the in-memory `Database` (and the vault-payload map) from raw
 * collection reads. Pure given its inputs: touches no database.
 */
export function assemble(
  read: (collection: string) => Document[],
  payloadDocs: readonly Document[],
): AssembledParts {
  /* --- users: split embedded credential / MFA / profile back out ---------- */
  const users = docsToRecords(COLLECTIONS.users, read(COLLECTIONS.users), (doc) => {
    const { credential, mfa, userSecurityProfile, ...user } = doc;
    return user;
  });
  const credentials: Record<string, unknown> = {};
  const mfa: Record<string, unknown> = {};
  const userSecurityProfiles: Record<string, unknown> = {};
  for (const doc of read(COLLECTIONS.users)) {
    // Raw documents carry `_id` (the record's `id`), not `id` — see `disassemble`.
    const key = (doc._id ?? doc.id) as string;
    if (doc.credential) credentials[key] = doc.credential;
    if (doc.mfa) mfa[key] = doc.mfa;
    if (doc.userSecurityProfile) userSecurityProfiles[key] = doc.userSecurityProfile;
  }

  /* --- projects: split embedded workspaces back out ----------------------- */
  const projects = docsToRecords(COLLECTIONS.projects, read(COLLECTIONS.projects), (doc) => {
    const { setupGuide, projectGit, projectJira, projectMiro, ...project } = doc;
    return project;
  });
  const setupGuides: Record<string, unknown> = {};
  const projectGit: Record<string, unknown> = {};
  const projectJira: Record<string, unknown> = {};
  const projectMiro: Record<string, unknown> = {};
  for (const doc of read(COLLECTIONS.projects)) {
    const key = (doc._id ?? doc.id) as string;
    if (doc.setupGuide) setupGuides[key] = doc.setupGuide;
    if (doc.projectGit) projectGit[key] = doc.projectGit;
    if (doc.projectJira) projectJira[key] = doc.projectJira;
    if (doc.projectMiro) projectMiro[key] = doc.projectMiro;
  }

  /* --- tasks + reattached comments --------------------------------------- */
  const taskRecords = docsToRecords(COLLECTIONS.tasks, read(COLLECTIONS.tasks));
  const tasks = attachTaskComments(taskRecords, read(COLLECTIONS.taskComments));

  /* --- daily summaries ---------------------------------------------------- */
  const dailySummaries: Record<string, unknown> = {};
  for (const doc of read(COLLECTIONS.dailySummaries)) {
    const { _id, ...rest } = doc;
    dailySummaries[_id as string] = rest;
  }

  /* --- app_config singletons --------------------------------------------- */
  const configDocs = read(COLLECTIONS.appConfig);
  const meta = configDocs.find((d) => d._id === "meta") ?? {};
  const singleton = (name: ConfigSingleton): Record<string, unknown> => {
    const doc = configDocs.find((d) => d._id === name);
    return doc ? singletonFromDoc(doc) : {};
  };

  // The intermediate shapes are `Record<string, unknown>` (they come straight
  // from BSON documents), so the assembled object is cast once at the end
  // rather than per-field — `assemble`/`disassemble` are proven by the
  // round-trip test, not by the type system.
  const database = {
    schemaVersion: (meta.schemaVersion as number) ?? 0,
    seededAt: (meta.seededAt as string) ?? "",
    users,
    credentials,
    authSessions: docsToRecords(COLLECTIONS.authSessions, read(COLLECTIONS.authSessions)),
    organizations: docsToRecords(COLLECTIONS.organizations, read(COLLECTIONS.organizations)),
    emailVerificationTokens: docsToRecords(
      COLLECTIONS.emailVerificationTokens,
      read(COLLECTIONS.emailVerificationTokens),
    ),
    mfa,
    projects,
    tasks,
    activity: docsToRecords(COLLECTIONS.activity, read(COLLECTIONS.activity)),
    announcements: docsToRecords(COLLECTIONS.announcements, read(COLLECTIONS.announcements)),
    notifications: docsToRecords(COLLECTIONS.notifications, read(COLLECTIONS.notifications)),
    documents: docsToRecords(COLLECTIONS.documents, read(COLLECTIONS.documents)),
    setupGuides,
    vaultItems: docsToRecords(COLLECTIONS.vaultItems, read(COLLECTIONS.vaultItems)),
    commonVaultItems: docsToRecords(COLLECTIONS.commonVaultItems, read(COLLECTIONS.commonVaultItems)),
    dailySummaryPreview: singleton("dailySummaryPreview"),
    dailySummaries,
    integrationCatalog: docsToRecords(COLLECTIONS.integrationCatalog, read(COLLECTIONS.integrationCatalog)),
    globalConnections: docsToRecords(COLLECTIONS.globalConnections, read(COLLECTIONS.globalConnections)),
    projectGit,
    jiraRemoteProjects: docsToRecords(COLLECTIONS.jiraRemoteProjects, read(COLLECTIONS.jiraRemoteProjects)),
    projectJira,
    miroAvailableBoards: docsToRecords(COLLECTIONS.miroAvailableBoards, read(COLLECTIONS.miroAvailableBoards)),
    projectMiro,
    permissionMatrix: singleton("permissionMatrix"),
    projectRoleAssignments: docsToRecords(COLLECTIONS.projectRoleAssignments, read(COLLECTIONS.projectRoleAssignments)),
    auditLogs: docsToRecords(COLLECTIONS.auditLogs, read(COLLECTIONS.auditLogs)),
    orgSecuritySettings: singleton("orgSecuritySettings"),
    userSessions: docsToRecords(COLLECTIONS.userSessions, read(COLLECTIONS.userSessions)),
    connectedAccounts: docsToRecords(COLLECTIONS.connectedAccounts, read(COLLECTIONS.connectedAccounts)),
    userSecurityProfiles,
    enums: singleton("enums"),
  } as unknown as DatabaseDoc;

  /* --- vault payloads ----------------------------------------------------- */
  const payloads = new Map<string, StoredPayloadValue>();
  for (const doc of payloadDocs) {
    payloads.set(doc._id as string, doc.payload as StoredPayloadValue);
  }

  return { database, payloads };
}

/* -------------------------------------------------------------------------- */
/* I/O — the only functions that touch MongoDB                                */
/* -------------------------------------------------------------------------- */

/** Every collection name this module reads or writes. */
function allCollections(): string[] {
  return [
    ...Object.values(COLLECTIONS),
  ];
}

/**
 * Write one assembled snapshot into Mongo inside a **single transaction**.
 *
 * Full-replace per collection (`deleteMany` + `insertMany`) is deliberate:
 * the in-memory `Database` is the source of truth, so mirroring it exactly is
 * trivially correct — there is no diff to get wrong. Wrapping every collection
 * in one transaction means a crash mid-write cannot leave a half-updated
 * datastore (e.g. a user added but their session dropped).
 *
 * This is coarse — it rewrites every document on each coalesced write — which
 * is fine at this application's scale. Migration Phase 7 replaces it with
 * incremental, per-collection writes once services read through repositories.
 */
export async function replaceAll(
  database: DatabaseDoc,
  payloads: Map<string, StoredPayloadValue>,
  session?: ClientSession,
): Promise<void> {
  const db = requireMongoDb();
  const docsByCollection = disassemble(database);

  const run = async (s: ClientSession | undefined) => {
    for (const collection of allCollections()) {
      const docs = docsByCollection.get(collection) ?? [];
      const col = db.collection(collection);
      await col.deleteMany({}, { session: s });
      if (docs.length > 0) await col.insertMany(docs, { session: s });
    }
    // Vault payloads live outside `Database`; write them in the same txn.
    const payloadCol = db.collection(COLLECTIONS.vaultPayloads);
    await payloadCol.deleteMany({}, { session: s });
    // Typed as `Document[]` so the string `_id` (the `proj::vault` key) is
    // accepted — Mongo supports string `_id`s; only `ObjectId` is the default.
    const payloadDocs: Document[] = [...payloads.entries()].map(([key, payload]) => ({
      _id: key,
      payload,
    }));
    if (payloadDocs.length > 0) await payloadCol.insertMany(payloadDocs, { session: s });
  };

  if (session) {
    await run(session);
    return;
  }
  // Transactions need a replica set (which the deployment runs as). If the
  // session cannot start one, fall back to a non-transactional replace rather
  // than failing the write — a single-process app has no concurrent writer to
  // race with, and losing the write entirely would be worse.
  const client = db.client;
  try {
    await client.withSession((s) =>
      s.withTransaction(() => run(s)),
    );
  } catch (error) {
    if ((error as { codeName?: string }).codeName === "TransactionNotSupported") {
      await run(undefined);
      return;
    }
    throw error;
  }
}

/**
 * Read every collection and rebuild the `Database`. Call once at boot, before
 * the first synchronous `getDb()`.
 */
export async function hydrateFromMongo(): Promise<AssembledParts> {
  const db = requireMongoDb();

  // Preload every collection in parallel, then hand the snapshot to the pure
  // `assemble` (which is synchronous by design).
  const snapshot = new Map<string, Document[]>();
  await Promise.all(
    allCollections().map(async (name) => {
      snapshot.set(name, await db.collection(name).find({}).toArray());
    }),
  );
  const payloadDocs = await db.collection(COLLECTIONS.vaultPayloads).find({}).toArray();

  return assemble((name) => snapshot.get(name) ?? [], payloadDocs);
}
