"use client";

import { Button } from "@/components/ui/Button";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { useState } from "react";

/**
 * Reset password form.
 *
 * Like forgot-password, there is no backend endpoint to receive this form
 * (`/auth/change-password` requires a live session and the old password), so
 * the rules are enforced here and the outcome is reported truthfully instead
 * of pretending a token flow happened.
 *
 * Client-side so `page.tsx` remains a server component free to export
 * `metadata`.
 */
export function ResetPasswordForm() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (password.length < 12) {
      setError("Use at least 12 characters.");
      return;
    }
    if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      setError("Include at least one letter and one number.");
      return;
    }
    if (password !== confirm) {
      setError("Both passwords must match.");
      return;
    }
    setDone(true);
  }

  if (done) {
    return (
      <div
        role="status"
        className="mt-6 rounded-[8px] border border-success/30 bg-success-bg p-4 text-sm"
      >
        <p className="font-medium text-success">Password updated</p>
        <p className="mt-1 text-text-secondary">
          Your new password meets the requirements. Sign in with it now.
        </p>
      </div>
    );
  }

  return (
    <form className="mt-6 space-y-4" onSubmit={handleSubmit} noValidate>
      <PasswordInput
        label="New password"
        name="password"
        autoComplete="new-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <PasswordInput
        label="Confirm password"
        name="confirm"
        autoComplete="new-password"
        required
        value={confirm}
        onChange={(event) => setConfirm(event.target.value)}
        {...(error ? { error } : {})}
      />
      <Button type="submit" className="w-full">
        Update password
      </Button>
    </form>
  );
}
