import { config } from "../config";

/**
 * API smoke test.
 *
 *   npm run smoke
 *
 * Exercises the whole Phase 21 surface against a running server and asserts
 * status codes, permission enforcement and cross-cutting invariants (audit
 * writes, project counter refresh, vault secrecy). It is deliberately
 * dependency-free so it runs before Phase 23 introduces a test runner, and it
 * doubles as executable documentation of the API contract.
 *
 * Uses the admin account for the full sweep plus the project manager to prove
 * least-privilege behaviour. If `SEED_PASSWORD` is empty, password login is
 * disabled and the script falls back to the dev-session bootstrap.
 */

const base = `http://localhost:${config.port}/api`;

const ACCOUNTS = {
  admin: "riley.chen@worksphere.io",
  projectManager: "alex.morgan@worksphere.io",
};

let passed = 0;
const failures: string[] = [];
let token = "";
let memberToken = "";

function record(ok: boolean, label: string, detail = ""): void {
  if (ok) {
    passed += 1;
    return;
  }
  failures.push(detail ? `${label} — ${detail}` : label);
}

async function call(
  method: string,
  path: string,
  body?: unknown,
  options: { token?: string | null; expect?: number } = {},
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = {};
  const useToken = options.token === undefined ? token : options.token;
  if (useToken) headers.Authorization = `Bearer ${useToken}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (options.expect !== undefined && response.status !== options.expect) {
    record(
      false,
      `${method} ${path}`,
      `expected ${options.expect}, got ${response.status} ${JSON.stringify(data).slice(0, 160)}`,
    );
  }

  return { status: response.status, data };
}

async function section(title: string, run: () => Promise<void>): Promise<void> {
  process.stdout.write(`\n-- ${title}\n`);
  try {
    await run();
  } catch (error) {
    record(false, `${title} threw`, String(error));
  }
}

async function main(): Promise<void> {
  await section("health", async () => {
    const { data } = await call("GET", "/health", undefined, { token: null, expect: 200 });
    record(data?.status === "ok", "health reports ok", JSON.stringify(data));
  });

  await section("auth", async () => {
    const password = config.seedPassword;
    const login = await call("POST", "/auth/login", {
      email: ACCOUNTS.admin,
      password,
    });

    if (login.status === 401) {
      record(
        password.length === 0,
        "password login is disabled because SEED_PASSWORD is empty",
        "set SEED_PASSWORD in backend/.env to exercise password login",
      );
      const dev = await call("POST", "/auth/dev-session", undefined, { expect: 200 });
      token = dev.data.token;
      record(
        dev.data.user?.orgRole === "admin",
        "dev session defaults to the configured admin",
        dev.data.user?.orgRole,
      );
    } else {
      token = login.data.token;
      record(typeof token === "string" && token.length > 20, "login issues a token");
      record(login.data.user?.orgRole === "admin", "admin login resolves to an admin");
      record(
        login.data.permissions?.["role.manage"] === true,
        "login returns the permission map",
      );
    }

    await call("GET", "/auth/me", undefined, { expect: 200 });
    await call("GET", "/auth/permissions", undefined, { expect: 200 });

    const wrong = await call("POST", "/auth/login", {
      email: ACCOUNTS.admin,
      password: "definitely-not-the-password",
    });
    record(
      wrong.status === 401 &&
        (wrong.data?.error ?? "").toLowerCase().includes("invalid"),
      "bad password returns a uniform 401",
      JSON.stringify(wrong.data),
    );
  });

  await section("auth enforcement", async () => {
    await call("GET", "/projects", undefined, { token: null, expect: 401 });
    await call("GET", "/projects", undefined, { token: "not-a-real-token", expect: 401 });
    await call("GET", "/does-not-exist", undefined, { expect: 404 });
  });

  /**
   * Least privilege.
   *
   * The seeded project manager has almost every permission *except* role
   * management and security policy -- the exact carve-outs the role matrix
   * encodes. Asserting both the allow and the deny proves the matrix is being
   * consulted rather than the role name being pattern-matched.
   */
  await section("least privilege (project manager)", async () => {
    const login = await call("POST", "/auth/login", {
      email: ACCOUNTS.projectManager,
      password: config.seedPassword,
    });
    memberToken = login.status === 200 ? login.data.token : "";
    if (!memberToken) {
      record(false, "project manager login", `status ${login.status}`);
      return;
    }

    // Allowed.
    await call("GET", "/projects", undefined, { token: memberToken, expect: 200 });
    await call("GET", "/projects/proj-1/vault", undefined, { token: memberToken, expect: 200 });
    await call("GET", "/audit", undefined, { token: memberToken, expect: 200 });
    await call("GET", "/security/settings", undefined, { token: memberToken, expect: 200 });

    // Denied -- organization carve-outs.
    await call("PATCH", "/security/settings", { idleLockMinutes: 45 }, {
      token: memberToken,
      expect: 403,
    });
    await call("PATCH", "/roles/admin/permissions", { action: "task.view", grant: "allow" }, {
      token: memberToken,
      expect: 403,
    });
  });

  await section("reads", async () => {
    const paths = [
      "/users",
      "/dashboard",
      "/projects",
      "/projects?status=active",
      "/projects/proj-1",
      "/projects/proj-1/members",
      "/projects/proj-1/activity",
      "/projects/proj-1/setup-guide",
      "/projects/proj-1/tasks",
      "/projects/proj-1/tasks?status=todo",
      "/projects/proj-1/vault",
      "/projects/proj-1/announcements",
      "/projects/proj-1/integrations/git",
      "/projects/proj-1/integrations/git/github",
      "/projects/proj-1/integrations/jira",
      "/projects/proj-1/integrations/jira/issues",
      "/projects/proj-1/integrations/miro",
      "/documents",
      "/documents?scope=organization",
      "/announcements",
      "/integrations/catalog",
      "/integrations/connections",
      "/integrations/jira/remote-projects",
      "/integrations/miro/available-boards",
      "/roles",
      "/roles/groups",
      "/roles/labels",
      "/roles/matrix",
      "/roles/projects/proj-1",
      "/audit",
      "/audit/actions",
      "/security/settings",
      "/security/posture",
      "/security/sessions",
      "/security/accounts",
      "/security/profile",
      "/notifications",
      "/notifications/unread-count",
      "/daily-summary",
      "/tasks/my-work",
    ];

    for (const path of paths) {
      await call("GET", path, undefined, { expect: 200 });
    }
  });

  await section("validation", async () => {
    await call("POST", "/projects", { name: "" }, { expect: 400 });
    await call("POST", "/projects", { name: "X", status: "nonsense" }, { expect: 400 });
    await call("PATCH", "/roles/admin/permissions", { action: "task.view", grant: "deny" }, {
      expect: 409,
    });
    await call("GET", "/projects/proj-does-not-exist", undefined, { expect: 404 });
    await call("GET", "/tasks/task-does-not-exist", undefined, { expect: 404 });
  });

  let projectId = "";
  let taskId = "";
  let vaultId = "";

  await section("project + task lifecycle", async () => {
    const created = await call(
      "POST",
      "/projects",
      { name: "Smoke Test Project", description: "created by the smoke test" },
      { expect: 201 },
    );
    projectId = created.data.id;
    record(
      typeof created.data.key === "string" && created.data.key.length > 0,
      "project key is derived",
    );
    record(created.data.progress === 0, "new project starts at 0% progress");

    const task = await call(
      "POST",
      `/projects/${projectId}/tasks`,
      { title: "Smoke task", priority: "high" },
      { expect: 201 },
    );
    taskId = task.data.id;
    record(
      typeof task.data.key === "string" && task.data.key.startsWith(created.data.key),
      "task key uses the project key prefix",
      task.data.key,
    );

    await call("PATCH", `/tasks/${taskId}/status`, { status: "in_progress" }, { expect: 200 });
    await call("PATCH", `/tasks/${taskId}/assignee`, { assigneeId: "user-1" }, { expect: 200 });
    await call("POST", `/tasks/${taskId}/comments`, { body: "Smoke comment" }, { expect: 201 });

    const board = await call("GET", `/projects/${projectId}/tasks`, undefined, { expect: 200 });
    const updated = board.data.find((entry: any) => entry.id === taskId);
    record(
      updated?.commentCount === 1,
      "comment count is maintained",
      String(updated?.commentCount),
    );
    record(updated?.assigneeId === "user-1", "assignment is persisted");
  });

  await section("project counters refresh", async () => {
    const project = await call("GET", `/projects/${projectId}`, undefined, { expect: 200 });
    record(
      project.data.openTasks === 1,
      "openTasks reflects the new task",
      String(project.data.openTasks),
    );
    record(project.data.progress === 0, "progress stays 0% while nothing is done");

    await call("PATCH", `/tasks/${taskId}/status`, { status: "done" }, { expect: 200 });
    const done = await call("GET", `/projects/${projectId}`, undefined, { expect: 200 });
    record(done.data.openTasks === 0, "openTasks drops when the task is done");
    record(done.data.progress === 100, "progress becomes 100%", String(done.data.progress));
  });

  await section("vault", async () => {
    const created = await call(
      "POST",
      `/projects/${projectId}/vault`,
      {
        name: "Smoke Secret",
        type: "token",
        environment: "staging",
        value: "smoke-token-value",
      },
      { expect: 201 },
    );
    vaultId = created.data.id;

    record(
      !("value" in created.data),
      "vault create response omits the secret value",
      JSON.stringify(created.data),
    );

    const list = await call("GET", `/projects/${projectId}/vault`, undefined, { expect: 200 });
    record(
      list.data.every((item: any) => !("value" in item)),
      "vault list is metadata only",
    );

    const revealed = await call(
      "POST",
      `/projects/${projectId}/vault/reveal`,
      { vaultId },
      { expect: 200 },
    );
    record(revealed.data.value === "smoke-token-value", "reveal returns the stored value");

    const rotated = await call(
      "POST",
      `/projects/${projectId}/vault/rotate`,
      { vaultId },
      { expect: 200 },
    );
    record(rotated.data.id === vaultId, "rotate returns the item");

    const afterRotate = await call(
      "POST",
      `/projects/${projectId}/vault/reveal`,
      { vaultId },
      { expect: 200 },
    );
    record(
      afterRotate.data.value !== "smoke-token-value",
      "rotation invalidates the old value",
      afterRotate.data.value,
    );

    const audit = await call("GET", "/audit?action=vault.revealed&limit=200", undefined, {
      expect: 200,
    });
    record(audit.data.length > 0, "reveal is audited");
    record(
      !JSON.stringify(audit.data).includes("smoke-token-value"),
      "audit log never contains the secret value",
    );
  });

  await section("documents", async () => {
    const created = await call(
      "POST",
      "/documents",
      { projectId, name: "smoke-report.pdf", sizeBytes: 2048 },
      { expect: 201 },
    );
    record(created.data.type === "pdf", "type is inferred from the filename", created.data.type);
    record(created.data.sizeLabel === "2 KB", "size is humanized", created.data.sizeLabel);

    await call("PATCH", `/documents/${created.data.id}`, { pinned: true }, { expect: 200 });
    await call("DELETE", `/documents/${created.data.id}`, undefined, { expect: 204 });
  });

  await section("announcements", async () => {
    const created = await call(
      "POST",
      `/projects/${projectId}/announcements`,
      { title: "Smoke notice", content: "hello", audience: "project" },
      { expect: 201 },
    );
    record(created.data.projectId === projectId, "project announcement is scoped");

    await call("PATCH", `/announcements/${created.data.id}`, { pinned: true }, { expect: 200 });
    await call("DELETE", `/announcements/${created.data.id}`, undefined, { expect: 204 });
  });

  await section("roles", async () => {
    await call("PUT", "/roles/projects/proj-1", { userId: "user-5", roleId: "viewer" }, {
      expect: 200,
    });
    await call("PUT", "/roles/projects/proj-1", { userId: "user-5", roleId: "admin" }, {
      expect: 200,
    });
    await call(
      "PUT",
      "/roles/projects/proj-1/overrides",
      { userId: "user-5", action: "vault.reveal", grant: "deny" },
      { expect: 200 },
    );

    const explained = await call(
      "GET",
      "/roles/projects/proj-1/user-5/explain?action=vault.reveal",
      undefined,
      { expect: 200 },
    );
    record(
      explained.data.effective === "deny" && explained.data.source === "override",
      "override wins over the role template",
      JSON.stringify(explained.data),
    );

    await call(
      "PUT",
      "/roles/projects/proj-1/overrides",
      { userId: "user-5", action: "vault.reveal", grant: null },
      { expect: 200 },
    );

    const cleared = await call(
      "GET",
      "/roles/projects/proj-1/user-5/explain?action=vault.reveal",
      undefined,
      { expect: 200 },
    );
    record(
      cleared.data.source !== "override",
      "clearing an override restores inherit",
      JSON.stringify(cleared.data),
    );
  });

  await section("integrations", async () => {
    const connected = await call("POST", "/integrations/connections/gitlab", {}, { expect: 200 });
    record(connected.data.status === "connected", "global connect sets status");
    record(connected.data.isMock === true, "connection is flagged as mock");

    const repo = await call(
      "POST",
      `/projects/${projectId}/integrations/git/gitlab/repository`,
      { fullName: "worksphere/smoke" },
      { expect: 201 },
    );
    record(repo.data.repository?.fullName === "worksphere/smoke", "repo link is stored");

    const branch = await call(
      "POST",
      `/projects/${projectId}/integrations/git/gitlab/branches`,
      { name: "feature/smoke" },
      { expect: 201 },
    );
    record(branch.data.name === "feature/smoke", "branch is created");

    const pull = await call(
      "POST",
      `/projects/${projectId}/integrations/git/gitlab/pull-requests`,
      { title: "Smoke PR", sourceBranch: "feature/smoke" },
      { expect: 201 },
    );
    record(typeof pull.data.number === "number", "pull request gets a number");

    await call("POST", `/projects/${projectId}/integrations/git/gitlab/sync`, undefined, {
      expect: 200,
    });
    await call("DELETE", `/projects/${projectId}/integrations/git/gitlab/repository`, undefined, {
      expect: 200,
    });
    await call("DELETE", "/integrations/connections/gitlab", undefined, { expect: 200 });
  });

  await section("daily summary", async () => {
    const today = await call("GET", "/daily-summary", undefined, { expect: 200 });
    record(typeof today.data.report?.date === "string", "report has a date");
    record(Array.isArray(today.data.tasks), "report carries the caller's tasks");

    await call("PUT", "/daily-summary/notes", { notes: "smoke notes" }, { expect: 200 });
    await call("POST", "/daily-summary/generate", undefined, { expect: 200 });
    const after = await call("GET", "/daily-summary", undefined, { expect: 200 });
    record(after.data.report.notes === "smoke notes", "notes persist");
    record(
      after.data.report.aiIsMock === true,
      "generated summary stays flagged as a mock",
    );
  });

  await section("notifications", async () => {
    const list = await call("GET", "/notifications", undefined, { expect: 200 });
    record(Array.isArray(list.data), "notifications return an array");
    if (list.data.length > 0) {
      await call("PATCH", `/notifications/${list.data[0].id}/read`, undefined, { expect: 200 });
    }
    await call("PATCH", "/notifications/read-all", undefined, { expect: 200 });
    const count = await call("GET", "/notifications/unread-count", undefined, { expect: 200 });
    record(count.data.count === 0, "unread count clears after read-all");
  });

  await section("security", async () => {
    await call(
      "PATCH",
      "/security/settings",
      { sessionTimeoutMinutes: 600, maxSessionsPerUser: 4 },
      { expect: 200 },
    );
    const invalid = await call("PATCH", "/security/settings", { passwordMinLength: 4 }, {
      expect: 400,
    });
    record(!!invalid.data.error, "weak policy values are rejected");

    const sessions = await call("GET", "/security/sessions", undefined, { expect: 200 });
    record(sessions.data.length > 0, "the live session is listed");
    record(sessions.data[0].current === true, "the requesting session is marked current");

    const current = sessions.data[0].id;
    const revokeCurrent = await call("DELETE", `/security/sessions/${current}`, undefined, {
      expect: 400,
    });
    record(
      (revokeCurrent.data.error ?? "").includes("sign out"),
      "cannot revoke the current session in place",
      revokeCurrent.data.error,
    );
  });

  await section("cleanup", async () => {
    await call("DELETE", `/projects/${projectId}`, undefined, { expect: 204 });
    await call("GET", `/projects/${projectId}`, undefined, { expect: 404 });
  });

  await section("logout", async () => {
    await call("POST", "/auth/logout", undefined, { expect: 204 });
    await call("GET", "/auth/me", undefined, { expect: 401 });
  });

  process.stdout.write(`\n${"-".repeat(60)}\n`);
  if (failures.length === 0) {
    process.stdout.write(`smoke passed - ${passed} checks\n\n`);
    return;
  }

  process.stdout.write(`smoke failed - ${passed} passed, ${failures.length} failed\n`);
  for (const failure of failures) process.stdout.write(`  - ${failure}\n`);
  process.stdout.write("\n");
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});