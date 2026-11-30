import type { Request } from "express";

import { badRequest } from "./errors";
import { queryNumber } from "./validate";

/**
 * List-endpoint pagination.
 *
 * List routes accept `?limit`/`?offset` and always answer with a plain array so
 * the frontend service signatures stay unchanged. Anything other than `0` is
 * clamped to `MAX_LIMIT` so a single request cannot pull an unbounded table into
 * memory.
 *
 * ## `limit=0` means "the maximum", not "no limit"
 *
 * `0` used to mean *unlimited*, which quietly defeated the cap that every other
 * value is subject to — a limit a caller can switch off is not a limit. It was
 * also reachable in production, not just from tests: `projectService.listActivity`
 * defaulted to `0`, so opening a project's Overview fetched the entire activity
 * history, which grows on every task move, comment and secret reveal.
 *
 * `0` is still **accepted**, deliberately. Turning it into a 400 would break any
 * cached frontend still sending it; clamping it to the maximum keeps those
 * callers working while making the worst case bounded.
 */

export const MAX_LIMIT = 200;
export const DEFAULT_LIMIT = 50;

export interface ListOptions {
  /** Always between 1 and `MAX_LIMIT` after normalisation. */
  limit: number;
  offset: number;
}

export function listOptions(req: Request): ListOptions {
  const rawLimit = queryNumber(req.query.limit);
  const rawOffset = queryNumber(req.query.offset);

  if (rawLimit !== undefined && rawLimit < 0) {
    throw badRequest('"limit" must be zero or greater.');
  }
  if (rawOffset !== undefined && rawOffset < 0) {
    throw badRequest('"offset" must be zero or greater.');
  }

  return {
    // Absent → the default. Zero → the maximum. Anything else → clamped.
    limit:
      rawLimit === undefined
        ? DEFAULT_LIMIT
        : Math.min(Math.max(rawLimit, 1), MAX_LIMIT),
    offset: rawOffset ?? 0,
  };
}

/**
 * Slices an already-materialized array according to `options`.
 *
 * Still an in-memory slice; Phase 6 replaces the array with a real database
 * query, but the options and the response shape stay exactly as they are so
 * the frontend is unaffected.
 */
export function applyList<T>(items: T[], options: ListOptions): T[] {
  return items.slice(options.offset, options.offset + options.limit);
}