import { badRequest } from "../http/errors";

/**
 * The last gate between request-derived values and a MongoDB filter.
 *
 * ## The threat
 *
 * Mongo filters are plain objects, which makes them a convenient place to hide
 * an operator. If a query string ever reaches `collection.find()` unmediated,
 * `?id[$ne]=x` becomes `find({ id: { $ne: "x" } })` — the filter stops meaning
 * "this id" and starts meaning "any id". `?id[$where]=…` is worse: `$where`
 * takes arbitrary JavaScript and runs it on the server. Dotted keys
 * (`profile.roles`) reach into nested documents the caller was never meant to
 * query. And a sort field of `$secret` or `password.hash` turns a read into a
 * probe.
 *
 * ## Why the guard lives here
 *
 * The MongoDB Node driver **removed** its `sanitizeFilter` and `checkKeys`
 * client options in v6 (verified against the installed driver: neither exists
 * in `mongodb.d.ts` nor `lib/`), so there is no driver switch to flip — the
 * in-repo guard *is* the control. Express's extended query parser already
 * turns `?x[$ne]=` into an object, and `http/validate.ts` rejects non-string
 * query parameters with a 400; this module is the matching check at the
 * **repository boundary**, for the day a repository reads a value that did not
 * go through a reader.
 *
 * ## The rules
 *
 * 1. **Named parameters only.** A repository takes `{ userId, projectId }`,
 *    never a caller-supplied filter object it forwards as-is.
 * 2. **Values are scalars.** `string | number | boolean | null | Date`.
 *    Objects and arrays are rejected — which is exactly what rejects the
 *    `{$ne: …}`, `{$gt: …}` and object-valued-id shapes.
 * 3. **Field names are plain.** No `$` (operators as *keys* are the `$where`
 *    shape), no `.` (path traversal into nested documents), no prototype
 *    keys.
 * 4. **Sorts are allowlisted** against a per-collection list of field names.
 *
 * ## What it deliberately does not do
 *
 * It does not build operator queries (`$in`, `$lt`, `$or`). Those are written
 * inline by application code from application-owned values — e.g. the expiry
 * sweep `find({ expiresAt: { $lt: cutoff } })` — where no request value is
 * involved. A filter that needs an operator is a code-review event, not a
 * runtime input: never assemble one from request data.
 *
 * No repository consumes this module yet (the store still reads whole
 * collections and filters in memory). Phase 6+ repositories must route every
 * filter and sort through it; the negative tests in `safeQuery.test.ts` pin
 * the behaviour now so the boundary opens guarded rather than retrofitted.
 */

/** The values a filter may hold — everything Mongo treats as a scalar. */
export type Scalar = string | number | boolean | null | Date;

/**
 * A field name: a letter or underscore, then letters, digits or underscores.
 *
 * `$` is excluded because a leading `$` makes a key an operator; `.` is
 * excluded because it addresses into nested documents. Both are the whole
 * point of the check, so the pattern stays deliberately boring.
 */
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Keys that could interfere with the object itself rather than with Mongo.
 *
 * `FIELD_NAME` alone would let `__proto__` through (it is letters and
 * underscores). Assigning a *scalar* to `__proto__` is harmless in practice,
 * but rejecting the three by name means the rule does not depend on that
 * subtlety.
 */
const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** True for values Mongo treats as scalars — objects, arrays and functions are not. */
export function isScalar(value: unknown): value is Scalar {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    value instanceof Date
  );
}

function assertFieldName(field: string): void {
  if (!FIELD_NAME.test(field) || PROTOTYPE_KEYS.has(field)) {
    throw badRequest(`Filter field "${field}" is not a plain field name.`);
  }
}

/**
 * Build an equality filter from named parameters, asserting the shape on the
 * way in.
 *
 * ```ts
 *   const filter = safeFilter({
 *     userId: queryString(req.query.userId),  // undefined → no constraint
 *     projectId,
 *   });
 *   const rows = await collection.find(filter).toArray();
 * ```
 *
 * An `undefined` value means "the caller did not supply it" and is dropped,
 * so optional filters compose naturally. Everything else must be a scalar.
 *
 * @throws ApiError (400) if a key is not a plain field name or a value is an
 * object, array or other non-scalar — the `$ne`, `$gt`, `$where`,
 * object-valued-id and path-traversal shapes all fail here.
 */
export function safeFilter(filter: Record<string, unknown>): Record<string, Scalar> {
  const safe: Record<string, Scalar> = {};
  for (const [field, value] of Object.entries(filter)) {
    // "Not supplied" is a legitimate state for an optional filter — it means
    // "no constraint on this field", not "match documents where it is missing".
    if (value === undefined) continue;
    assertFieldName(field);
    if (!isScalar(value)) {
      throw badRequest(
        `Filter value for "${field}" must be a scalar, not an object or array.`,
      );
    }
    safe[field] = value;
  }
  return safe;
}

/**
 * Turn a sort field + order from a query string into a Mongo sort document,
 * allowlisting the field first.
 *
 * ```ts
 *   const sort = sortSpec(req.query.sort, req.query.order, ["createdAt", "name"]);
 *   const rows = await collection.find(filter).sort(sort).toArray();
 * ```
 *
 * - field absent → `{}` (the caller applies its own default order);
 * - field present → must be **exactly** one of `allowed`, so `$secret`,
 *   `password.hash` and `{"$ne": "x"}` are all rejected by the same check;
 * - order → `"asc"` (or absent) is `1`, `"desc"` is `-1`, anything else is a
 *   400 — including an object from `?order[$ne]=asc`.
 *
 * The allowlist is a code constant per collection; it is what makes "sort by
 * this field" an exhaustive declaration rather than an open door.
 *
 * @throws ApiError (400) for a field outside the allowlist or a bad order.
 */
export function sortSpec(
  rawField: unknown,
  rawOrder: unknown,
  allowed: readonly string[],
): Record<string, 1 | -1> {
  // Validate the order even when the field is absent, so `?order=bogus` is
  // never quietly ignored just because `sort` was missing.
  let order: 1 | -1 = 1;
  if (rawOrder === "desc") {
    order = -1;
  } else if (rawOrder !== undefined && rawOrder !== "asc") {
    throw badRequest('Sort order must be "asc" or "desc".');
  }

  if (rawField === undefined) return {};
  if (typeof rawField !== "string" || !allowed.includes(rawField)) {
    throw badRequest(`Sort field must be one of: ${allowed.join(", ")}.`);
  }
  return { [rawField]: order };
}
