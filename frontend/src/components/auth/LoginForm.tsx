"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { messageOf } from "@/lib/api/http";
import { authService } from "@/lib/services";

/**
 * Sign-in, including the second-factor step added in Phase 22.
 *
 * ## Why this is a client component
 * The API's login is now two steps. Step 1 happens here in the browser (the
 * password must never touch our server), and the answer decides whether a second
 * form is needed — which cannot be known during server rendering.
 *
 * ## The flow
 *
 * ```
 *   credentials ──POST /auth/login──┬─ mfaRequired:false ─► done
 *                                    └─ mfaRequired:true  ─► challenge step
 *   code        ──POST /auth/mfa/verify─────────────────────► done
 * ```
 *
 * One field accepts either a 6-digit authenticator code or a recovery code,
 * which is why the second step has no mode switch.
 *
 * ## Post-activation arrivals (Phase 7)
 * `verified` is set when the visitor landed here from `/login?verified=1`
 * (the activation redirect) and shows a confirmation instead of an error.
 * A refusal that reads "has not been verified yet" additionally unfolds a
 * resend action inline — the account exists, the password was right, and the
 * only thing missing is a click in an email, so dead-ending the attempt would
 * be a poor answer to the one failure the user can actually fix here.
 */
export function LoginForm({ verified = false }: { verified?: boolean }) {
  const router = useRouter();

  const [step, setStep] = useState<"credentials" | "challenge">("credentials");
  const [email, setEmail] = useState("alex.morgan@worksphere.io");
  const [password, setPassword] = useState("WorkSphere#2026dev");
  const [code, setCode] = useState("");
  const [challengeToken, setChallengeToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Resend state, shown only while `needsVerification` below is true. */
  const [resendBusy, setResendBusy] = useState(false);
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);

  /**
   * The unverified-account refusal, recognised by its message: the login
   * endpoint answers with the same generic `unauthenticated` code as a wrong
   * password, so the text is the only signal (P7 decision, plan §9 row 3).
   */
  const needsVerification =
    error !== null && /not been verified/i.test(error);

  async function handleResend() {
    // Sent from the field the user just tried to sign in with — the refusal
    // only happens for an address that exists, so it is already the right
    // target; re-read it live so an edit is honoured.
    const value = email.trim();
    if (!value || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setResendError("Enter a valid email address.");
      setResendStatus(null);
      return;
    }

    setResendBusy(true);
    setResendError(null);
    setResendStatus(null);

    try {
      await authService.resendVerification(value);
      // Non-committal by contract: the server's answer is identical whether
      // or not the address exists (plan §5.5), so the copy must not claim
      // more than "accepted" (same wording as CheckEmailPanel).
      setResendStatus(
        `If ${value} belongs to a WorkSphere account, a new activation ` +
          "link is on its way. Check your inbox and spam folder.",
      );
    } catch (failure) {
      // The 429 rate-limit message arrives here verbatim from the server.
      setResendError(messageOf(failure));
    } finally {
      setResendBusy(false);
    }
  }

  async function submitCredentials(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    // A new attempt may clear (or re-produce) the refusal; either way the
    // old resend confirmation must not outlive it.
    setResendStatus(null);
    setResendError(null);

    try {
      const result = await authService.signIn(email, password);

      if (!result.mfaRequired) {
        router.push("/dashboard");
        return;
      }

      // Policy requires MFA but this member never enrolled. There is no second
      // code to ask for, so explain what they need to do instead.
      if (result.policyBlock) {
        setError(result.policyBlock);
        return;
      }

      setChallengeToken(result.challengeToken);
      setStep("challenge");
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      await authService.completeMfa(challengeToken, code.trim());
      router.push("/dashboard");
    } catch (failure) {
      setError(messageOf(failure));
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  if (step === "challenge") {
    return (
      <form className="mt-8 space-y-4" onSubmit={submitCode}>
        <h2 className="text-2xl font-semibold tracking-tight text-text">
          Two-factor authentication
        </h2>
        <p className="text-sm text-text-muted">
          Enter the 6-digit code from your authenticator app, or one of your
          recovery codes.
        </p>

        <Input
          label="Verification code"
          name="code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="123456"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          required
          {...(error ? { error } : {})}
        />

        <Button type="submit" className="w-full" disabled={busy || !code.trim()}>
          {busy ? "Verifying…" : "Verify and sign in"}
        </Button>

        <button
          type="button"
          className="w-full text-sm font-medium text-primary hover:text-primary-hover"
          onClick={() => {
            setStep("credentials");
            setCode("");
            setError(null);
          }}
        >
          Back to sign in
        </button>
      </form>
    );
  }

  return (
    <form className="mt-8 space-y-4" onSubmit={submitCredentials}>
      <h2 className="text-2xl font-semibold tracking-tight text-text">Sign in</h2>
      <p className="text-sm text-text-muted">
        Access your organization workspace.
      </p>

      {/* Arrived from an activation link — a confirmation, not an error
          (plan §9 row 2: verify success → /login with a success notice). */}
      {verified ? (
        <p
          role="status"
          className="rounded-[8px] border border-success/30 bg-success-bg px-3 py-2 text-sm text-success"
        >
          Your email address has been verified. Sign in to continue.
        </p>
      ) : null}

      <Input
        label="Email"
        name="email"
        type="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        placeholder="you@company.com"
        autoComplete="email"
        required
      />

      <PasswordInput
        label="Password"
        name="password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        placeholder="••••••••"
        autoComplete="current-password"
        required
      />

      {error ? (
        <p
          role="alert"
          className="rounded-[6px] border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger"
        >
          {error}
        </p>
      ) : null}

      {/* The unverified refusal — offer the fix instead of a dead end
          (plan §9 row 3). A `type="button"` rather than a nested <form>:
          this block already lives inside the sign-in form, and a second form
          element there would be invalid HTML. */}
      {needsVerification ? (
        <div className="rounded-[6px] border border-border bg-surface-subtle p-3">
          <p className="text-sm text-text-secondary">
            Request a new activation link for{" "}
            <span className="font-medium text-text">
              {email.trim() || "your address"}
            </span>
            .
          </p>
          <div className="mt-2 flex flex-col gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={resendBusy}
              onClick={handleResend}
            >
              {resendBusy ? "Sending…" : "Resend activation email"}
            </Button>
            {resendStatus ? (
              <p role="status" className="text-sm text-success">
                {resendStatus}
              </p>
            ) : null}
            {resendError ? (
              <p role="alert" className="text-sm text-danger">
                {resendError}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex items-center justify-between text-sm">
        <label className="inline-flex items-center gap-2 text-text-secondary">
          <input
            type="checkbox"
            className="size-4 rounded border-border-strong text-primary"
            defaultChecked
          />
          Remember me
        </label>
        <Link
          href="/forgot-password"
          className="font-medium text-primary hover:text-primary-hover"
        >
          Forgot password
        </Link>
      </div>

      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? "Signing in…" : "Sign in"}
      </Button>

      <p className="text-center text-sm text-text-muted">
        Don&apos;t have an account?{" "}
        <Link
          href="/signup"
          className="font-medium text-primary hover:text-primary-hover"
        >
          Sign up
        </Link>
      </p>
    </form>
  );
}