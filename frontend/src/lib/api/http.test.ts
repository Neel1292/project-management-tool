// @vitest-environment node
// This file tests the transport, not the DOM: a jsdom `window` would only hide
// bugs in the server-side token path (`getToken` falls back to memory on the
// server, where `sessionStorage` does not exist).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  api,
  attempt,
  completeMfa,
  ensureSession,
  getToken,
  isSignedOut,
  messageOf,
  resetSession,
  resendVerification,
  setToken,
  signIn,
  signOut,
  signUp,
  verifyEmail,
  withSession,
  type SignUpInput,
} from "./http";

/**
 * The HTTP client.
 *
 * This layer decides two things a user would notice if it broke: whether a
 * session exists, and whether a failure is shown as a readable message or an
 * unhandled exception. Both are covered here with `fetch` stubbed, so the tests
 * run in milliseconds and need no server.
 *
 * Read them as the contract the rest of the app relies on:
 *   - `request` throws a typed `ApiError`; `attempt` converts that to `{ error }`.
 *   - A rejected token is dropped and replaced exactly once — never retried in a
 *     loop, and never when there was no token to begin with.
 */

/** One canned HTTP response. */
interface Stubbed {
  status: number;
  body?: unknown;
}

type FetchCall = [input: RequestInfo | URL, init?: RequestInit];

/**
 * Replaces `globalThis.fetch` with a route-aware stub.
 *
 * `routes` maps a path fragment to the responses that path should return, in
 * order; the last one repeats. Matching per route rather than per call keeps
 * tests readable — the client makes requests in sequences a positional stub
 * cannot describe, such as "fail, then bootstrap, then fail again".
 *
 * Every call is recorded, because asserting *which URLs were hit* is the only
 * reliable way to prove a retry happened (or deliberately did not). An unrouted
 * call throws, so a test can never pass by hitting an endpoint nobody stubbed.
 */
function stubFetch(routes: Record<string, Stubbed | Stubbed[]> = {}) {
  const calls: FetchCall[] = [];
  const queues = new Map<string, Stubbed[]>(
    Object.entries(routes).map(([fragment, value]) => [
      fragment,
      Array.isArray(value) ? [...value] : [value],
    ]),
  );

  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push([input, init]);

    const fragment = [...queues.keys()].find((key) => url.includes(key));
    const queue = fragment ? queues.get(fragment)! : [];
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    if (!next) throw new Error(`fetch stub: no response configured for ${url}`);

    const text = next.body === undefined ? "" : JSON.stringify(next.body);
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      text: async () => text,
    } as Response;
  });

  vi.stubGlobal("fetch", mock);
  return { mock, calls };
}

/** The bearer header of a recorded call, or `undefined` when unauthenticated. */
function authHeader(call: FetchCall | undefined): string | undefined {
  const headers = call?.[1]?.headers as Record<string, string> | undefined;
  return headers?.Authorization;
}

/** True when any recorded call went to `fragment`. */
function hit(calls: FetchCall[], fragment: string): boolean {
  return calls.some(([url]) => String(url).includes(fragment));
}

/** How many recorded calls went to `fragment`. */
function countHits(calls: FetchCall[], fragment: string): number {
  return calls.filter(([url]) => String(url).includes(fragment)).length;
}

/** A successful `dev-session` bootstrap response. */
const BOOTSTRAP: Stubbed = {
  status: 200,
  body: {
    user: { id: "user-5" },
    token: "bootstrapped-token",
    expiresAt: "2026-10-14T12:00:00.000Z",
    permissions: { "project.view": true },
  },
};

const PROJECTS = "/projects";

beforeEach(() => {
  // `resetSession` clears both the token and the memoized bootstrap promise, so
  // each test starts signed out and uncached.
  resetSession();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSession();
});

/* ------------------------------------------------------- error handling -- */

describe("messageOf", () => {
  it("uses the message the API sent", () => {
    expect(messageOf(new ApiError(403, "You cannot do that."))).toBe("You cannot do that.");
  });

  it("uses the message of a plain Error", () => {
    expect(messageOf(new Error("network down"))).toBe("network down");
  });

  it("falls back to something a user can act on", () => {
    expect(messageOf("a bare string")).toBe("Something went wrong. Please try again.");
    expect(messageOf(undefined)).toBe("Something went wrong. Please try again.");
  });
});

describe("attempt", () => {
  it("passes a success straight through", async () => {
    await expect(attempt(async () => 42)).resolves.toBe(42);
  });

  it("converts a thrown ApiError into the { error } shape components expect", async () => {
    // Dozens of call sites branch on `"error" in result`, so this shape is a
    // contract rather than a convenience.
    const result = await attempt(async () => {
      throw new ApiError(400, "Name is required.", "validation_error");
    });
    expect(result).toEqual({ error: "Name is required." });
  });

  it("keeps a successful empty value distinguishable from a failure", async () => {
    // `[]` is a valid result; only the presence of `error` signals failure.
    const result = await attempt(async () => []);
    expect("error" in (result as object)).toBe(false);
  });
});

/* --------------------------------------------------------- the token -- */

describe("the bearer token", () => {
  it("is sent once set", async () => {
    setToken("test-token");
    const { calls } = stubFetch({ [PROJECTS]: { status: 200, body: [] } });

    await api.get(PROJECTS);

    expect(authHeader(calls.at(-1))).toBe("Bearer test-token");
  });

  it("is omitted entirely when signed out", async () => {
    const { calls } = stubFetch({ [PROJECTS]: { status: 200, body: [] } });

    await api.get(PROJECTS);

    expect(authHeader(calls.at(-1))).toBeUndefined();
  });

  it("is cleared by setToken(null)", async () => {
    setToken("temporary");
    setToken(null);
    const { calls } = stubFetch({ [PROJECTS]: { status: 200, body: [] } });

    await api.get(PROJECTS);

    expect(authHeader(calls.at(-1))).toBeUndefined();
  });
});

/* ---------------------------------------------------- request plumbing -- */

describe("request", () => {
  it("returns the decoded body on success", async () => {
    stubFetch({ [PROJECTS]: { status: 200, body: [{ id: "proj-1" }] } });
    await expect(api.get(PROJECTS)).resolves.toEqual([{ id: "proj-1" }]);
  });

  it("returns undefined for a 204", async () => {
    stubFetch({ [PROJECTS]: { status: 204 } });
    await expect(api.delete(PROJECTS)).resolves.toBeUndefined();
  });

  it("throws a typed ApiError carrying the server's message and code", async () => {
    stubFetch({
      [PROJECTS]: { status: 400, body: { error: "Name is required.", code: "validation_error" } },
    });

    await expect(api.post(PROJECTS, {})).rejects.toMatchObject({
      name: "ApiError",
      status: 400,
      message: "Name is required.",
      code: "validation_error",
    });
  });

  it("still throws something useful when the body is not JSON", async () => {
    // A proxy returning an HTML error page must not produce a confusing message.
    const { mock } = stubFetch({ [PROJECTS]: { status: 502 } });
    mock.mockResolvedValueOnce({
      ok: false,
      status: 502,
      text: async () => "<html>Bad Gateway</html>",
    } as Response);

    await expect(api.get(PROJECTS)).rejects.toThrow(/Request failed \(502\)/);
  });

  it("sends JSON with the right method and content type", async () => {
    const { calls } = stubFetch({ "/tasks/task-1": { status: 200, body: {} } });

    await api.patch("/tasks/task-1", { status: "done" });

    const [, init] = calls.at(-1)!;
    expect(init?.method).toBe("PATCH");
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(init?.body).toBe(JSON.stringify({ status: "done" }));
  });
});

describe("the transparent 401 retry", () => {
  it("replaces a rejected session and replays the request", async () => {
    // This is the promise the client makes: one expired token must never surface
    // as a broken screen.
    setToken("dead-token");
    const { calls } = stubFetch({
      [PROJECTS]: [
        { status: 401, body: { error: "expired", code: "unauthenticated" } },
        { status: 200, body: [{ id: "proj-1" }] },
      ],
      "dev-session": BOOTSTRAP,
    });

    const projects = await api.get(PROJECTS);

    expect(projects).toEqual([{ id: "proj-1" }]);
    expect(hit(calls, "dev-session")).toBe(true);
    // Replayed with the *new* token, not the dead one.
    expect(authHeader(calls.at(-1))).toBe("Bearer bootstrapped-token");
  });

  it("retries at most once, then surfaces the failure", async () => {
    // An API that keeps answering 401 must not send us into a loop.
    setToken("dead-token");
    const { calls } = stubFetch({
      [PROJECTS]: { status: 401, body: { error: "nope" } },
      "dev-session": BOOTSTRAP,
    });

    await expect(api.get(PROJECTS)).rejects.toThrow(/nope/);

    // Exactly one replay, never a second.
    expect(countHits(calls, PROJECTS)).toBe(2);
    expect(countHits(calls, "dev-session")).toBe(1);
  });

  it("does not retry when there was no session to begin with", async () => {
    // No token means no session expired — retrying would be pointless work.
    const { calls } = stubFetch({ [PROJECTS]: { status: 401, body: { error: "unauthenticated" } } });

    await expect(api.get(PROJECTS)).rejects.toThrow(/unauthenticated/);

    expect(countHits(calls, PROJECTS)).toBe(1);
    expect(hit(calls, "dev-session")).toBe(false);
  });
});

/* ---------------------------------------------------------- the session -- */

describe("ensureSession", () => {
  it("bootstraps once and reuses the result", async () => {
    // One network call for the life of the page: every caller awaits the same
    // memoized promise instead of racing to sign in.
    const { calls } = stubFetch({ "dev-session": BOOTSTRAP });

    await ensureSession();
    await ensureSession();
    await ensureSession();

    expect(countHits(calls, "dev-session")).toBe(1);
  });

  it("shares one in-flight bootstrap between concurrent callers", async () => {
    const { calls } = stubFetch({ "dev-session": BOOTSTRAP });

    await Promise.all([ensureSession(), ensureSession(), ensureSession()]);

    expect(countHits(calls, "dev-session")).toBe(1);
  });

  it("does nothing when a token already exists", async () => {
    setToken("already-have-one");
    const { calls } = stubFetch({ "dev-session": BOOTSTRAP });

    await ensureSession();

    expect(calls.length).toBe(0);
  });

  it("allows a retry after a failed bootstrap", async () => {
    // A failed attempt must not poison the cache with a rejected promise.
    const { calls } = stubFetch({
      "dev-session": [{ status: 500, body: { error: "down" } }, BOOTSTRAP],
    });

    await expect(ensureSession()).rejects.toThrow();
    await expect(ensureSession()).resolves.toBeUndefined();

    expect(countHits(calls, "dev-session")).toBe(2);
  });
});

/* ------------------------------------------------------------- sign-in -- */

describe("signIn", () => {
  const SESSION = {
    mfaRequired: false,
    user: { id: "user-1" },
    token: "issued-token",
    expiresAt: "2026-10-14T12:00:00.000Z",
    permissions: { "project.view": true },
  };

  it("stores the token when no second factor applies", async () => {
    stubFetch({ "/auth/login": { status: 200, body: SESSION } });

    const result = await signIn("alex@worksphere.io", "secret");

    expect(result.mfaRequired).toBe(false);

    // The next request is authenticated without any further setup.
    const after = stubFetch({ [PROJECTS]: { status: 200, body: [] } });
    await api.get(PROJECTS);
    expect(authHeader(after.calls.at(-1))).toBe("Bearer issued-token");
  });

  it("returns a challenge and stores no token when MFA applies", async () => {
    stubFetch({
      "/auth/login": {
        status: 200,
        body: {
          mfaRequired: true,
          challengeToken: "challenge-123",
          expiresAt: "2026-10-14T12:05:00.000Z",
        },
      },
    });

    const result = await signIn("alex@worksphere.io", "secret");

    expect(result.mfaRequired).toBe(true);
    if (result.mfaRequired) {
      expect(result.challengeToken).toBe("challenge-123");
      expect(result.policyBlock).toBeUndefined();
    }

    // Crucially, no session exists: the next request goes out unauthenticated.
    const after = stubFetch({ [PROJECTS]: { status: 200, body: [] } });
    await api.get(PROJECTS);
    expect(authHeader(after.calls.at(-1))).toBeUndefined();
  });

  it("surfaces the policy explanation when a member must enrol first", async () => {
    stubFetch({
      "/auth/login": {
        status: 200,
        body: {
          mfaRequired: true,
          challengeToken: "",
          expiresAt: "",
          policyBlock: "Your organization requires multi-factor authentication.",
        },
      },
    });

    const result = await signIn("alex@worksphere.io", "secret");

    expect(result.mfaRequired).toBe(true);
    if (result.mfaRequired) {
      expect(result.policyBlock).toMatch(/multi-factor/i);
    }
  });

  it("sends the credentials as a JSON body", async () => {
    const { calls } = stubFetch({ "/auth/login": { status: 200, body: SESSION } });

    await signIn("alex@worksphere.io", "secret");

    expect(JSON.parse(String(calls.at(-1)![1]?.body))).toEqual({
      email: "alex@worksphere.io",
      password: "secret",
    });
  });

  it("discards a stale session before attempting a new one", async () => {
    // Otherwise a failed sign-in attempt would leave the previous user signed in.
    setToken("stale-token");
    stubFetch({ "/auth/login": { status: 401, body: { error: "Invalid email or password." } } });

    await expect(signIn("a@b.c", "wrong")).rejects.toThrow(/Invalid email or password/);

    const after = stubFetch({ [PROJECTS]: { status: 200, body: [] } });
    await api.get(PROJECTS);
    expect(authHeader(after.calls.at(-1))).toBeUndefined();
  });
});

describe("completeMfa", () => {
  const VERIFIED = {
    method: "totp",
    user: { id: "user-1" },
    token: "final-token",
    expiresAt: "2026-10-14T12:00:00.000Z",
    permissions: {},
  };

  it("stores the token issued by step two", async () => {
    stubFetch({ "/auth/mfa/verify": { status: 200, body: VERIFIED } });

    const result = await completeMfa("challenge-123", "123456");

    expect(result.method).toBe("totp");

    const after = stubFetch({ [PROJECTS]: { status: 200, body: [] } });
    await api.get(PROJECTS);
    expect(authHeader(after.calls.at(-1))).toBe("Bearer final-token");
  });

  it("reports that a recovery code was used instead of a TOTP code", async () => {
    // The UI shows different guidance for each, so the distinction matters.
    stubFetch({ "/auth/mfa/verify": { status: 200, body: { ...VERIFIED, method: "recovery" } } });

    const result = await completeMfa("challenge-123", "ABCDE-FGHIJ");

    expect(result.method).toBe("recovery");
  });

  it("sends the challenge and code as a JSON body", async () => {
    const { calls } = stubFetch({ "/auth/mfa/verify": { status: 200, body: VERIFIED } });

    await completeMfa("challenge-abc", "654321");

    expect(JSON.parse(String(calls.at(-1)![1]?.body))).toEqual({
      challengeToken: "challenge-abc",
      code: "654321",
    });
  });

  it("rejects a wrong code with the server's message", async () => {
    stubFetch({ "/auth/mfa/verify": { status: 401, body: { error: "That code is not valid." } } });
    await expect(completeMfa("challenge-123", "000000")).rejects.toThrow(/not valid/);
  });

  it("leaves the caller signed out when the code is wrong", async () => {
    stubFetch({ "/auth/mfa/verify": { status: 401, body: { error: "That code is not valid." } } });

    await expect(completeMfa("challenge-123", "000000")).rejects.toThrow();

    const after = stubFetch({ [PROJECTS]: { status: 200, body: [] } });
    await api.get(PROJECTS);
    expect(authHeader(after.calls.at(-1))).toBeUndefined();
  });
});

/* ------------------------------------------------------------ sign-out -- */

describe("signOut", () => {
  it("tells the server and clears the token", async () => {
    setToken("live-token");
    const { mock } = stubFetch({ "/auth/logout": { status: 204 } });

    await signOut();

    expect(mock).toHaveBeenCalledTimes(1);
    const after = stubFetch({ [PROJECTS]: { status: 200, body: [] } });
    await api.get(PROJECTS);
    expect(authHeader(after.calls.at(-1))).toBeUndefined();
  });

  it("clears the local token even when the server call fails", async () => {
    // The user asked to leave. A flaky network must not leave them "signed in".
    setToken("live-token");
    stubFetch({ "/auth/logout": { status: 500, body: { error: "boom" } } });

    await expect(signOut()).rejects.toBeDefined();

    const after = stubFetch({ [PROJECTS]: { status: 200, body: [] } });
    await api.get(PROJECTS);
    expect(authHeader(after.calls.at(-1))).toBeUndefined();
  });

  it("does not call the API when there is nothing to sign out of", async () => {
    const { mock } = stubFetch({ "/auth/logout": { status: 204 } });

    await signOut();

    expect(mock).not.toHaveBeenCalled();
  });

  /*
   * The dev bootstrap (`/auth/dev-session`) mints a session whenever no token is
   * present. These cases pin the reason sign-out sets a dedicated flag: without
   * it, the next protected call would quietly sign the user straight back in and
   * the logout button would appear to do nothing.
   */
  it("does not re-bootstrap a session after signing out", async () => {
    setToken("live-token");
    stubFetch({ "/auth/logout": { status: 204 } });
    await signOut();

    const { calls } = stubFetch({ "dev-session": BOOTSTRAP });

    await expect(ensureSession()).rejects.toThrow(/signed out/i);
    expect(countHits(calls, "dev-session")).toBe(0);
  });

  it("a service call fails instead of minting a session once signed out", async () => {
    setToken("live-token");
    stubFetch({ "/auth/logout": { status: 204 } });
    await signOut();

    const { calls } = stubFetch({
      "dev-session": BOOTSTRAP,
      [PROJECTS]: { status: 200, body: [] },
    });

    // `withSession` is the path a service takes before its own request, so this
    // is where the dev bootstrap would otherwise be reached.
    await expect(withSession(() => api.get(PROJECTS))).rejects.toThrow(
      /signed out/i,
    );
    expect(countHits(calls, "dev-session")).toBe(0);
  });

  it("a successful sign-in lifts the signed-out flag", async () => {
    setToken("live-token");
    stubFetch({ "/auth/logout": { status: 204 } });
    await signOut();
    expect(isSignedOut()).toBe(true);

    stubFetch({
      "/auth/login": {
        status: 200,
        body: {
          mfaRequired: false,
          user: { id: "user-1" },
          token: "issued-token",
          expiresAt: "2026-10-14T12:00:00.000Z",
          permissions: { "project.view": true },
        },
      },
    });
    await signIn("alex@worksphere.io", "secret");

    expect(isSignedOut()).toBe(false);
  });

  it("a failed sign-in does not lift the signed-out flag", async () => {
    setToken("live-token");
    stubFetch({ "/auth/logout": { status: 204 } });
    await signOut();

    stubFetch({
      "/auth/login": { status: 401, body: { error: "bad credentials" } },
    });
    await expect(
      signIn("alex.morgan@worksphere.io", "nope"),
    ).rejects.toBeDefined();

    expect(isSignedOut()).toBe(true);
  });

  it("an expired session stays recoverable after a 401", async () => {
    // The opposite case: a rejected *token* is not a logout, so the bootstrap
    // must remain available or one expiry would strand the user.
    setToken("stale-token");
    stubFetch({
      [PROJECTS]: [
        { status: 401, body: { error: "expired", code: "unauthenticated" } },
        { status: 200, body: [{ id: "proj-1" }] },
      ],
      "dev-session": BOOTSTRAP,
    });

    const projects = await api.get(PROJECTS);

    expect(projects).toEqual([{ id: "proj-1" }]);
    expect(isSignedOut()).toBe(false);
  });
});

/* --------------------------------------------------------------- sign-up -- */

describe("signUp", () => {
  const INPUT: SignUpInput = {
    accountType: "individual",
    name: "Ada Lovelace",
    email: "ada@example.com",
    password: "Str0ng!Passw0rd",
    confirmPassword: "Str0ng!Passw0rd",
    acceptTerms: true,
  };

  it("issues no session and marks the visitor signed out", async () => {
    // Plan test 12: signup must not authenticate anybody — the pending account
    // verifies (Phase 7) and then signs in like everyone else. The signed-out
    // flag is what stops the dev bootstrap from minting a session in between.
    stubFetch({ "/auth/signup": { status: 201, body: { status: "verification_pending" } } });

    const result = await signUp(INPUT);

    expect(result.status).toBe("verification_pending");
    expect(isSignedOut()).toBe(true);

    const after = stubFetch({
      [PROJECTS]: { status: 200, body: [] },
      "dev-session": BOOTSTRAP,
    });
    await expect(ensureSession()).rejects.toThrow(/signed out/i);
    await api.get(PROJECTS);
    expect(authHeader(after.calls.at(-1))).toBeUndefined();
    expect(countHits(after.calls, "dev-session")).toBe(0);
  });

  it("drops a stale token even when one was present", async () => {
    // A signed-in member who signs up a second account must not keep acting as
    // the first one afterwards.
    setToken("stale-token");
    stubFetch({ "/auth/signup": { status: 201, body: { status: "verification_pending" } } });

    await signUp(INPUT);

    const after = stubFetch({ [PROJECTS]: { status: 200, body: [] } });
    await api.get(PROJECTS);
    expect(authHeader(after.calls.at(-1))).toBeUndefined();
  });

  it("sends every field as a JSON body, including the confirm copy", async () => {
    const { calls } = stubFetch({
      "/auth/signup": { status: 201, body: { status: "verification_pending" } },
    });

    await signUp(INPUT);

    expect(JSON.parse(String(calls.at(-1)![1]?.body))).toEqual(INPUT);
  });

  it("surfaces the server's rejection without signing anybody out", async () => {
    // e.g. 409 duplicate email: the visitor is still exactly who they were, so
    // the signed-out flag must not be set — only success ends the session.
    stubFetch({
      "/auth/signup": { status: 409, body: { error: "This email is already registered." } },
    });

    await expect(signUp(INPUT)).rejects.toThrow(/already registered/);
    expect(isSignedOut()).toBe(false);
  });
});

/* --------------------------------------------------- email activation -- */

describe("verifyEmail", () => {
  it("posts the raw token and reports the server's verdict", async () => {
    const { calls } = stubFetch({
      "/auth/verify-email": { status: 200, body: { status: "verified" } },
    });

    await expect(verifyEmail("raw-token")).resolves.toEqual({
      status: "verified",
    });

    const [input, init] = calls.at(-1)!;
    expect(String(input)).toContain("/auth/verify-email");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ token: "raw-token" });
  });

  it("issues no session — activation only flips a server-side flag", async () => {
    // Plan §8: the link consumes nothing that could authenticate anybody.
    // The caller starts signed out (resetSession) and must still be signed
    // out afterwards; a token set here would make `/verify-email` a login.
    stubFetch({
      "/auth/verify-email": { status: 200, body: { status: "verified" } },
    });

    await verifyEmail("raw-token");

    expect(getToken()).toBeNull();
    expect(isSignedOut()).toBe(false); // still just "no session yet"
  });

  it("surfaces the server's single generic rejection as a typed error", async () => {
    // Unknown, expired and already-used links all answer with this one 400;
    // the UI shows it verbatim and must be able to tell it apart (status)
    // from a transport failure, which is not a dead link at all.
    stubFetch({
      "/auth/verify-email": {
        status: 400,
        body: {
          error: "This verification link is invalid or has expired.",
          code: "bad_request",
        },
      },
    });

    await expect(verifyEmail("already-spent")).rejects.toMatchObject({
      name: "ApiError",
      status: 400,
      message: "This verification link is invalid or has expired.",
      code: "bad_request",
    });
  });
});

describe("resendVerification", () => {
  it("posts the address and decodes exactly one constant field", async () => {
    const { calls } = stubFetch({
      "/auth/resend-verification": { status: 200, body: { status: "accepted" } },
    });

    const answer = await resendVerification("ada@example.com");

    // Exact-shape equality: the response carries no "accountFound"-style
    // field for the UI to branch on (plan §5.5 — no enumeration).
    expect(answer).toEqual({ status: "accepted" });
    expect(Object.keys(answer)).toEqual(["status"]);

    const [input, init] = calls.at(-1)!;
    expect(String(input)).toContain("/auth/resend-verification");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ email: "ada@example.com" });
  });

  it("passes the rate-limit answer through for the UI to show", async () => {
    stubFetch({
      "/auth/resend-verification": {
        status: 429,
        body: {
          error: "Too many attempts. Please wait a moment and try again.",
          code: "rate_limited",
        },
      },
    });

    await expect(resendVerification("ada@example.com")).rejects.toMatchObject({
      status: 429,
      code: "rate_limited",
      message: "Too many attempts. Please wait a moment and try again.",
    });
  });
});