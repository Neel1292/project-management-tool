"use client";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { messageOf } from "@/lib/api/http";
import { authService } from "@/lib/services";
import { useState } from "react";

/**
 * The "check your email" screen between signup and first sign-in
 * (`/signup/verify`, plan §9 row 1).
 *
 * ## Two voices, on purpose
 *
 * The opening paragraph is **direct** — it names the address, because signup
 * just answered `201` for it: the account exists and the link is on its way.
 *
 * The resend confirmation is deliberately **non-committal** ("If {email}
 * belongs to a WorkSphere account…"). The server returns one constant answer
 * whether or not the address exists (anti-enumeration, plan §5.5), so the UI
 * must not claim more than the server actually said. Same reason
 * `ForgotPasswordForm` phrases its confirmation the way it does.
 *
 * Lives in a client component so `page.tsx` stays a server component and can
 * export `metadata` — Next.js rejects metadata exports from client modules.
 */
export function CheckEmailPanel({ email }: { email?: string }) {
  const [address, setAddress] = useState(email ?? "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleResend() {
    const value = address.trim();

    // Client-side only as a courtesy; the server validates the same shape
    // authoritatively (and rate-limits the endpoint either way).
    if (!value) {
      setError("Enter your email address.");
      setStatus(null);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setError("Enter a valid email address.");
      setStatus(null);
      return;
    }

    setBusy(true);
    setError(null);
    setStatus(null);

    try {
      await authService.resendVerification(value);
      setStatus(
        `If ${value} belongs to a WorkSphere account, a new activation ` +
          "link is on its way. Check your inbox and spam folder.",
      );
    } catch (failure) {
      // Includes the 429 answer ("Too many attempts…") verbatim — the server's
      // message is already user-readable, so it is shown as-is.
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h1 className="text-xl font-semibold text-text">
        Check your email to activate your account
      </h1>
      <p className="mt-1 text-sm text-text-muted">
        {email ? (
          <>
            We sent an activation link to{" "}
            <span className="font-medium text-text">{email}</span>. Open it to
            activate your account, then sign in.
          </>
        ) : (
          <>
            We sent an activation link to the address you signed up with. Open
            it to activate your account, then sign in.
          </>
        )}
      </p>
      <p className="mt-2 text-sm text-text-muted">
        The link expires — if it stops working, request a fresh one below.
      </p>

      <div className="mt-6 rounded-[8px] border border-border bg-surface-subtle p-4">
        <h2 className="text-sm font-semibold text-text">
          Didn&apos;t get the email?
        </h2>

        <div className="mt-3 flex flex-col gap-3">
          <Input
            label="Email"
            name="email"
            type="email"
            value={address}
            onChange={(event) => {
              setAddress(event.target.value);
              // A stale confirmation must not survive an edit to the address
              // it was about.
              setStatus(null);
              setError(null);
            }}
            placeholder="you@company.com"
            autoComplete="email"
            required
            {...(error ? { error } : {})}
          />

          <Button
            type="button"
            className="w-full"
            disabled={busy}
            onClick={handleResend}
          >
            {busy ? "Sending…" : "Resend activation email"}
          </Button>
        </div>

        {/* `role="status"` for the neutral confirmation — announced without
            interrupting, exactly like ForgotPasswordForm's banner. */}
        {status ? (
          <p
            role="status"
            className="mt-3 rounded-[8px] border border-success/30 bg-success-bg p-3 text-sm text-success"
          >
            {status}
          </p>
        ) : null}
      </div>
    </div>
  );
}
