import "../test/isolate";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { ORG_SLUG_MAX, slugCandidate, slugifyOrganization } from "./organizations";

/**
 * Organization slugs (signup plan §5.1/§6).
 *
 * The slug is the one signup field a client could try to influence directly,
 * so its derivation is pinned here as pure behaviour: lowercase, ASCII,
 * dashed, bounded, and never empty. Uniqueness lives at the unique index in
 * the store, not here — this module only produces candidates.
 */

describe("slugifyOrganization", () => {
  it("lowercases and dashes a plain name", () => {
    assert.equal(slugifyOrganization("Acme Corp"), "acme-corp");
  });

  it("collapses punctuation and repeated separators into one dash", () => {
    assert.equal(slugifyOrganization("Acme   Corp!!!"), "acme-corp");
    assert.equal(slugifyOrganization("a -- b"), "a-b");
  });

  it("strips diacritics so the slug stays plain ASCII", () => {
    assert.equal(slugifyOrganization("Café Münchén"), "cafe-munchen");
  });

  it("trims separators from both ends", () => {
    assert.equal(slugifyOrganization("  -- Acme --  "), "acme");
  });

  it("falls back for a name with no usable characters", () => {
    // An empty slug would be a valid-but-unfindable key the unique index could
    // hold exactly one of; `org` is a real, deduplicable candidate instead.
    assert.equal(slugifyOrganization("!!!"), "org");
    assert.equal(slugifyOrganization("——"), "org");
    assert.equal(slugifyOrganization(""), "org");
  });

  it("never exceeds the cap and never ends with a dash", () => {
    const long = slugifyOrganization("ab ".repeat(120));
    assert.ok(long.length <= ORG_SLUG_MAX, `got ${long.length}`);
    assert.equal(long.endsWith("-"), false);

    const allTheWay = slugifyOrganization("a".repeat(300));
    assert.equal(allTheWay.length, ORG_SLUG_MAX);
  });

  it("is deterministic — the same name always yields the same slug", () => {
    assert.equal(slugifyOrganization("Acme Corp"), slugifyOrganization("Acme Corp"));
  });
});

describe("slugCandidate", () => {
  it("returns the base slug for the first attempt", () => {
    assert.equal(slugCandidate("acme", 0), "acme");
  });

  it("appends -2, -3 … for later attempts", () => {
    assert.equal(slugCandidate("acme", 1), "acme-2");
    assert.equal(slugCandidate("acme", 2), "acme-3");
  });

  it("keeps a suffixed candidate within the cap, without a trailing dash", () => {
    const base = "a".repeat(ORG_SLUG_MAX);
    const candidate = slugCandidate(base, 1);

    assert.ok(candidate.length <= ORG_SLUG_MAX, `got ${candidate.length}`);
    assert.equal(candidate.endsWith("-"), false);
    assert.equal(candidate, `${"a".repeat(ORG_SLUG_MAX - 2)}-2`);
  });
});
