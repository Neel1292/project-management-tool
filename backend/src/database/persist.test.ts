import "../test/isolate";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { buildSeed } from "../store/seed";
import { assemble, disassemble } from "./persist";

/**
 * Round-trip fidelity of the `Database` ↔ MongoDB translation.
 *
 * `disassemble` (write path) and `assemble` (read path) must be exact inverses:
 * `assemble(disassemble(db)) === db`. The 232-test suite does deep-equality on
 * API responses, so any field dropped, renamed or type-shifted here would show
 * up as a confusing failure far from the cause. Testing the translation *pure*
 * — without a live database — pins the invariant directly and runs in the
 * default (file-mode) suite with no Mongo dependency.
 *
 * This is the safety net for the consolidation rules: keyed maps folded into
 * parent documents (`credentials` → `users`, …), task comments extracted and
 * reattached in order, and the config singletons stored in `app_config`.
 */
describe("Mongo persistence round-trip", () => {
  it("assemble(disassemble(db)) reproduces the seeded database exactly", () => {
    const { database } = buildSeed();

    const docs = disassemble(database);
    const { database: rehydrated } = assemble((name) => docs.get(name) ?? [], []);

    assert.deepEqual(rehydrated, database);
  });

  it("preserves embedded credential, MFA and security profile per user", () => {
    const { database } = buildSeed();
    const docs = disassemble(database);
    const { database: rehydrated } = assemble((name) => docs.get(name) ?? [], []);

    for (const user of database.users) {
      assert.deepEqual(rehydrated.credentials[user.id], database.credentials[user.id]);
      assert.deepEqual(rehydrated.mfa[user.id], database.mfa[user.id]);
      assert.deepEqual(
        rehydrated.userSecurityProfiles[user.id],
        database.userSecurityProfiles[user.id],
      );
    }
  });

  it("keeps embedded integration workspaces attached to the right project", () => {
    const { database } = buildSeed();
    const docs = disassemble(database);
    const { database: rehydrated } = assemble((name) => docs.get(name) ?? [], []);

    for (const project of database.projects) {
      assert.deepEqual(rehydrated.setupGuides[project.id], database.setupGuides[project.id]);
      assert.deepEqual(rehydrated.projectGit[project.id], database.projectGit[project.id]);
      assert.deepEqual(rehydrated.projectJira[project.id], database.projectJira[project.id]);
      assert.deepEqual(rehydrated.projectMiro[project.id], database.projectMiro[project.id]);
    }
  });

  it("extracts task comments and reattaches them in original order", () => {
    const { database } = buildSeed();
    const docs = disassemble(database);

    // Comments live in their own collection, and the task holds none.
    const commentDocs = docs.get("task_comments") ?? [];
    const tasksWithComments = database.tasks.filter((t) => t.comments.length > 0);
    if (tasksWithComments.length > 0) {
      assert.ok(commentDocs.length > 0, "expected extracted comment documents");
    }
    for (const task of docs.get("tasks") ?? []) {
      assert.deepEqual(task.comments, [], "tasks must not embed comments after extraction");
    }

    const { database: rehydrated } = assemble((name) => docs.get(name) ?? [], []);
    assert.deepEqual(rehydrated.tasks, database.tasks);
  });

  it("round-trips the config singletons (orgSecuritySettings, permissionMatrix, enums)", () => {
    const { database } = buildSeed();
    const docs = disassemble(database);
    const { database: rehydrated } = assemble((name) => docs.get(name) ?? [], []);

    assert.deepEqual(rehydrated.orgSecuritySettings, database.orgSecuritySettings);
    assert.deepEqual(rehydrated.permissionMatrix, database.permissionMatrix);
    assert.deepEqual(rehydrated.enums, database.enums);
    assert.deepEqual(rehydrated.dailySummaryPreview, database.dailySummaryPreview);
    assert.equal(rehydrated.schemaVersion, database.schemaVersion);
    assert.equal(rehydrated.seededAt, database.seededAt);
  });

  it("stores session expiry as a BSON Date for the TTL index, reads back the ISO string", () => {
    const { database } = buildSeed();
    // Give the seed an auth session so the TTL field is exercised.
    database.authSessions = [
      {
        id: "auth-test",
        userId: database.users[0]?.id ?? "user-1",
        tokenHash: "a".repeat(64),
        createdAt: "2026-01-01T00:00:00.000Z",
        lastSeenAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2026-01-01T08:00:00.000Z",
      },
    ];

    const docs = disassemble(database);
    const stored = docs.get("auth_sessions")?.[0];
    assert.ok(stored, "expected a stored session document");
    assert.ok(stored.expiresAt instanceof Date, "TTL field must be a BSON Date");

    const { database: rehydrated } = assemble((name) => docs.get(name) ?? [], []);
    assert.equal(rehydrated.authSessions[0]?.expiresAt, "2026-01-01T08:00:00.000Z");
  });

  it("round-trips organizations and verification tokens (schema v4)", () => {
    // The signup collections were added in schema v4. The seed only ever has
    // them empty, so this test plants real rows — otherwise a translation bug
    // on these two collections would never be exercised.
    const { database } = buildSeed();
    database.organizations = [
      {
        id: "org-1",
        name: "Acme Corp",
        slug: "acme-corp",
        createdBy: database.users[0]?.id ?? "user-1",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    database.emailVerificationTokens = [
      {
        tokenHash: "b".repeat(64),
        userId: database.users[0]?.id ?? "user-1",
        expiresAt: "2026-01-02T00:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        tokenHash: "c".repeat(64),
        userId: database.users[1]?.id ?? "user-2",
        expiresAt: "2026-01-02T00:00:00.000Z",
        usedAt: "2026-01-01T06:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];

    const docs = disassemble(database);

    // The token's `expiresAt` is a TTL field: a BSON Date on the way in, the
    // original ISO string on the way out.
    const tokenDoc = docs.get("email_verification_tokens")?.[0];
    assert.ok(tokenDoc, "expected a stored token document");
    assert.ok(tokenDoc.expiresAt instanceof Date, "TTL field must be a BSON Date");

    const { database: rehydrated } = assemble((name) => docs.get(name) ?? [], []);
    assert.deepEqual(rehydrated.organizations, database.organizations);
    assert.deepEqual(rehydrated.emailVerificationTokens, database.emailVerificationTokens);
    assert.equal(
      rehydrated.emailVerificationTokens[0]?.expiresAt,
      "2026-01-02T00:00:00.000Z",
    );
  });

  it("stores a verification token without inventing an id field", () => {
    // Tokens have no `id` — `tokenHash` is the natural key. `persist.ts` must
    // give them a deterministic content-hash `_id` for Mongo and then *not*
    // leak that `_id` back into the record on read.
    const { database } = buildSeed();
    database.emailVerificationTokens = [
      {
        tokenHash: "d".repeat(64),
        userId: "user-1",
        expiresAt: "2026-01-02T00:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];

    const docs = disassemble(database);
    const stored = docs.get("email_verification_tokens")?.[0];
    assert.ok(stored?._id, "every document needs an _id");

    const { database: rehydrated } = assemble((name) => docs.get(name) ?? [], []);
    const record = rehydrated.emailVerificationTokens[0];
    assert.ok(record);
    assert.equal(Object.hasOwn(record, "id"), false, "never invent an id from _id");
    assert.equal(Object.hasOwn(record, "_id"), false);
  });
});
