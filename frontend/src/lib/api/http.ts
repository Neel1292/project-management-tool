/**
 * HTTP client for the WorkSphere API.
 *
 * Phase 21 replaces the in-memory mock services with these calls. The service
 * modules in `lib/services` keep their original signatures, so pages and
 * components are unchanged — only the transport underneath them changed.
 *
 * Responsibilities kept deliberately narrow: URL building, the bearer token,
 * JSON decoding, and turning a non-2xx response into a typed error. No domain
 * knowledge lives here.
 */

const BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "http://localhost:4000/api";

/**
 * The token lives in `sessionStorage`, not `localStorage`, so it disappears when
 * the tab closes. Note this is still JavaScript-readable and therefore
 * XSS-exposed; the durable fix is an httpOnly cookie, which is Phase 24 work
 * alongside deployment.
 */
const TOKEN_KEY = "worksphere.token";

/**
 * Marks a deliberate sign-out.
 *
 * Without this, logout is cosmetic in development. `ensureSession` transparently
 * bootstraps a session through `/auth/dev-session` whenever no token exists, so
 * the moment a signed-out user opened any protected route the API would mint
 * them a fresh session and they would appear signed in again — the logout button
 * would look like it did nothing.
 *
 * The flag is what makes "I want to be signed out" distinguishable from "I have
 * no session yet". It lives in `sessionStorage` alongside the token, plus a
 * module-level mirror so the server-side path behaves identically.
 */
const SIGNED_OUT_KEY = "worksphere.signedOut";

let signedOut = false;

/**
 * Server-side token.
 *
 * Pages are server components, so most API calls run where `window` does not
 * exist and `sessionStorage` is unreachable. `memoryToken` carries the token for
 * that process; in the browser `sessionStorage` stays the source of truth and
 * this is only a mirror.
 */
let memoryToken: string | null = null;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code = "error") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/**
 * A transport-level failure — the request never reached the API.
 *
 * `status: 0` marks it distinctly from a real HTTP response, because "the server
 * answered with an error" and "there was no server" call for completely
 * different responses from a caller.
 */
export class ApiNetworkError extends ApiError {
  readonly cause: unknown;

  constructor(message: string, cause: unknown) {
    super(0, message, "network_error");
    this.name = "ApiNetworkError";
    this.cause = cause;
  }
}

export function getToken(): string | null {
  if (typeof window === "undefined") return memoryToken;
  return window.sessionStorage.getItem(TOKEN_KEY) ?? memoryToken;
}

export function setToken(token: string | null): void {
  memoryToken = token;
  if (typeof window === "undefined") return;
  if (token === null) window.sessionStorage.removeItem(TOKEN_KEY);
  else window.sessionStorage.setItem(TOKEN_KEY, token);
}

/** True once the user has asked to be signed out. */
export function isSignedOut(): boolean {
  if (typeof window === "undefined") return signedOut;
  return signedOut || window.sessionStorage.getItem(SIGNED_OUT_KEY) === "1";
}

function markSignedOut(): void {
  signedOut = true;
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(SIGNED_OUT_KEY, "1");
}

function clearSignedOut(): void {
  signedOut = false;
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(SIGNED_OUT_KEY);
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

async function send(path: string, options: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  /**
   * Transport failures are translated into `ApiNetworkError` here, at the single
   * choke point every request passes through.
   *
   * Without this, a stopped backend (or a wrong `NEXT_PUBLIC_API_URL`) rejected
   * the connection and `fetch` threw a raw `TypeError: fetch failed` /
   * `AggregateError`. Because server components call this during SSR, that
   * escaped as an unhandled runtime error with a stack trace instead of the
   * `{ error }` shape the UI already knows how to render.
   */
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
      cache: "no-store",
    });
  } catch (error) {
    // An abort is a caller decision, not a failure — let it propagate untouched
    // so `AbortSignal` handling in components keeps working.
    if (error instanceof DOMException && error.name === "AbortError") throw error;

    // Next.js signals "render this route dynamically" by throwing from `fetch`
    // with a `digest`. That is framework control flow, not a transport failure,
    // so it must pass through untouched — converting it would break static/dynamic
    // detection and fail the build with a misleading prerender error.
    const digest = (error as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("DYNAMIC_SERVER_USAGE")) {
      throw error;
    }

    throw new ApiNetworkError(
      `Cannot reach the WorkSphere API at ${BASE_URL}. ` +
        "Start it with `npm run dev` in backend/, or set NEXT_PUBLIC_API_URL to the right host.",
      error,
    );
  }

  // A rejected session must not be reused: clear the token *and* the memoized
  // bootstrap so the next call transparently establishes a fresh one. Without
  // this, a single expiry (or a `data:reset` against the API) would wedge the
  // whole app on a dead token.
  //
  // Only when we actually presented a token. A 401 *without* one is a rejected
  // credential on `/auth/login`, not a stale session — resetting there would
  // clear the deliberate sign-out flag and quietly re-enable the dev bootstrap.
  if (response.status === 401 && token) resetSession();

  return response;
}

async function decode<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const error = payload as { error?: string; code?: string } | null;
    throw new ApiError(
      response.status,
      error?.error ?? `Request failed (${response.status}).`,
      error?.code,
    );
  }

  return payload as T;
}

/**
 * Performs a request and returns the decoded body. Throws `ApiError`.
 *
 * A single transparent retry on 401. That is safe because the API rejects an
 * unauthenticated request in middleware *before* any handler runs, so a 401
 * means the request never took effect — re-authenticating and replaying it
 * cannot duplicate a write. Without this, one session expiry would surface as a
 * broken screen instead of a silent re-authentication.
 */
export async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  // Capture before sending: `send` clears the token on a 401 so the next call
  // bootstraps afresh, which would otherwise mask the "we had a session that
  // went stale" case this retry exists for.
  const hadToken = getToken() !== null;
  const response = await send(path, options);

  if (response.status === 401 && hadToken) {
    await ensureSession();
    return decode<T>(await send(path, options));
  }

  return decode<T>(response);
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) =>
    request<T>(path, signal ? { signal } : {}),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: "PATCH", body }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: "PUT", body }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};

/**
 * Runs `operation` and converts a failure into the `{ error }` result shape the
 * Phase 1–20 components already handle.
 *
 * Several services historically returned `{ error: string }` instead of
 * throwing, and dozens of call sites branch on `"error" in result`. Keeping that
 * contract at the service boundary means those components need no changes.
 */
export async function attempt<T>(operation: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await operation();
  } catch (error) {
    return { error: messageOf(error) };
  }
}

export function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

/* ------------------------------------------------------------- session -- */

let session: Promise<void> | null = null;

export interface SessionInfo {
  user: import("@/lib/types").User;
  token: string;
  expiresAt: string;
  permissions: Record<string, boolean>;
}

/**
 * What step 1 of sign-in can return.
 *
 * Phase 22 made sign-in two-step: once a second factor applies, the password
 * alone no longer returns a session. The UI branches on `mfaRequired`.
 */
export type LoginResult =
  | (SessionInfo & { mfaRequired: false })
  | {
      mfaRequired: true;
      /** Echo this back to `/auth/mfa/verify`. */
      challengeToken: string;
      expiresAt: string;
      /** Present when the policy requires MFA but this member has not enrolled. */
      policyBlock?: string;
    };

/**
 * Guarantees a bearer token exists before the first request.
 *
 * Until an identity provider exists, the app bootstraps a session through the
 * API's dev-only `dev-session` endpoint. That endpoint refuses to run in
 * production, so this path fails closed outside local development rather than
 * silently inventing an identity.
 */
export function ensureSession(): Promise<void> {
  if (getToken()) return Promise.resolve();
  if (session) return session;

  // A deliberate sign-out outranks the dev bootstrap. Re-issuing a session here
  // would undo the logout the user just asked for.
  if (isSignedOut()) {
    return Promise.reject(
      new ApiError(401, "You are signed out. Sign in to continue.", "signed_out"),
    );
  }

  session = request<SessionInfo>("/auth/dev-session", { method: "POST", body: {} })
    .then((info) => {
      setToken(info.token);
    })
    .catch((error) => {
      session = null;
      throw error;
    });

  return session;
}

/** Signs in with real credentials and stores the resulting token. */
export async function signIn(email: string, password: string): Promise<LoginResult> {
  // Any existing session must be discarded first: the response may be a
  // challenge rather than a token, and we must not leave a stale one behind.
  setToken(null);

  // Only a *successful* sign-in lifts the signed-out flag, so a failed attempt
  // does not silently re-enable the dev bootstrap.
  const result = await request<LoginResult>("/auth/login", {
    method: "POST",
    body: { email, password },
  });

  clearSignedOut();

  if (!result.mfaRequired) setToken(result.token);
  return result;
}

/**
 * Step 2: exchange a challenge for a session.
 *
 * `code` accepts either a 6-digit authenticator code or a recovery code — the
 * form has one field for both.
 */
export async function completeMfa(
  challengeToken: string,
  code: string,
): Promise<SessionInfo & { method: "totp" | "recovery" }> {
  const result = await request<SessionInfo & { method: "totp" | "recovery" }>(
    "/auth/mfa/verify",
    { method: "POST", body: { challengeToken, code } },
  );
  setToken(result.token);
  return result;
}

/* -------------------------------------------------------------- signup -- */

/** What `POST /auth/signup` accepts. Every field is re-read server-side. */
export interface SignUpInput {
  accountType: import("@/lib/types").AccountType;
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  acceptTerms: boolean;
  /** Organization accounts only. */
  organizationName?: string;
  /**
   * Organization accounts only. The server intersects this with its own
   * senior allowlist, so a payload claiming anything else is rejected there.
   */
  role?: "admin" | "project_manager";
}

/** Signup never issues a session — the account starts pending verification. */
export interface SignUpResult {
  status: "verification_pending";
}

/**
 * Creates an account and deliberately leaves nobody signed in.
 *
 * Any existing token is dropped and the signed-out flag is set, so the dev
 * session bootstrap cannot hand a pending account a dashboard before it
 * verifies and signs in (plan §8 — signup completion is separate from
 * session issuance).
 */
export async function signUp(input: SignUpInput): Promise<SignUpResult> {
  const result = await request<SignUpResult>("/auth/signup", {
    method: "POST",
    body: input,
  });
  setToken(null);
  markSignedOut();
  return result;
}

/**
 * Consume an activation link (`POST /auth/verify-email`).
 *
 * Deliberately issues **no** session, exactly like signup: activation flips
 * one server-side field, then the user signs in through the normal login
 * (MFA, session cap and SSO enforcement all intact). A failure throws
 * `ApiError` with the server's single generic message — unknown, expired and
 * already-used links are indistinguishable by design.
 */
export async function verifyEmail(
  token: string,
): Promise<{ status: "verified" }> {
  return request<{ status: "verified" }>("/auth/verify-email", {
    method: "POST",
    body: { token },
  });
}

/**
 * Ask for a fresh activation link (`POST /auth/resend-verification`).
 *
 * The server's answer is one constant whether or not the address exists, so
 * this function never branches on "account found" — the UI's copy must not
 * either (no enumeration, plan §5.5).
 */
export async function resendVerification(
  email: string,
): Promise<{ status: "accepted" }> {
  return request<{ status: "accepted" }>("/auth/resend-verification", {
    method: "POST",
    body: { email },
  });
}

/** Signs out and clears the token. Safe to call when already signed out. */
export async function signOut(): Promise<void> {
  try {
    if (getToken()) await request<void>("/auth/logout", { method: "POST" });
  } finally {
    // Set the flag *before* clearing the token, and always — a user who asked
    // to leave is signed out even if the server call failed.
    markSignedOut();
    setToken(null);
  }
}

/** Drops the cached session so the next call re-bootstraps. */
export function resetSession(): void {
  session = null;
  setToken(null);
  // An expired session must stay recoverable: this path is what lets the next
  // call re-bootstrap. `signOut` sets its own flag *after* any 401 handling, so
  // a deliberate logout can never be undone by a late-arriving 401.
  clearSignedOut();
}

/** Wraps a service call so a missing session surfaces as `{ error }`. */
export async function withSession<T>(operation: () => Promise<T>): Promise<T> {
  await ensureSession();
  return operation();
}