/**
 * Organization slug derivation — pure, server-side, never trusted from a form.
 *
 * The slug is the organization's URL-safe handle (`"Acme Corp"` →
 * `"acme-corp"`). It is derived here rather than sent by the client because a
 * client-chosen slug could squat on somebody else's handle, carry path
 * characters, or arrive as an object instead of a string. Everything that
 * reaches this function is already a trimmed, length-capped string from
 * `validate.ts`; everything that leaves it is lowercase, dashed and bounded.
 *
 * Uniqueness is *not* this function's job: it cannot see other organizations.
 * The signup service de-duplicates against the unique `slug` index — the index
 * is the authority, the loop here only produces candidates (see the signup
 * plan §5.6).
 */

/** Longest slug kept — mirrors the plan's `slug ≤ 200` on `organizations`. */
export const ORG_SLUG_MAX = 200;

/**
 * Fallback for a name with no usable characters (`"!!!"`, `"——"`).
 *
 * A slug must never be empty: an empty string is a valid-but-unfindable key,
 * and the unique index would happily hold exactly one of them. The
 * de-duplication loop turns this into `org`, `org-2`, `org-3` as needed.
 */
const FALLBACK_SLUG = "org";

/**
 * Turn an organization name into its slug.
 *
 * ```ts
 *   slugifyOrganization("Acme Corp")    // "acme-corp"
 *   slugifyOrganization("  Café!!! ")   // "cafe"
 *   slugifyOrganization("!!!")          // "org"
 * ```
 *
 * Steps, in order:
 *  1. strip diacritics (`Café` → `Cafe`) so the slug stays plain ASCII;
 *  2. lowercase;
 *  3. collapse every run of non-alphanumerics into a single `-`;
 *  4. trim `-` from both ends;
 *  5. cut to {@link ORG_SLUG_MAX} and trim any trailing `-` the cut left,
 *     so truncation can never end mid-separator.
 */
export function slugifyOrganization(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, ORG_SLUG_MAX)
    .replace(/-+$/, "");

  return slug === "" ? FALLBACK_SLUG : slug;
}

/**
 * The candidate slug for attempt `attempt` (0-based) in the uniqueness loop.
 *
 * `attempt 0` is the plain slug; later attempts append `-2`, `-3`, … so two
 * organizations named "Acme" become `acme` and `acme-2` rather than one of
 * them failing with a bare 409. Pure: the caller decides what "taken" means
 * (a pre-check against the store, or a caught duplicate-key error).
 */
export function slugCandidate(base: string, attempt: number): string {
  if (attempt <= 0) return base;
  // The suffix can push past the cap; trim the base so the whole candidate
  // still fits.
  const suffix = `-${attempt + 1}`;
  return `${base.slice(0, ORG_SLUG_MAX - suffix.length).replace(/-+$/, "")}${suffix}`;
}
