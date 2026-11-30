import { createHash } from "node:crypto";

import type { Document } from "mongodb";

import { COLLECTIONS } from "./collections";

/**
 * Translation between stored MongoDB documents and the app's record shapes.
 *
 * ## Why this module exists
 *
 * Two vocabularies meet at the datastore boundary:
 *
 *   - **records** — what services and types use: a plain object with a string
 *     `id`, ISO-string dates, no `_id`.
 *   - **documents** — what MongoDB stores: `_id` as the unique key, plus the
 *     BSON conversions a TTL index requires.
 *
 * `recordsToDocs` (write side) and `docsToRecords` (read side) are the only
 * place that converts between them, so the rules are stated once:
 *
 *  1. **`_id` mirrors the record's `id`.** Each array element already has a
 *     string `id` (the API puts it in every URL). We store it as `_id` *and*
 *     keep the `id` field, so the read path never has to guess whether to
 *     re-create `id`.
 *  2. **Records with no `id` get a deterministic `_id`** derived from their
 *     content (catalog rows like `integration_catalog` have no `id`). Without
 *     this MongoDB would auto-generate an `ObjectId`, which the read path would
 *     then surface as an `id` field the record never had.
 *  3. **Store scalars as-is.** Dates are ISO *strings* in the shared types, so
 *     they are stored as BSON strings — never converted to `Date` — except for
 *     the two fields that carry a TTL index (see below). A string in is a
 *     string out.
 *
 * Round-trip fidelity is proven by `persist.test.ts`: `assemble(disassemble(db))`
 * must equal `db`, because the test suite does deep-equality on API responses.
 */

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

/** Write side: convert a TTL field's ISO string to a BSON Date. */
export function toStoredValue(
  collection: string,
  field: string,
  value: unknown,
): unknown {
  if (!(TTL_DATE_FIELDS[collection] ?? []).includes(field)) return value;
  if (typeof value !== "string" || value === "") return value;
  const date = new Date(value);
  // An unparseable string would become `Invalid Date`, which BSON rejects —
  // keep the original rather than corrupt the field.
  return Number.isNaN(date.getTime()) ? value : date;
}

/** Read side: convert a TTL field's BSON Date back to the shared ISO string. */
export function fromStoredValue(
  collection: string,
  field: string,
  value: unknown,
): unknown {
  if (!(TTL_DATE_FIELDS[collection] ?? []).includes(field)) return value;
  if (value instanceof Date) return value.toISOString();
  return value;
}

/** Apply TTL date conversion to every declared field present on the doc. */
export function applyTtlDates(collection: string, doc: Document): Document {
  const fields = TTL_DATE_FIELDS[collection];
  if (!fields) return doc;
  const out: Document = { ...doc };
  for (const field of fields) {
    if (field in out) out[field] = toStoredValue(collection, field, out[field]);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Generic record helpers                                                     */
/* -------------------------------------------------------------------------- */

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

/**
 * Disassemble one array of records into storable documents.
 *
 * `transform` runs first so a caller can fold embedded sub-documents in (the
 * users collection embeds credential / MFA / security profile) before the
 * `_id` mirroring happens.
 */
export function recordsToDocs(
  collection: string,
  records: readonly Record<string, unknown>[],
  transform?: (record: Record<string, unknown>) => Record<string, unknown>,
): Document[] {
  return records.map((record) => {
    const transformed = transform ? transform({ ...record }) : { ...record };
    const doc: Document = { ...transformed };
    // Drop keys whose value is `undefined`. The JSON store never wrote them
    // (`JSON.stringify` skips them), but BSON would silently turn them into
    // `null` — a shape change on read. Removing them here keeps the two
    // storage formats byte-compatible. `syntheticId` hashes the same
    // `JSON.stringify` output either way, so ids are unaffected.
    for (const key of Object.keys(doc)) {
      if (doc[key] === undefined) delete doc[key];
    }
    // An explicitly supplied `_id` wins (assignments key on their pair, the
    // importer replays ids as-is); otherwise mirror `id`, else content-hash.
    if (doc._id === undefined) {
      doc._id = doc.id !== undefined ? doc.id : syntheticId(collection, doc);
    }
    return applyTtlDates(collection, doc);
  });
}

/**
 * Read side inverse of `recordsToDocs`.
 *
 * Strips only MongoDB's `_id`. A record that had an `id` still has it (it was
 * stored as a real field), and a record that never had one is left without —
 * we never invent an `id` from `_id`, because for content-hashed catalog rows
 * that `_id` is synthetic and must not leak into the data.
 */
export function docsToRecords(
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
export interface EmbeddedComment {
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
export function extractTaskComments(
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
export function attachTaskComments(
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
