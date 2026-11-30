"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Check, Circle } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { messageOf, type SignUpInput } from "@/lib/api/http";
import { authService } from "@/lib/services";
import { cn } from "@/lib/utils";
import type { AccountType } from "@/lib/types";

/**
 * Account creation, step one of the onboarding flow (signup Phase 2).
 *
 * ## Why this is a client component
 * The account type decides which fields exist (an organization adds a name and
 * a senior role), and the outcome has to be routed by the server's answer —
 * neither can be decided during server rendering.
 *
 * ## Two validation layers, deliberately different
 * **This form blocks structural mistakes only**: no account type chosen, an
 * unparseable email, an empty password, a confirmation that does not repeat it,
 * a missing organization name, unchecked terms. Those are facts the browser
 * already knows, so asking the server to discover them wastes a round trip.
 *
 * **Password strength is advisory, not a gate.** The checklist mirrors the
 * default policy (12+, uppercase, number, symbol) so people can see what a good
 * password looks like — but an administrator can relax that policy on the
 * server, and a client-side hard block would lock those members out of an
 * account their own organization allows. The server is the enforcement point;
 * its rejection is shown in the alert below exactly as sent.
 *
 * ## Why nothing is preselected
 * Account type is never inferred (not from the email domain, not from a
 * default) — the plan requires an explicit choice, validated again server-side,
 * because it decides role assignment. Same reason no session is issued here:
 * signup returns `verification_pending` and the transport drops any token, so a
 * pending account cannot reach a dashboard before verifying and signing in.
 */
export function SignupForm() {
  const router = useRouter();

  const [accountType, setAccountType] = useState<AccountType | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);

  // Organization-only fields. Kept in state even while hidden, so flipping
  // between account types does not silently discard what was typed.
  const [organizationName, setOrganizationName] = useState("");
  const [role, setRole] = useState<"admin" | "project_manager">("admin");

  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  /**
   * Set once the first submit is attempted. After that the messages are
   * *derived* from the current values on every render, so fixing a field makes
   * its error disappear immediately instead of waiting for another submit.
   */
  const [attempted, setAttempted] = useState(false);

  /** Pure check of the current values — see the doc comment above the form. */
  function validate(): Partial<Record<FieldKey, string>> {
    const problems: Partial<Record<FieldKey, string>> = {};

    if (!accountType) problems.accountType = "Choose Individual or Organization.";
    if (!name.trim()) problems.name = "Enter your name.";
    if (!email.trim()) problems.email = "Enter your email address.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      problems.email = "Enter a valid email address.";
    if (!password) problems.password = "Enter a password.";
    if (password !== confirmPassword)
      problems.confirmPassword = "Passwords do not match.";
    if (accountType === "organization" && !organizationName.trim())
      problems.organizationName = "Enter your organization name.";
    if (!acceptTerms) problems.acceptTerms = "Accept the terms to continue.";

    // Note what is *not* here: password strength. Advisory above, enforced by
    // the server, which owns the policy.
    return problems;
  }

  const errors: Partial<Record<FieldKey, string>> = attempted ? validate() : {};

  /** Every field id in visual order, so the jump matches the eye. */
  const FIELD_ORDER: FieldKey[] = [
    "accountType",
    "name",
    "email",
    "password",
    "confirmPassword",
    "organizationName",
    "acceptTerms",
  ];

  /**
   * Puts focus on the first field still wrong after a blocked submit.
   *
   * Without this a keyboard user hears the errors but is left standing where
   * they pressed Enter, several fields away from the problem. Inputs carry an
   * `id` equal to their `name` (Input's contract); the radio group needs its
   * first option named explicitly.
   */
  function focusFirstInvalid(problems: Partial<Record<FieldKey, string>>): void {
    const first = FIELD_ORDER.find((field) => problems[field]);
    if (!first) return;
    const id = first === "accountType" ? "accountType-individual" : first;
    document.getElementById(id)?.focus();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setServerError(null);

    const problems = validate();
    // The explicit `!accountType` narrows the type for the payload below;
    // validate() has already recorded it as a problem, so focus lands there.
    if (!accountType || Object.keys(problems).length > 0) {
      focusFirstInvalid(problems);
      return;
    }

    setBusy(true);
    try {
      const input: SignUpInput = {
        accountType,
        name: name.trim(),
        email: email.trim(),
        password,
        confirmPassword,
        acceptTerms,
      };
      // Only an organization carries the extra fields. Sending them on an
      // individual signup would invite the server (correctly) to reject them.
      if (accountType === "organization") {
        input.organizationName = organizationName.trim();
        input.role = role;
      }

      await authService.signUp(input);

      // Routed by the server's answer, never straight to a dashboard: signup
      // issues no session, so there is nothing yet to show behind a login.
      // The verify screen is built in Phase 7.
      router.push(`/signup/verify?email=${encodeURIComponent(email.trim())}`);
    } catch (failure) {
      setServerError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-8 space-y-4" onSubmit={submit} noValidate>
      <h2 className="text-2xl font-semibold tracking-tight text-text">
        Create your account
      </h2>
      <p className="text-sm text-text-muted">
        Set up a personal workspace, or one for your whole team.
      </p>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-text-secondary">
          Account type
        </legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <AccountTypeCard
            value="individual"
            title="Individual"
            description="A personal workspace. You join with the standard member role."
            checked={accountType === "individual"}
            onChange={() => setAccountType("individual")}
          />
          <AccountTypeCard
            value="organization"
            title="Organization"
            description="A shared workspace for your team. The first account gets a senior role."
            checked={accountType === "organization"}
            onChange={() => setAccountType("organization")}
          />
        </div>
        {errors.accountType ? (
          <p role="alert" className="text-xs text-danger">
            {errors.accountType}
          </p>
        ) : null}
      </fieldset>

      <Input
        label="Name"
        name="name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Alex Morgan"
        autoComplete="name"
        required
        error={errors.name}
      />

      <Input
        label="Email"
        name="email"
        type="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        placeholder="you@company.com"
        autoComplete="email"
        required
        error={errors.email}
      />

      <PasswordInput
        label="Password"
        name="password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        placeholder="••••••••"
        autoComplete="new-password"
        required
        aria-describedby="password-guidance"
        error={errors.password}
      />
      <div
        id="password-guidance"
        className="space-y-1.5 rounded-[6px] border border-border bg-surface-subtle px-3 py-2"
      >
        <p className="text-xs font-medium text-text-secondary">
          A strong password has:
        </p>
        <ul className="space-y-1">
          {PASSWORD_RULES.map((rule) => {
            const met = rule.test(password);
            return (
              <li
                key={rule.label}
                className={cn(
                  "flex items-center gap-2 text-xs",
                  met ? "text-success" : "text-text-muted",
                )}
              >
                <span aria-hidden="true" className="shrink-0">
                  {met ? (
                    <Check className="size-3.5" />
                  ) : (
                    <Circle className="size-3.5" />
                  )}
                </span>
                {rule.label}
                {/* Spoken state: the icons above are aria-hidden, so without
                    this a screen reader hears the requirements but never
                    which ones the typed password already satisfies. */}
                <span className="sr-only">
                  {met ? " (met)" : " (not met)"}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <PasswordInput
        label="Confirm password"
        name="confirmPassword"
        value={confirmPassword}
        onChange={(event) => setConfirmPassword(event.target.value)}
        placeholder="••••••••"
        autoComplete="new-password"
        required
        error={errors.confirmPassword}
        hint={
          confirmPassword && confirmPassword === password
            ? "Passwords match."
            : undefined
        }
      />

      {accountType === "organization" ? (
        <div className="space-y-4 rounded-[6px] border border-border bg-surface-subtle p-4">
          <h3 className="text-sm font-semibold text-text">
            Organization details
          </h3>
          <Input
            label="Organization name"
            name="organizationName"
            value={organizationName}
            onChange={(event) => setOrganizationName(event.target.value)}
            placeholder="Acme Inc."
            autoComplete="organization"
            required
            error={errors.organizationName}
          />
          <div className="flex flex-col gap-1.5 text-sm">
            <label
              htmlFor="orgRole"
              className="font-medium text-text-secondary"
            >
              Your role
            </label>
            <select
              id="orgRole"
              name="orgRole"
              value={role}
              onChange={(event) =>
                setRole(event.target.value as "admin" | "project_manager")
              }
              className="h-9 rounded-[6px] border border-border-strong bg-surface px-2.5 text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
            >
              <option value="admin">Administrator</option>
              <option value="project_manager">Project manager</option>
            </select>
            <span className="text-xs text-text-muted">
              These are the only two roles an organization creator can take; the
              server rejects anything else.
            </span>
          </div>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <p className="text-sm text-text-secondary">
          By creating an account you agree to our{" "}
          <Link
            href="/terms"
            className="font-medium text-primary hover:text-primary-hover"
          >
            Terms of Service
          </Link>{" "}
          and{" "}
          <Link
            href="/privacy"
            className="font-medium text-primary hover:text-primary-hover"
          >
            Privacy Policy
          </Link>
          .
        </p>
        {/*
         * The checkbox label deliberately contains no links: a `<label>` may
         * not hold interactive descendants other than its own control, so the
         * links live in the paragraph above, outside the label.
         */}
        <label
          htmlFor="acceptTerms"
          className="inline-flex cursor-pointer items-center gap-2 text-sm text-text-secondary"
        >
          <input
            id="acceptTerms"
            type="checkbox"
            checked={acceptTerms}
            onChange={(event) => setAcceptTerms(event.target.checked)}
            required
            className="size-4 rounded accent-primary"
          />
          I have read and agree to the terms above.
        </label>
        {errors.acceptTerms ? (
          <p role="alert" className="text-xs text-danger">
            {errors.acceptTerms}
          </p>
        ) : null}
      </div>

      {serverError ? (
        <p
          role="alert"
          className="rounded-[6px] border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger"
        >
          {serverError}
        </p>
      ) : null}

      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? "Creating account…" : "Create account"}
      </Button>

      <p className="text-center text-sm text-text-muted">
        Already have an account?{" "}
        <Link
          href="/login"
          className="font-medium text-primary hover:text-primary-hover"
        >
          Log in
        </Link>
      </p>
    </form>
  );
}

/* ------------------------------------------------------------- internals -- */

/** The keys validate() can attach a message to — mirrors the fields above. */
type FieldKey =
  | "accountType"
  | "name"
  | "email"
  | "password"
  | "confirmPassword"
  | "organizationName"
  | "acceptTerms";

/**
 * The checklist under the password field.
 *
 * Deliberately mirrors the backend's *default* policy (12+, uppercase, number,
 * symbol) rather than the admin-configurable one, so people aiming at the
 * out-of-the-box rule see it reflected here. It stays advice — the server
 * decides what it accepts.
 */
const PASSWORD_RULES: ReadonlyArray<{ label: string; test: (value: string) => boolean }> = [
  { label: "12 or more characters", test: (value) => value.length >= 12 },
  { label: "An uppercase letter", test: (value) => /[A-Z]/.test(value) },
  { label: "A number", test: (value) => /\d/.test(value) },
  { label: "A symbol", test: (value) => /[^A-Za-z0-9]/.test(value) },
];

/**
 * One selectable account type, styled as a card.
 *
 * A plain radio in a `<label>` keeps every native behaviour for free — arrow
 * keys move between the two options, and the group's name comes from the
 * fieldset legend. The `:has(:focus-visible)` ring marks the whole card so the
 * keyboard position is visible at a glance instead of only on the tiny circle.
 */
function AccountTypeCard({
  value,
  title,
  description,
  checked,
  onChange,
}: {
  value: AccountType;
  title: string;
  description: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label
      htmlFor={`accountType-${value}`}
      className={cn(
        "flex cursor-pointer gap-3 rounded-[6px] border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/30",
        checked
          ? "border-primary bg-primary-soft"
          : "border-border-strong bg-surface hover:bg-surface-subtle",
      )}
    >
      <input
        id={`accountType-${value}`}
        type="radio"
        name="accountType"
        value={value}
        checked={checked}
        onChange={onChange}
        required
        className="mt-0.5 size-4 shrink-0 accent-primary"
      />
      <span className="text-sm">
        <span className="block font-medium text-text">{title}</span>
        <span className="mt-0.5 block text-xs text-text-muted">
          {description}
        </span>
      </span>
    </label>
  );
}
