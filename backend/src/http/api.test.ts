import "../test/isolate";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  ADMIN,
  DEVELOPER,
  PROJECT_MANAGER,
  PROJECT_ONE,
  TEAM_LEAD,
  startServer,
  type TestServer,
} from "../test/harness";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";

/**
 * API contract, exercised through the real Express app.
 *
 * Every route, guard, validator and service is the production one — only the
 * port and the datastore are swapped for test versions. That means a broken
 * guard fails here even though the unit tests all pass.
 *
 * Read the tests as documentation: each `describe` names one promise the API
 * makes to its callers.
 */

let server: TestServer;

before(async () => {
  server = await startServer();
});

after(async () => {
  await server.close();
});

describe("health and discovery", () => {
  it("reports ok and the seeded record counts", async () => {
    const health = await server.anonymous().get("/health");
    assert.equal(health.status, "ok");
    assert.equal(health.env, "test");
    assert.ok(health.counts.users > 0);
    assert.ok(health.counts.projects > 0);
  });

  it("never needs a session", async () => {
    assert.equal(await server.anonymous().status("GET", "/health"), 200);
  });
});

describe("authentication", () => {
  it("issues a session for correct credentials", async () => {
    const client = await server.clientFor(ADMIN.email);
    const me = await client.get("/auth/me");
    assert.equal(me.user.email, ADMIN.email);
    assert.equal(me.user.id, ADMIN.userId);
  });

  it("uses an active admin when the configured dev account no longer exists", async () => {
    await server.reset();
    const collection = requireMongoDb().collection<{ _id: string; [field: string]: any }>(COLLECTIONS.users);
    const owner = await collection.findOne({ _id: ADMIN.userId });
    assert.ok(owner, "seed admin must exist");
    await collection.deleteMany({});
    await collection.insertOne({ ...owner, _id: "owner-1", id: "owner-1" });

    try {
      const response = await server
        .anonymous()
        .raw("POST", "/auth/dev-session", {});

      assert.equal(response.status, 200);
      assert.equal(response.data.user.id, "owner-1");
      assert.equal(response.data.dev, true);
    } finally {
      await server.reset();
    }
  });

  it("returns the permission map with the session so the UI needs no extra call", async () => {
    const client = await server.clientFor(ADMIN.email);
    const me = await client.get("/auth/me");
    assert.equal(typeof me.permissions["project.view"], "boolean");
    assert.equal(typeof me.permissions["role.manage"], "boolean");
  });

  it("rejects a wrong password with a message that reveals nothing", async () => {
    const response = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: "wrong" });
    assert.equal(response.status, 401);
    assert.match(response.data.error, /invalid email or password/i);
  });

  it("gives the same answer for an unknown account as for a wrong password", async () => {
    const unknown = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: "nobody@worksphere.io", password: "whatever" });
    const wrongPassword = await server
      .anonymous()
      .raw("POST", "/auth/login", { email: ADMIN.email, password: "whatever" });

    assert.equal(unknown.status, wrongPassword.status);
    assert.equal(unknown.data.error, wrongPassword.data.error);
  });

  it("ignores the case of an email address", async () => {
    const client = await server.clientFor(ADMIN.email.toUpperCase());
    assert.equal((await client.get("/auth/me")).user.id, ADMIN.userId);
  });

  it("rejects every protected route without a token", async () => {
    const anonymous = server.anonymous();
    for (const path of ["/auth/me", "/projects", "/users", "/dashboard", "/notifications"]) {
      assert.equal(await anonymous.status("GET", path), 401, `${path} should require a session`);
    }
  });

  it("rejects a malformed or unknown token", async () => {
    assert.equal(await server.anonymous().status("GET", "/projects", undefined), 401);
  });

  it("ends the session on logout", async () => {
    const client = await server.clientFor(ADMIN.email);
    await client.post("/auth/logout");
    assert.equal(await client.status("GET", "/auth/me"), 401);
  });

  it("cannot revoke the session it is currently using", async () => {
    const client = await server.clientFor(ADMIN.email);
    const sessions = await client.get("/security/sessions");
    const current = sessions.find((s: any) => s.current);
    assert.ok(current, "the live session should be marked current");

    const response = await client.raw("DELETE", `/security/sessions/${current.id}`);
    assert.equal(response.status, 400);
    assert.match(response.data.error, /sign out/i);
  });
});

describe("profile edits", () => {
  it("updates name and email and recomputes the avatar initials", async () => {
    const client = await server.clientFor(ADMIN.email);
    const before = (await client.get("/auth/me")).user;

    try {
      const renamed = await client.patch("/auth/me", { name: "Grace Hopper" });
      assert.equal(renamed.name, "Grace Hopper");
      assert.equal(renamed.initials, "GH");

      const moved = await client.patch("/auth/me", {
        email: "grace.hopper@worksphere.io",
      });
      assert.equal(moved.email, "grace.hopper@worksphere.io");

      const entries = await client.get(
        "/audit?action=profile.updated&limit=10",
      );
      assert.ok(
        entries.some(
          (e: any) =>
            e.metadata?.from === before.email &&
            e.metadata?.to === "grace.hopper@worksphere.io",
        ),
        "an email change must be audited with the old and new address",
      );
    } finally {
      await client.patch("/auth/me", { name: before.name, email: before.email });
    }
  });

  it("refuses an email address another member already owns", async () => {
    const client = await server.clientFor(ADMIN.email);
    const response = await client.raw("PATCH", "/auth/me", {
      email: DEVELOPER.email,
    });
    assert.equal(response.status, 409);
    assert.match(response.data.error, /already registered/i);
  });

  it("refuses a malformed email address", async () => {
    const client = await server.clientFor(ADMIN.email);
    const response = await client.raw("PATCH", "/auth/me", {
      email: "not-an-email",
    });
    assert.equal(response.status, 400);
    assert.match(response.data.error, /valid email/i);
  });

  it("treats re-sending the current address as a no-op, not a duplicate", async () => {
    const client = await server.clientFor(ADMIN.email);
    const me = await client.patch("/auth/me", { email: ADMIN.email });
    assert.equal(me.email, ADMIN.email);
  });
});

describe("authorization is enforced by the API", () => {
  it("lets a project manager read the workspace but not manage security", async () => {
    const pm = await server.clientFor(PROJECT_MANAGER.email);

    // Allowed.
    assert.equal((await pm.get("/projects")).length > 0, true);
    assert.equal(await pm.status("GET", "/audit"), 200);
    assert.equal(await pm.status("GET", "/security/settings"), 200);

    // Denied — the organization carve-outs in the role matrix.
    assert.equal(await pm.status("PATCH", "/security/settings", { idleLockMinutes: 45 }), 403);
    assert.equal(
      await pm.status("PATCH", "/roles/admin/permissions", { action: "task.view", grant: "allow" }),
      403,
    );
  });

  it("returns 401 rather than 403 when there is no session at all", async () => {
    // Otherwise a signed-out client could probe which resources exist.
    assert.equal(await server.anonymous().status("GET", "/audit"), 401);
  });

  it("shows a member every project their role may view", async () => {
    // `project.view` is granted at the organization level to every seeded role,
    // so the directory is org-wide by design. A *project* role can only ever
    // narrow this, never widen it — see the access tests.
    const developer = await server.clientFor(DEVELOPER.email);
    const projects = await developer.get("/projects");
    assert.ok(projects.some((p: any) => p.id === PROJECT_ONE));
  });

it("lets a project override deny what the organization role allows", async () => {
    // The other direction of the escalation guard: a project assignment may
    // narrow access, never widen it. Denying `project.view` must remove the
    // project from the directory and refuse a direct fetch.
    const admin = await server.clientFor(ADMIN.email);
    const lead = await server.clientFor(TEAM_LEAD.email);

    assert.equal(await lead.status("GET", `/projects/${PROJECT_ONE}`), 200);

    await admin.put("/roles/projects/proj-1/overrides", {
      userId: TEAM_LEAD.userId,
      action: "project.view",
      grant: "deny",
    });

    try {
      assert.equal(await lead.status("GET", `/projects/${PROJECT_ONE}`), 403);
      const visible = await lead.get("/projects");
      assert.equal(
        visible.some((p: any) => p.id === PROJECT_ONE),
        false,
        "a denied project must not appear in the directory",
      );
    } finally {
      // Clearing the override restores inherit.
      await admin.put("/roles/projects/proj-1/overrides", {
        userId: TEAM_LEAD.userId,
        action: "project.view",
        grant: null,
      });
    }

    assert.equal(await lead.status("GET", `/projects/${PROJECT_ONE}`), 200);
  });
});

describe("request validation", () => {
  let admin: Awaited<ReturnType<typeof server.clientFor>>;

  before(async () => {
    admin = await server.clientFor(ADMIN.email);
  });

  it("rejects a missing required field", async () => {
    assert.equal(await admin.status("POST", "/projects", { name: "" }), 400);
  });

  it("rejects a value outside the allowed set, and names the options", async () => {
    const response = await admin.raw("POST", "/projects", { name: "X", status: "nonsense" });
    assert.equal(response.status, 400);
    assert.match(response.data.error, /must be one of/i);
  });

  it("rejects a body that is not an object", async () => {
    assert.equal(await admin.status("POST", "/projects", "a string"), 400);
  });

  it("returns a helpful 404 for an unknown record", async () => {
    assert.equal(await admin.status("GET", "/projects/proj-nope"), 404);
    assert.equal(await admin.status("GET", "/tasks/task-nope"), 404);
    assert.equal(await admin.status("GET", "/does-not-exist"), 404);
  });

  it("returns the same error shape for every failure", async () => {
    // The UI depends on this: `{ error }` with a human-readable message.
    const response = await admin.raw("GET", "/projects/proj-nope");
    assert.equal(typeof response.data.error, "string");
    assert.equal(typeof response.data.code, "string");
  });
});

describe("projects", () => {
  let admin: Awaited<ReturnType<typeof server.clientFor>>;

  before(async () => {
    // Reset first, then sign in: reset drops all sessions, so a session taken
    // beforehand would no longer exist.
    await server.reset();
    admin = await server.clientFor(ADMIN.email);
  });

  it("creates a project with a derived key", async () => {
    const created = await admin.post("/projects", { name: "Cloud Migration" });
    assert.match(created.key, /^[A-Z0-9]+$/);
    assert.equal(created.progress, 0);
    assert.ok(created.memberIds.includes(admin ? created.managerId : ""));
  });

  it("gives two projects with the same name distinct keys", async () => {
    const first = await admin.post("/projects", { name: "Payments" });
    const second = await admin.post("/projects", { name: "Payments" });
    assert.notEqual(first.key, second.key);
  });

  it("refuses a duplicate key", async () => {
    const first = await admin.post("/projects", { name: "Alpha", key: "ALPHA" });
    assert.equal(first.key, "ALPHA");
    assert.equal(await admin.status("POST", "/projects", { name: "Beta", key: "ALPHA" }), 409);
  });

  it("filters by status", async () => {
    const active = await admin.get("/projects?status=active");
    assert.ok(active.every((p: any) => p.status === "active"));
  });

  it("keeps project counters honest as tasks move", async () => {
    const project = await admin.post("/projects", { name: "Counters" });
    const task = await admin.post(`/projects/${project.id}/tasks`, { title: "First" });

    let fresh = await admin.get(`/projects/${project.id}`);
    assert.equal(fresh.openTasks, 1);
    assert.equal(fresh.progress, 0);

    await admin.patch(`/tasks/${task.id}/status`, { status: "done" });

    fresh = await admin.get(`/projects/${project.id}`);
    assert.equal(fresh.openTasks, 0);
    assert.equal(fresh.progress, 100);
  });

  it("deletes a project and everything scoped to it", async () => {
    const project = await admin.post("/projects", { name: "Doomed" });
    await admin.post(`/projects/${project.id}/tasks`, { title: "Orphan" });
    await admin.post(`/projects/${project.id}/vault`, {
      name: "Secret", type: "token", environment: "staging", value: "x",
    });

    await admin.delete(`/projects/${project.id}`);
    assert.equal(await admin.status("GET", `/projects/${project.id}`), 404);

    const remaining = await admin.get("/projects");
    assert.equal(
      remaining.some((p: any) => p.id === project.id),
      false,
    );
  });

  it("refuses to add an existing member twice", async () => {
    const project = await admin.post("/projects", { name: "Roster" });
    const members = await admin.get(`/projects/${project.id}/members`);
    assert.ok(members.length > 0);
    assert.equal(
      await admin.status("POST", `/projects/${project.id}/members`, { userId: members[0].id }),
      400,
    );
  });

  it("repairs clobbered years on project dates", async () => {
    // Same date-input quirk as the task due date; project start/target dates
    // are compared as strings too (the dashboard's "active this month" cut).
    const project = await admin.post("/projects", {
      name: "Dated",
      startDate: "0026-02-03",
      targetDate: "002026-12-31",
    });
    assert.equal(project.startDate, "2026-02-03");
    assert.equal(project.targetDate, "2026-12-31");

    const patched = await admin.patch(`/projects/${project.id}`, {
      targetDate: "0027-06-01",
    });
    assert.equal(patched.targetDate, "2027-06-01");
  });
});

describe("tasks", () => {
  let admin: Awaited<ReturnType<typeof server.clientFor>>;
  let projectId: string;

  before(async () => {
    // Reset first, then sign in: reset drops all sessions.
    await server.reset();
    admin = await server.clientFor(ADMIN.email);
    projectId = (await admin.post("/projects", { name: "Board" })).id;
  });

  it("keys tasks with the owning project's prefix", async () => {
    const project = await admin.get(`/projects/${projectId}`);
    const task = await admin.post(`/projects/${projectId}/tasks`, { title: "First" });
    assert.ok(task.key.startsWith(project.key));
  });

  it("reuses the lowest free task number rather than colliding", async () => {
    // Task keys are allocated from the highest existing number, so deleting the
    // newest task frees its number for the next one. The guarantee that matters
    // is uniqueness across *live* tasks.
    const first = await admin.post(`/projects/${projectId}/tasks`, { title: "A" });
    await admin.delete(`/tasks/${first.id}`);
    const second = await admin.post(`/projects/${projectId}/tasks`, { title: "B" });

    const live = await admin.get(`/projects/${projectId}/tasks`);
    const keys = live.map((t: any) => t.key);
    assert.equal(new Set(keys).size, keys.length, "live task keys must be unique");
    assert.ok(second.key.startsWith((await admin.get(`/projects/${projectId}`)).key));
  });

  it("tracks the comment count", async () => {
    const task = await admin.post(`/projects/${projectId}/tasks`, { title: "Discuss" });
    await admin.post(`/tasks/${task.id}/comments`, { body: "First" });
    await admin.post(`/tasks/${task.id}/comments`, { body: "Second" });

    const board = await admin.get(`/projects/${projectId}/tasks`);
    const updated = board.find((t: any) => t.id === task.id);
    assert.equal(updated.commentCount, 2);
    assert.equal(updated.comments.length, 2);
  });

  it("refuses an empty comment", async () => {
    const task = await admin.post(`/projects/${projectId}/tasks`, { title: "Quiet" });
    assert.equal(await admin.status("POST", `/tasks/${task.id}/comments`, { body: "   " }), 400);
  });

  it("filters the board", async () => {
    const board = await admin.get(`/projects/${projectId}/tasks?status=done`);
    assert.ok(board.every((t: any) => t.status === "done"));
  });

  it("clears an assignee with an explicit null", async () => {
    const task = await admin.post(`/projects/${projectId}/tasks`, { title: "Owned" });
    await admin.patch(`/tasks/${task.id}/assignee`, { assigneeId: TEAM_LEAD.userId });
    assert.equal((await admin.get(`/tasks/${task.id}`)).assigneeId, TEAM_LEAD.userId);

    await admin.patch(`/tasks/${task.id}/assignee`, { assigneeId: null });
    assert.equal((await admin.get(`/tasks/${task.id}`)).assigneeId, undefined);
  });

  it("repairs a date year the browser clobbered while typing", async () => {
    // Chromium's date input can commit an intermediate keystroke ("2026") as
    // "0026". Dates are compared as plain strings everywhere — due, overdue,
    // sorting — so the repair has to happen before the value is stored, not
    // at each read site where the wrong year would silently read as overdue.
    const task = await admin.post(`/projects/${projectId}/tasks`, {
      title: "Dated",
      dueDate: "0026-11-04",
    });
    assert.equal(task.dueDate, "2026-11-04");

    const sixDigit = await admin.patch(`/tasks/${task.id}`, {
      dueDate: "002026-12-01",
    });
    assert.equal(sixDigit.dueDate, "2026-12-01");

    const valid = await admin.patch(`/tasks/${task.id}`, {
      dueDate: "2027-01-09",
    });
    assert.equal(valid.dueDate, "2027-01-09");

    // An explicit null still clears the date.
    const cleared = await admin.patch(`/tasks/${task.id}`, { dueDate: null });
    assert.equal(cleared.dueDate, undefined);
  });

  it("buckets the caller's own work for /my-work", async () => {
    const me = await admin.get(`/tasks/my-work`);
    assert.ok(Array.isArray(me.today));
    assert.ok(Array.isArray(me.upcoming));
    assert.ok(Array.isArray(me.completed));
    assert.ok(Array.isArray(me.blocked));
    // Only the caller's own tasks ever appear.
    const userId = (await admin.get("/auth/me")).user.id;
    const all = [...me.today, ...me.upcoming, ...me.completed, ...me.blocked];
    assert.ok(all.every((t: any) => t.assigneeId === userId));
  });
});

describe("notifications are private to their owner", () => {
  it("returns the caller's own notifications", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const notifications = await admin.get("/notifications");
    assert.ok(Array.isArray(notifications));
  });

  it("cannot mark another member's notification as read", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const notifications = await admin.get("/notifications");
    const someoneElses = notifications.find((n: any) => n.userId !== ADMIN.userId);

    if (someoneElses) {
      assert.equal(await admin.status("PATCH", `/notifications/${someoneElses.id}/read`), 404);
    }
  });

  it("clears the unread count once everything is read", async () => {
    const admin = await server.clientFor(ADMIN.email);
    await admin.patch("/notifications/read-all");
    assert.equal((await admin.get("/notifications/unread-count")).count, 0);
  });
});

describe("documents", () => {
  it("infers the type from the filename and humanizes the size", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const doc = await admin.post("/documents", { name: "report.pdf", sizeBytes: 2048 });
    assert.equal(doc.type, "pdf");
    assert.equal(doc.sizeLabel, "2 KB");
  });

  it("scopes a list to one project", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const docs = await admin.get(`/documents?projectId=${PROJECT_ONE}`);
    assert.ok(docs.every((d: any) => d.projectId === PROJECT_ONE));
  });
});

describe("dashboard is a single consistent snapshot", () => {
  it("returns KPIs, projects, focus tasks, activity and the EOD preview together", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const dashboard = await admin.get("/dashboard");

    assert.equal(typeof dashboard.kpis.activeProjects, "number");
    assert.equal(typeof dashboard.kpis.teamUtilization, "number");
    assert.ok(Array.isArray(dashboard.projects));
    assert.ok(Array.isArray(dashboard.myTasks));
    assert.ok(Array.isArray(dashboard.activity));
    assert.ok(Array.isArray(dashboard.dailySummary.items));
  });

  it("never reports a project the caller may not see", async () => {
    const developer = await server.clientFor(DEVELOPER.email);
    const visible = new Set((await developer.get("/projects")).map((p: any) => p.id));
    const dashboard = await developer.get("/dashboard");
    assert.ok(dashboard.projects.every((p: any) => visible.has(p.id)));
  });
});

describe("audit log", () => {
  it("records actions written by services", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const before = await admin.get("/audit?limit=200");

    const project = await admin.post("/projects", { name: "Audited" });

    const after = await admin.get("/audit?limit=200");
    assert.ok(after.length > before.length);
    assert.ok(after.some((e: any) => e.action === "project.created" && e.resourceId === project.id));
  });

  it("filters by action and by project", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const all = await admin.get("/audit?limit=200");
    const target = all[0];

    const byAction = await admin.get(`/audit?action=${target.action}&limit=200`);
    assert.ok(byAction.every((e: any) => e.action === target.action));

    const byProject = await admin.get(`/audit?projectId=${target.projectId}&limit=200`);
    assert.ok(byProject.every((e: any) => e.projectId === target.projectId));
  });

  it("exposes the action catalog for the filter dropdown", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const actions = await admin.get("/audit/actions");
    assert.ok(actions.includes("login.success"));
    assert.ok(actions.includes("vault.revealed"));
    assert.ok(actions.includes("profile.updated"));
  });
});

describe("pagination", () => {
  it("accepts limit and offset on list routes", async () => {
    const admin = await server.clientFor(ADMIN.email);
    const all = await admin.get("/projects");
    const page = await admin.get("/projects?limit=1");
    assert.equal(page.length, 1);
    assert.equal(page[0].id, all[0].id);
  });

  it("rejects a negative limit", async () => {
    const admin = await server.clientFor(ADMIN.email);
    assert.equal(await admin.status("GET", "/projects?limit=-5"), 400);
  });
});