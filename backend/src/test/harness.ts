import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import { createApp } from "../app";
import { closeMongo, connectMongo, mongoDbName, requireMongoDb } from "../config/mongo";
import { ensureIndexes } from "../database/bootstrap";
import { resetDatabase, seedIfEmpty } from "../database/seeds/mongo-seed";

/**
 * Test harness.
 *
 * Two things live here, and nothing else in the test tree needs to know about
 * ports, tokens or databases:
 *
 *   `startServer()`  boots the real Express app on a random free port
 *   `server.client()` hands back a small typed HTTP client
 *
 * Booting the *real* app (rather than a test double) is the point: routing,
 * middleware, validation, guards, services and the database are all exercised
 * exactly as they run in production. Only the port and the database *name*
 * differ — `isolate.ts` points every test file at its own throwaway
 * `worksphere_test_*` database.
 */

/* ------------------------------------------------------- known identities -- */

/**
 * The seeded fixtures. Referencing these by constant rather than by literal
 * keeps tests readable and makes a fixture change a single edit here.
 */
export const ADMIN = { email: "riley.chen@worksphere.io", userId: "user-5" };
export const PROJECT_MANAGER = {
  email: "alex.morgan@worksphere.io",
  userId: "user-1",
};
export const TEAM_LEAD = { email: "jordan.lee@worksphere.io", userId: "user-2" };
export const DEVELOPER = { email: "sam.rivera@worksphere.io", userId: "user-3" };

export const SEED_PASSWORD = "TestPassword#2026";

/** A project that exists in the seeded fixtures. */
export const PROJECT_ONE = "proj-1";
export const PROJECT_TWO = "proj-2";

/* ------------------------------------------------------------- the client -- */

export interface Response<T = any> {
  status: number;
  data: T;
}

/**
 * A minimal HTTP client for tests.
 *
 * Deliberately small and readable: `get`/`post`/`patch`/`put`/`delete` return
 * the decoded body and **throw** when the status is not 2xx, so a test reads as
 * a straight line. Use `status()` when the status *is* the thing under test.
 */
export interface TestClient {
  /** Raw call. Never throws. Use when the status code is the assertion. */
  raw<T = any>(method: string, path: string, body?: unknown): Promise<Response<T>>;
  /** Raw call with an explicit token, for multi-actor tests. */
  rawAs<T = any>(
    method: string,
    path: string,
    body: unknown,
    token: string,
  ): Promise<Response<T>>;
  get<T = any>(path: string): Promise<T>;
  post<T = any>(path: string, body?: unknown): Promise<T>;
  patch<T = any>(path: string, body?: unknown): Promise<T>;
  put<T = any>(path: string, body?: unknown): Promise<T>;
  delete<T = any>(path: string): Promise<T>;
  /** Status code only — for "this must be rejected" assertions. */
  status(method: string, path: string, body?: unknown): Promise<number>;
  /** A copy of this client using a different bearer token. */
  withToken(token: string): TestClient;
}

function createClient(baseUrl: string, token: string | null): TestClient {
  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
    overrideToken?: string,
  ): Promise<Response<T>> {
    const headers: Record<string, string> = {};
    const active = overrideToken !== undefined ? overrideToken : token;
    if (active) headers.Authorization = `Bearer ${active}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const response = await fetch(`${baseUrl}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { status: response.status, data: data as T };
  }

  /** Calls and throws unless the status is 2xx. */
  async function expectOk<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const { status, data } = await call<T>(method, path, body);
    if (status < 200 || status >= 300) {
      throw new Error(
        `${method} ${path} → ${status} ${JSON.stringify(data).slice(0, 200)}`,
      );
    }
    return data;
  }

  return {
    raw: (method, path, body) => call(method, path, body),
    rawAs: (method, path, body, overrideToken) =>
      call(method, path, body, overrideToken),
    get: (path) => expectOk("GET", path),
    post: (path, body) => expectOk("POST", path, body ?? {}),
    patch: (path, body) => expectOk("PATCH", path, body ?? {}),
    put: (path, body) => expectOk("PUT", path, body ?? {}),
    delete: (path) => expectOk("DELETE", path),
    status: async (method, path, body) =>
      (await call(method, path, body)).status,
    withToken: (overrideToken) => createClient(baseUrl, overrideToken),
  };
}

/* ----------------------------------------------------------- the server -- */

export interface TestServer {
  /** Base URL, e.g. `http://127.0.0.1:53124`. */
  url: string;
  /** A client already signed in as the admin. */
  client(): TestClient;
  /** A client signed in as a different seeded member. */
  clientFor(email: string): Promise<TestClient>;
  /** A client with no session — for "must be rejected" assertions. */
  anonymous(): TestClient;
  /** Restores the seeded fixtures, so one test cannot leak into the next. */
  reset(): Promise<void>;
  /** Stops the server and drops this file's throwaway database. */
  close(): Promise<void>;
}

/**
 * Boots the real app on an ephemeral port.
 *
 * Port `0` lets the OS pick a free port, so tests never collide with a dev
 * server on 3000/4000 and can run in parallel.
 *
 * The boot mirrors `index.ts` — connect, build indexes, seed when empty —
 * because a test that ran against a differently-prepared database would be
 * testing something production never does.
 */
export async function startServer(): Promise<TestServer> {
  await connectMongo();
  await ensureIndexes();
  await seedIfEmpty();

  const app = createApp();
  const server: Server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });

  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;

  /** Signs in with the password and returns an authenticated client. */
  async function signIn(email: string): Promise<TestClient> {
    const response = await fetch(`${url}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: SEED_PASSWORD }),
    });
    const payload = (await response.json()) as any;

    if (!payload.token) {
      throw new Error(
        `Could not sign in as ${email}: ${JSON.stringify(payload).slice(0, 200)}`,
      );
    }
    return createClient(url, payload.token);
  }

  return {
    url,
    client: () => createClient(url, null),
    async clientFor(email) {
      return signIn(email);
    },
    anonymous: () => createClient(url, null),
    reset() {
      // A full wipe + reseed, so each test starts from the same fixtures no
      // matter what the previous one did.
      return resetDatabase();
    },
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      // Drop this file's throwaway database (guarded: only `worksphere_test_*`
      // names, which is all `isolate.ts` ever creates), then release the pool
      // so the test process's event loop can drain.
      const name = mongoDbName();
      if (name?.startsWith("worksphere_test_")) {
        await requireMongoDb().dropDatabase();
      }
      await closeMongo();
    },
  };
}

/**
 * Convenience wrapper: boots a server, runs the body, always shuts down.
 *
 * ```ts
 *   await withServer(async (server) => {
 *     const projects = await server.client().get("/projects");
 *     ...
 *   });
 * ```
 */
export async function withServer(
  body: (server: TestServer) => Promise<void>,
): Promise<void> {
  const server = await startServer();
  try {
    await body(server);
  } finally {
    await server.close();
  }
}

/** Resets the fixtures before a group of tests so each starts from a known state. */
export async function beforeEach(server: TestServer): Promise<void> {
  await server.reset();
}