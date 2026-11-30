import "../test/isolate";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { ApiError } from "../http/errors";
import { isScalar, safeFilter, sortSpec } from "./safeQuery";

/**
 * The NoSQL-injection guard, tested by the shapes an attacker would send.
 *
 * Every case here comes straight from the migration plan's control list:
 * `{"$ne":null}`, `{"$gt":""}`, `{"$where":"1==1"}`, object-valued ids,
 * `sort=$secret`, and path traversal in a field name. The guard is not wired
 * to a repository yet — these tests pin its behaviour *before* the boundary
 * opens, so Phase 6 cannot inherit a filter that was never checked.
 *
 * Every rejection is a 400, because the shape that fails the guard is a shape
 * a *caller* sent: the API should answer "bad request", not crash.
 */

function assertRejected(action: () => unknown, pattern: RegExp): void {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof ApiError, `expected an ApiError, got ${String(error)}`);
    assert.equal(error.status, 400, `expected 400, got ${error.status}`);
    assert.match(error.message, pattern);
    return true;
  });
}

describe("isScalar", () => {
  it("accepts the values a filter may hold", () => {
    for (const value of ["text", 42, 3.14, true, false, null, new Date(0)]) {
      assert.equal(isScalar(value), true, `${String(value)} should be scalar`);
    }
  });

  it("rejects anything that could carry an operator", () => {
    for (const value of [{}, { $ne: null }, ["a"], undefined, () => {}, new Map()]) {
      assert.equal(isScalar(value), false, `${String(value)} must not be scalar`);
    }
  });
});

describe("safeFilter", () => {
  it("passes plain equality filters through unchanged", () => {
    const since = new Date(0);
    assert.deepEqual(
      safeFilter({ userId: "user-1", count: 3, active: true, note: null, since }),
      { userId: "user-1", count: 3, active: true, note: null, since },
    );
  });

  it("treats an absent value as no constraint rather than an error", () => {
    // Optional filters compose as `safeFilter({ userId: queryString(...) })`,
    // so `undefined` must mean "not supplied" and drop out of the filter.
    assert.deepEqual(safeFilter({ userId: undefined, projectId: "proj-1" }), {
      projectId: "proj-1",
    });
  });

  it("returns an empty filter when nothing was supplied", () => {
    assert.deepEqual(safeFilter({}), {});
  });

  it("rejects an operator object — the $ne shape", () => {
    assertRejected(() => safeFilter({ userId: { $ne: null } }), /scalar/);
  });

  it("rejects an operator object — the $gt shape", () => {
    assertRejected(() => safeFilter({ email: { $gt: "" } }), /scalar/);
  });

  it("rejects an operator object — the $where shape as a value", () => {
    assertRejected(() => safeFilter({ userId: { $where: "1==1" } }), /scalar/);
  });

  it("rejects a $-prefixed field name — the $where shape as a key", () => {
    assertRejected(() => safeFilter({ $where: "1==1" }), /plain field name/);
    assertRejected(() => safeFilter({ $ne: "x" }), /plain field name/);
  });

  it("rejects an object-valued id", () => {
    assertRejected(() => safeFilter({ id: { id: "user-1" } }), /scalar/);
    assertRejected(() => safeFilter({ id: {} }), /scalar/);
  });

  it("rejects an array-valued filter (the $in shape comes from code, not input)", () => {
    assertRejected(() => safeFilter({ id: ["a", "b"] }), /scalar/);
  });

  it("rejects dotted field names — path traversal into nested documents", () => {
    assertRejected(() => safeFilter({ "profile.roles": "admin" }), /plain field name/);
    assertRejected(() => safeFilter({ "a.b.c": 1 }), /plain field name/);
  });

  it("rejects prototype keys", () => {
    // Computed keys: a literal `__proto__: "x"` sets the prototype instead of
    // creating an own property, so it would never reach the guard at all.
    assertRejected(() => safeFilter({ ["__proto__"]: "x" }), /plain field name/);
    assertRejected(() => safeFilter({ constructor: "x" }), /plain field name/);
    assertRejected(() => safeFilter({ prototype: "x" }), /plain field name/);
  });
});

describe("sortSpec", () => {
  const allowed = ["createdAt", "name"];

  it("accepts an allowlisted field with an explicit order", () => {
    assert.deepEqual(sortSpec("name", "desc", allowed), { name: -1 });
    assert.deepEqual(sortSpec("name", "asc", allowed), { name: 1 });
  });

  it("defaults a present field to ascending when the order is absent", () => {
    assert.deepEqual(sortSpec("createdAt", undefined, allowed), { createdAt: 1 });
  });

  it("returns no sort when the field is absent", () => {
    assert.deepEqual(sortSpec(undefined, "desc", allowed), {});
  });

  it("rejects a field outside the allowlist — the sort=$secret shape", () => {
    assertRejected(() => sortSpec("$secret", "asc", allowed), /Sort field must be one of/);
    assertRejected(() => sortSpec("password", "asc", allowed), /Sort field must be one of/);
    assertRejected(() => sortSpec("role", "asc", allowed), /Sort field must be one of/);
  });

  it("rejects dotted and operator field names — path traversal in a sort", () => {
    assertRejected(() => sortSpec("profile.secret", "asc", allowed), /Sort field must be one of/);
    assertRejected(() => sortSpec("password.hash", "asc", allowed), /Sort field must be one of/);
    assertRejected(() => sortSpec({ $ne: "name" }, "asc", allowed), /Sort field must be one of/);
    assertRejected(() => sortSpec(["name"], "asc", allowed), /Sort field must be one of/);
  });

  it("rejects an unknown order, including an object from ?order[$ne]=asc", () => {
    assertRejected(() => sortSpec("name", "sideways", allowed), /Sort order must be/);
    assertRejected(() => sortSpec("name", { $ne: "asc" }, allowed), /Sort order must be/);
    assertRejected(() => sortSpec("name", 1, allowed), /Sort order must be/);
  });

  it("still validates the order when the field is absent", () => {
    // `?order=bogus` alone must not be quietly ignored.
    assertRejected(() => sortSpec(undefined, "sideways", allowed), /Sort order must be/);
  });
});
