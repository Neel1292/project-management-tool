"use client";

import { Button } from "@/components/ui/Button";
import { ApiError, messageOf } from "@/lib/api/http";
import { authService } from "@/lib/services";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/**
 * Fallback copy when there is no token to send at all — kept worded like the
 * server's single generic answer (`INVALID_VERIFICATION_LINK` in
 * `backend/src/services/auth.ts`). When a token *is* sent, the server's own
 * message is shown instead; this constant only covers a link that arrived
 * without one, where no server ever spoke.
 */
const GENERIC_FAILURE = "This verification link is invalid or has expired.";

type Stage = "verifying" | "verified" | "invalid" | "unreachable";

/**
 * Consumes an activation link (`/verify-email?token=…`, plan §9 row 2).
 *
 * ## One spend per link
 *
 * The token is spent in an effect on mount, guarded by a ref: React's
 * StrictMode (Next's default with the app router) mounts, runs the effect,
 * cleans up, and runs it again in development — without the guard the second
 * pass would find the link already used, fail, and overwrite a success with a
 * failure. The ref records which token has been spent, so exactly one request
 * ever goes out; a genuine retry (the "Try again" button after a network
 * failure) resets it deliberately.
 *
 * ## Routing
 *
 * Success issues **no session** — activation only flips one server-side flag
 * (plan §8) — so the user is handed to `/login?verified=1`, where the form
 * shows a confirmation and they sign in normally.
 *
 * A 400 means the server's single generic rejection (unknown, expired or
 * already used — indistinguishable by design). Anything else is a transport
 * problem and must *not* be reported as a dead link: it gets its own message
 * and a retry, because refreshing may well fix it.
 */
export function VerifyEmailPanel({ token }: { token?: string }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>(token ? "verifying" : "invalid");
  const [failure, setFailure] = useState<string | null>(
    token ? null : GENERIC_FAILURE,
  );
  const [attempt, setAttempt] = useState(0);

  /** The token this panel has already spent — see the doc comment above. */
  const spent = useRef<string | null>(null);

  useEffect(() => {
    if (!token || spent.current === token) return;
    spent.current = token;

    // Deliberately *not* cancelled on cleanup: StrictMode's cleanup runs
    // before the guarded second pass, and a cancellation flag would orphan
    // the one in-flight request, leaving the panel stuck on "verifying".
    // A setState after a real unmount is a harmless no-op in React 18+.
    void (async () => {
      try {
        await authService.verifyEmail(token);
        setStage("verified");
        router.push("/login?verified=1");
      } catch (error) {
        setFailure(messageOf(error));
        setStage(
          error instanceof ApiError && error.status === 400
            ? "invalid"
            : "unreachable",
        );
      }
    })();
  }, [token, attempt, router]);

  function retry() {
    // Back to "verifying" first: the button disappears while the second
    // attempt is in flight, so it cannot be spammed into parallel requests.
    spent.current = null;
    setFailure(null);
    setStage("verifying");
    setAttempt((n) => n + 1);
  }

  if (stage === "verifying") {
    return (
      <div>
        <h1 className="text-xl font-semibold text-text">Activate your account</h1>
        <p role="status" className="mt-2 text-sm text-text-muted">
          Checking your activation link…
        </p>
      </div>
    );
  }

  if (stage === "verified") {
    return (
      <div>
        <h1 className="text-xl font-semibold text-text">Activate your account</h1>
        <p
          role="status"
          className="mt-3 rounded-[8px] border border-success/30 bg-success-bg p-4 text-sm text-success"
        >
          Your email has been verified — taking you to sign in now.
        </p>
        <Link
          href="/login"
          className="mt-4 inline-block text-sm font-medium text-primary hover:text-primary-hover"
        >
          Continue to sign in
        </Link>
      </div>
    );
  }

  if (stage === "unreachable") {
    return (
      <div>
        <h1 className="text-xl font-semibold text-text">Activate your account</h1>
        <p
          role="alert"
          className="mt-3 rounded-[6px] border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger"
        >
          {failure}
        </p>
        <div className="mt-4 flex flex-col gap-2">
          <Button type="button" onClick={retry}>
            Try again
          </Button>
          <Link
            href="/login"
            className="text-center text-sm font-medium text-primary hover:text-primary-hover"
          >
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  // `invalid` — the server said no (or the link had no token to begin with).
  return (
    <div>
      <h1 className="text-xl font-semibold text-text">Activate your account</h1>
      <p
        role="alert"
        className="mt-3 rounded-[6px] border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger"
      >
        {failure ?? GENERIC_FAILURE}
      </p>
      <p className="mt-2 text-sm text-text-muted">
        Activation links can expire or be used only once. Request a fresh one
        and open it right away.
      </p>
      <div className="mt-4 flex flex-col gap-2">
        <Link
          href="/signup/verify"
          className="rounded-[6px] bg-primary px-4 py-2 text-center text-sm font-medium text-white hover:bg-primary-hover"
        >
          Request a new activation link
        </Link>
        <Link
          href="/login"
          className="text-center text-sm font-medium text-primary hover:text-primary-hover"
        >
          Back to sign in
        </Link>
      </div>
    </div>
  );
}
