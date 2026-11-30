import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LoginForm } from "./LoginForm";
import { ApiError } from "@/lib/api/http";
import { authService } from "@/lib/services";
import type { User } from "@/lib/types";

/**
 * The sign-in form, including the two-step second factor.
 *
 * ## What is worth testing here
 *
 * The form's job is not to render inputs — it is to *branch correctly* on what
 * the API says and to never lose a user mid-flow. So the tests below follow the
 * four possible answers the server can give:
 *
 *   session granted          → go to the dashboard
 *   challenge issued         → ask for a code, remember the challenge
 *   policy blocks sign-in    → explain, and do not show a code field
 *   anything failed          → show the message, stay where you are
 *
 * `authService` is replaced, so no HTTP happens. The component's own logic —
 * which step to show, what to remember, when to clear the field — is real.
 */

const push = vi.fn();

/**
 * Only `next/navigation` needs faking here — `next/link` is already handled
 * globally in `vitest.setup.ts`. The fake records `push` so a test can assert
 * that a redirect actually happened, rather than just that nothing broke.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/login",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

vi.mock("@/lib/services", () => ({
  authService: {
    signIn: vi.fn(),
    completeMfa: vi.fn(),
    resendVerification: vi.fn(),
  },
}));

const signIn = vi.mocked(authService.signIn);
const completeMfa = vi.mocked(authService.completeMfa);
const resendVerification = vi.mocked(authService.resendVerification);

/**
 * A signed-in member. A real `User` rather than a cast: a partial object would
 * let the fixture drift out of shape without the typechecker noticing, which is
 * exactly the kind of silent drift a test suite should prevent.
 */
const MEMBER: User = {
  id: "user-1",
  name: "Alex Morgan",
  email: "alex.morgan@worksphere.io",
  initials: "AM",
  orgRole: "project_manager",
  department: "Engineering",
  status: "active",
  lastActive: "2026-10-14T09:00:00.000Z",
  projectIds: ["proj-1"],
};

/** The answer the API gives when no second factor applies. */
const SESSION = {
  mfaRequired: false as const,
  user: MEMBER,
  token: "issued-token",
  expiresAt: "2026-10-14T12:00:00.000Z",
  permissions: { "project.view": true },
};

/** The answer the API gives when a code is required. */
const CHALLENGE = {
  mfaRequired: true as const,
  challengeToken: "challenge-123",
  expiresAt: "2026-10-14T12:05:00.000Z",
};

/**
 * Submits whichever step is showing.
 *
 * Fires the form's `submit` event rather than clicking a named button: the form
 * has two buttons ("Verify and sign in" and "Back to sign in"), so matching by
 * label would be ambiguous, and "back" must never submit.
 */
function submit(): void {
  const form = document.querySelector("form");
  expect(form).not.toBeNull();
  fireEvent.submit(form!);
}

/** Types into the field with the given accessible label. */
function fill(label: RegExp | string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => {
  push.mockClear();
  signIn.mockReset();
  completeMfa.mockReset();
  resendVerification.mockReset();
});

describe("step one: credentials", () => {
  it("asks for an email and a password", () => {
    render(<LoginForm />);

    expect(screen.getByLabelText("Email")).toBeDefined();
    expect(screen.getByLabelText("Password")).toBeDefined();
    expect(screen.queryByLabelText("Verification code")).toBeNull();
  });

  it("goes straight to the dashboard when no second factor applies", async () => {
    signIn.mockResolvedValue(SESSION);
    render(<LoginForm />);

    fill("Password", "correct-horse");
    submit();

    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard"));
    expect(signIn).toHaveBeenCalledWith("alex.morgan@worksphere.io", "correct-horse");
  });

  it("shows the failure and stays put when the password is wrong", async () => {
    signIn.mockRejectedValue(new Error("Invalid email or password."));
    render(<LoginForm />);

    fill("Password", "wrong");
    submit();

    await screen.findByRole("alert");
    expect(screen.getByRole("alert").textContent).toMatch(/invalid email or password/i);
    expect(push).not.toHaveBeenCalled();
    // Still on the credentials step, so the user can try again.
    expect(screen.getByLabelText("Password")).toBeDefined();
    // A plain credential failure must not unfold the resend guidance — only
    // the unverified refusal may (it is the one failure a link can fix).
    expect(
      screen.queryByRole("button", { name: /resend activation email/i }),
    ).toBeNull();
  });

  it("disables the button and says so while the request is in flight", async () => {
    // Prevents a double submit creating two sessions.
    let release: (value: typeof SESSION) => void = () => {};
    signIn.mockImplementation(() => new Promise((resolve) => { release = resolve; }));

    render(<LoginForm />);
    fill("Password", "secret");
    submit();

    const button = await screen.findByRole("button", { name: /signing in/i });
    expect((button as HTMLButtonElement).disabled).toBe(true);

    release(SESSION);
    await waitFor(() => expect(push).toHaveBeenCalled());
  });
});

describe("step two: the second factor", () => {
  it("swaps to a code field and remembers the challenge", async () => {
    signIn.mockResolvedValue(CHALLENGE);
    render(<LoginForm />);

    fill("Password", "secret");
    submit();

    const codeField = await screen.findByLabelText("Verification code");
    expect(codeField).toBeDefined();
    // The credentials form is gone — one step at a time.
    expect(screen.queryByLabelText("Password")).toBeNull();

    // The challenge is echoed back on step two, not re-derived.
    completeMfa.mockResolvedValue({ ...SESSION, method: "totp" });
    fill("Verification code", "123456");
    submit();

    await waitFor(() =>
      expect(completeMfa).toHaveBeenCalledWith("challenge-123", "123456"),
    );
    expect(push).toHaveBeenCalledWith("/dashboard");
  });

  it("trims whitespace so a pasted code works", async () => {
    signIn.mockResolvedValue(CHALLENGE);
    completeMfa.mockResolvedValue({ ...SESSION, method: "totp" });
    render(<LoginForm />);

    fill("Password", "secret");
    submit();
    await screen.findByLabelText("Verification code");

    fill("Verification code", "  123456  ");
    submit();

    await waitFor(() =>
      expect(completeMfa).toHaveBeenCalledWith("challenge-123", "123456"),
    );
  });

  it("will not submit an empty code", async () => {
    // The button is disabled until something is typed, so there is nothing to
    // waste a round trip on.
    signIn.mockResolvedValue(CHALLENGE);
    render(<LoginForm />);

    fill("Password", "secret");
    submit();
    await screen.findByLabelText("Verification code");

    const button = screen.getByRole("button", { name: /verify and sign in/i });
    expect((button as HTMLButtonElement).disabled).toBe(true);

    fill("Verification code", "123456");
    expect(
      (screen.getByRole("button", { name: /verify and sign in/i }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("clears a rejected code so the next one starts clean", async () => {
    signIn.mockResolvedValue(CHALLENGE);
    completeMfa.mockRejectedValueOnce(new Error("That code is not valid."));
    render(<LoginForm />);

    fill("Password", "secret");
    submit();
    const codeField = await screen.findByLabelText("Verification code");

    fill("Verification code", "000000");
    submit();

    await screen.findByRole("alert");
    expect((codeField as HTMLInputElement).value).toBe("");
    expect(push).not.toHaveBeenCalled();
  });

  it("lets the member go back and re-enter the password", async () => {
    signIn.mockResolvedValue(CHALLENGE);
    render(<LoginForm />);

    fill("Password", "secret");
    submit();
    await screen.findByLabelText("Verification code");

    fireEvent.click(screen.getByRole("button", { name: /back to sign in/i }));

    expect(screen.getByLabelText("Password")).toBeDefined();
    expect(screen.queryByLabelText("Verification code")).toBeNull();
  });
});

describe("when policy requires MFA but the member has not enrolled", () => {
  it("explains what to do instead of asking for a code they cannot produce", async () => {
    // This is the difference between a dead end and a fixable problem, so the
    // component must not advance to the code step here.
    signIn.mockResolvedValue({
      mfaRequired: true,
      challengeToken: "",
      expiresAt: "",
      policyBlock: "Your organization requires multi-factor authentication.",
    });
    render(<LoginForm />);

    fill("Password", "secret");
    submit();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/requires multi-factor authentication/i);
    expect(screen.queryByLabelText("Verification code")).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });
});

describe("cross-links", () => {
  it("offers a sign-up link for people without an account", () => {
    // Signup plan test 14: login ↔ signup must navigate both ways.
    render(<LoginForm />);

    const link = screen.getByRole("link", { name: "Sign up" });
    expect(link.getAttribute("href")).toBe("/signup");
  });
});

describe("post-activation arrivals (Phase 7)", () => {
  /** The server's exact refusal for an unverified account (plan §9 row 3). */
  const UNVERIFIED =
    "Your email address has not been verified yet. Open the activation link " +
    "we sent you (or request a new one) and then sign in.";

  it("confirms the verified address when arriving from /login?verified=1", () => {
    render(<LoginForm verified />);

    const status = screen.getByRole("status");
    expect(status.textContent).toMatch(/has been verified/i);
    // It is a confirmation, so there must be nothing alarming beside it.
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers a fresh activation link when the refusal is the unverified one", async () => {
    signIn.mockRejectedValue(new Error(UNVERIFIED));
    resendVerification.mockResolvedValue({ status: "accepted" });
    render(<LoginForm />);

    fill("Password", "secret");
    submit();

    await screen.findByRole("alert"); // the refusal itself
    fireEvent.click(
      screen.getByRole("button", { name: /resend activation email/i }),
    );

    await waitFor(() =>
      expect(resendVerification).toHaveBeenCalledWith(
        "alex.morgan@worksphere.io",
      ),
    );

    const status = await screen.findByRole("status");
    // Non-committal copy: the server answers identically whether or not the
    // account exists, so the UI must not claim delivery (plan §5.5).
    expect(status.textContent).toMatch(/belongs to a WorkSphere account/i);

    // Resend authenticates nobody — the visitor still has to sign in.
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Password")).toBeDefined();
  });

  it("shows the rate-limit answer when resends are pushed back", async () => {
    signIn.mockRejectedValue(new Error(UNVERIFIED));
    resendVerification.mockRejectedValue(
      new ApiError(
        429,
        "Too many attempts. Please wait a moment and try again.",
        "rate_limited",
      ),
    );
    render(<LoginForm />);

    fill("Password", "secret");
    submit();
    await screen.findByRole("alert");
    fireEvent.click(
      screen.getByRole("button", { name: /resend activation email/i }),
    );

    // The refusal stays visible while the resend failure joins it — the
    // block must not swallow the reason it is on screen. Wait for the new
    // message specifically: an findAllByRole would resolve on the refusal
    // alone, which is already in the DOM at click time.
    const rateLimit = await screen.findByText(/too many attempts/i);
    expect(rateLimit.getAttribute("role")).toBe("alert");
    expect(screen.getAllByRole("alert").length).toBeGreaterThanOrEqual(2);
  });
});