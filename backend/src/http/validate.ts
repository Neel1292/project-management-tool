import { badRequest } from "./errors";

/**
 * Small hand-rolled request validation. Keeps the dependency surface at
 * `express` while still rejecting malformed payloads with 400 before any
 * service logic runs.
 */

type Body = Record<string, unknown>;

/**
 * Standard length ceilings.
 *
 * Two jobs. The obvious one is refusing absurd input early. The subtler one is
 * bounding a single document: without a cap, one request can create a field
 * large enough to make every later read of that record slow — and a stored
 * document that big is a durable problem, not a transient one.
 *
 * Exported so route files can reuse them instead of inventing their own numbers,
 * and so tests can assert against the same constants.
 */
export const LIMITS = {
  /** Names, labels, keys, identifiers. */
  short: 200,
  /** Summaries and other short free text. */
  medium: 500,
  /** Descriptions and structured copy. */
  long: 5_000,
  /** Body content: comments, announcements, notes. */
  text: 50_000,
  /** Code and other structured blobs. */
  blob: 500_000,
} as const;

/** Optional length ceiling for a string validator. */
interface StringOptions {
  /**
   * Field-specific ceiling. Defaults to `LIMITS.text`.
   *
   * Defaulting to a real bound rather than "unbounded" is deliberate: it makes
   * it impossible for a new route to accept an unlimited string simply by
   * forgetting an option. A call site tightens the limit; it never has to opt in
   * to safety.
   */
  max?: number;
}

/** What every string validator falls back to. */
export const DEFAULT_MAX_STRING = LIMITS.text;

function assertLength(field: string, value: string, max?: number): void {
  const ceiling = max ?? DEFAULT_MAX_STRING;
  if (value.length > ceiling) {
    throw badRequest(`"${field}" must be at most ${ceiling} characters.`);
  }
}

function asRecord(value: unknown): Body {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw badRequest("Request body must be a JSON object.");
  }
  return value as Body;
}

export function body(value: unknown): Body {
  return asRecord(value);
}

export function requireString(
  source: Body,
  field: string,
  options: StringOptions = {},
): string {
  const value = source[field];
  if (typeof value !== "string" || value.trim() === "") {
    throw badRequest(`"${field}" is required.`);
  }
  const trimmed = value.trim();
  assertLength(field, trimmed, options.max);
  return trimmed;
}

export function optionalString(
  source: Body,
  field: string,
  options: StringOptions = {},
): string | undefined {
  const value = source[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw badRequest(`"${field}" must be a string.`);
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  assertLength(field, trimmed, options.max);
  return trimmed;
}

/**
 * A normalized email address: trimmed, lowercased, format-checked, capped at
 * `LIMITS.short` (the ceiling every identity field shares).
 *
 * Normalizing *here*, once, is what makes comparison safe everywhere else:
 * `Ada@Example.com` and `ada@example.com` must hit the same account for
 * duplicate detection at signup and for login afterwards. Each call site
 * re-normalizing would be a bug waiting to happen.
 *
 * The format check is deliberately shallow — it rejects the obvious garbage
 * (`"not-an-email"`) without pretending to decide deliverability. Only a real
 * email (the verification link, signup plan §7) can answer that question.
 */
export function requireEmail(source: Body, field: string): string {
  const email = requireString(source, field, { max: LIMITS.short }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw badRequest(`"${field}" must be a valid email address.`);
  }
  return email;
}

/**
 * Optional variant of `requireEmail` for PATCH bodies.
 *
 * Absent, `null`, or blank means "leave the current address alone" — the same
 * three-state contract every other optional field follows. Anything that *is*
 * present goes through the identical normalize-and-check path as signup, so an
 * address accepted here is one login would have accepted too.
 */
export function optionalEmail(source: Body, field: string): string | undefined {
  const value = source[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw badRequest(`"${field}" must be a string.`);
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  const email = trimmed.toLowerCase();
  assertLength(field, email, LIMITS.short);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw badRequest(`"${field}" must be a valid email address.`);
  }
  return email;
}

/**
 * Three-state string field for PATCH bodies.
 *
 * - `undefined` → key absent, leave the current value alone
 * - `null` or `""` → clear the field
 * - any other string → set it
 *
 * Distinguishing "absent" from "clear" is what makes partial updates correct on
 * optional fields such as `assigneeId` and `dueDate`.
 */
export function nullableString(
  source: Body,
  field: string,
  options: StringOptions = {},
): string | null | undefined {
  const value = source[field];
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    throw badRequest(`"${field}" must be a string or null.`);
  }
  const trimmed = value.trim();
  if (trimmed === "") return null;
  assertLength(field, trimmed, options.max);
  return trimmed;
}

/**
 * Repair a `YYYY-MM-DD` date whose year was clobbered while typing.
 *
 * Chromium's `<input type="date">` parses the year segment on every keystroke,
 * so typing "2026" can commit an intermediate state as `0026` (a six-digit
 * `002026` artifact has been reported too). Nothing downstream can catch it:
 * dates are compared as plain strings everywhere — due/overdue checks,
 * sorting, the due-today bucket — so a year of `0026` never fails loudly, it
 * just reads as overdue forever.
 *
 * Years 0-99 are treated as the 2000s typo they are; already-valid dates,
 * timestamps, and unparseable values pass through untouched. Normalizing once,
 * at the write boundary, is what keeps every read site honest without each one
 * re-checking.
 */
export function normalizeIsoDate(value: string): string {
  const match = /^(\d{1,6})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const [, yearDigits, month, day] = match;
  const year = Number(yearDigits);
  if (yearDigits.length === 4 && year >= 100) return value;
  const repaired = year < 100 ? year + 2000 : year;
  return `${String(repaired).padStart(4, "0")}-${month}-${day}`;
}

/** `optionalString` for a date field, repaired on the way in. */
export function optionalIsoDate(
  source: Body,
  field: string,
): string | undefined {
  const value = optionalString(source, field);
  return value === undefined ? value : normalizeIsoDate(value);
}

/** `nullableString` for a date field, repaired on the way in. */
export function nullableIsoDate(
  source: Body,
  field: string,
): string | null | undefined {
  const value = nullableString(source, field);
  if (value === undefined || value === null) return value;
  return normalizeIsoDate(value);
}

export function requireEnum<T extends string>(
  source: Body,
  field: string,
  allowed: readonly T[],
): T {
  const value = requireString(source, field);
  if (!allowed.includes(value as T)) {
    throw badRequest(`"${field}" must be one of: ${allowed.join(", ")}.`);
  }
  return value as T;
}

export function optionalEnum<T extends string>(
  source: Body,
  field: string,
  allowed: readonly T[],
): T | undefined {
  const value = optionalString(source, field);
  if (value === undefined) return undefined;
  if (!allowed.includes(value as T)) {
    throw badRequest(`"${field}" must be one of: ${allowed.join(", ")}.`);
  }
  return value as T;
}

export function optionalBoolean(source: Body, field: string): boolean | undefined {
  const value = source[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value === "boolean") return value;
  throw badRequest(`"${field}" must be a boolean.`);
}

export function optionalNumber(
  source: Body,
  field: string,
  { min, max }: { min?: number; max?: number } = {},
): number | undefined {
  const value = source[field];
  if (value === undefined || value === null) return undefined;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw badRequest(`"${field}" must be a number.`);
  }
  if (min !== undefined && parsed < min) {
    throw badRequest(`"${field}" must be at least ${min}.`);
  }
  if (max !== undefined && parsed > max) {
    throw badRequest(`"${field}" must be at most ${max}.`);
  }
  return parsed;
}

/** Numeric counterpart of `nullableString`, with the same three-state PATCH semantics. */
export function nullableNumber(
  source: Body,
  field: string,
  { min, max }: { min?: number; max?: number } = {},
): number | null | undefined {
  const value = source[field];
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;

  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw badRequest(`"${field}" must be a number or null.`);
  }
  if (min !== undefined && parsed < min) {
    throw badRequest(`"${field}" must be at least ${min}.`);
  }
  if (max !== undefined && parsed > max) {
    throw badRequest(`"${field}" must be at most ${max}.`);
  }
  return parsed;
}

export function optionalStringArray(
  source: Body,
  field: string,
): string[] | undefined {
  const value = source[field];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    throw badRequest(`"${field}" must be an array of strings.`);
  }
  return value as string[];
}

/** Route/query/path values arrive as strings — reject empty and `undefined`. */
export function pathParam(value: string | undefined, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw badRequest(`Missing "${field}" path parameter.`);
  }
  return value.trim();
}

/**
 * The value of a single query parameter, or `undefined` when it is absent.
 *
 * Express's default query parser is the *extended* one (qs), so a crafted
 * `?userId[$ne]=x` arrives here as the object `{ $ne: "x" }` — the classic
 * NoSQL-injection shape. Returning `undefined` for that (as these readers used
 * to) would silently drop the filter and answer as if the parameter had never
 * been sent: the attempt goes unnoticed *and* the caller gets the wrong rows.
 * A parameter that is present but not a plain string is now a 400.
 *
 * Absent (`undefined`) still means "not supplied" — that is how every optional
 * query parameter keeps working, and why an empty `?flag=` string still parses
 * as an empty value rather than an error.
 */
function queryParam(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw badRequest("Query parameters must be plain string values.");
  }
  return value;
}

export function queryString(value: unknown): string | undefined {
  const raw = queryParam(value);
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed === "" ? undefined : trimmed;
}

export function queryBoolean(value: unknown): boolean | undefined {
  const raw = queryParam(value);
  if (raw === undefined) return undefined;
  const lowered = raw.trim().toLowerCase();
  if (["1", "true", "yes"].includes(lowered)) return true;
  if (["0", "false", "no"].includes(lowered)) return false;
  return undefined;
}

/** Like `queryBoolean`, but rejects an absent or unparseable value outright. */
export function requiredQueryBoolean(value: unknown, field: string): boolean {
  const parsed = queryBoolean(value);
  if (parsed === undefined) {
    throw badRequest(`Query parameter "${field}" must be true or false.`);
  }
  return parsed;
}

export function queryNumber(value: unknown): number | undefined {
  const raw = queryParam(value);
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}