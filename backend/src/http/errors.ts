/**
 * Typed API errors. Every failure leaves the API as `{ error: string }` so the
 * frontend service layer can surface the message without special-casing shapes.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code ?? defaultCode(status);
    this.details = details;
  }
}

function defaultCode(status: number): string {
  switch (status) {
    case 400:
      return "bad_request";
    case 401:
      return "unauthenticated";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    default:
      return "error";
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new ApiError(400, message, "bad_request", details);

export const unauthenticated = (message = "Sign in to continue.") =>
  new ApiError(401, message, "unauthenticated");

/**
 * 401 for a request that passed the auth middleware but failed a later
 * credential step — a stale MFA challenge, or a wrong one-time code.
 *
 * Named differently from `unauthenticated` so logs and the UI can tell "no
 * session" apart from "wrong second factor".
 */
export const unauthorized = (message = "That code is not valid.") =>
  new ApiError(401, message, "unauthorized");

export const forbidden = (
  message = "You do not have permission to perform this action.",
) => new ApiError(403, message, "forbidden");

export const notFound = (message = "Not found.") =>
  new ApiError(404, message, "not_found");

export const conflict = (message: string) =>
  new ApiError(409, message, "conflict");

/**
 * 429 — the caller is going too fast.
 *
 * Its own code so a client can tell "you are rate limited" apart from "you are
 * not allowed" and react differently: the first resolves by waiting, the second
 * never will.
 */
export const tooManyRequests = (
  message = "Too many attempts. Please wait a moment and try again.",
) => new ApiError(429, message, "rate_limited");