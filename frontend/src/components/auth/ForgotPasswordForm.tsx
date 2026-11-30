"use client";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useState } from "react";

/**
 * Forgot password form.
 *
 * The backend has no reset endpoint (`auth.routes.ts` exposes login, MFA,
 * logout, me and change-password only) and no mail service, so this form
 * validates locally and reports the outcome honestly rather than POSTing to a
 * route that would silently redirect. The confirmation deliberately does not
 * claim an email was sent: nothing sends one.
 *
 * Lives in a client component so `page.tsx` stays a server component and can
 * export `metadata` — Next.js rejects metadata exports from client modules.
 */
export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const domain = email.split("@")[1] ?? "";
    if (!email.includes("@") || !domain.includes(".")) {
      setError("Enter a valid work email address.");
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <div
        role="status"
        className="mt-6 rounded-[8px] border border-success/30 bg-success-bg p-4 text-sm"
      >
        <p className="font-medium text-success">Request received</p>
        <p className="mt-1 text-text-secondary">
          If {email} belongs to a WorkSphere account, reset instructions will
          be sent once email delivery is configured. You can return to sign in
          now.
        </p>
      </div>
    );
  }

  return (
    <form className="mt-6 space-y-4" onSubmit={handleSubmit} noValidate>
      <Input
        label="Email"
        type="email"
        name="email"
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        {...(error ? { error } : {})}
      />
      <Button type="submit" className="w-full">
        Send reset link
      </Button>
    </form>
  );
}
