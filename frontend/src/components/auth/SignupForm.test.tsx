import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SignupForm } from "./SignupForm";
import { authService } from "@/lib/services";

/**
 * The account-creation form.
 *
 * ## What is worth testing here
 *
 * The form's job is to *refuse the wrong thing* and *route the right thing*,
 * so the tests follow those two edges:
 *
 *   nothing preselected        → the explicit account-type choice is real
 *   structural mistake         → blocked client-side, no request, focus moved
 *   organization chosen        → the extra fields appear (and only then)
 *   server accepts             → routed to verification, never a dashboard
 *   server rejects             → its message is shown, nobody is signed in
 *
 * Password *strength* is deliberately not asserted as a blocker: the plan made
 * it advisory because the server owns the policy (an admin can relax it). One
 * test pins that decision so nobody later "fixes" it into a hard gate.
 *
 * `authService` is replaced, so no HTTP happens; the component's own logic —
 * which fields show, what is blocked, where it routes — is real.
 */

const push = vi.fn();

/** Only `next/navigation` needs faking; `next/link` is handled globally. */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/signup",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

vi.mock("@/lib/services", () => ({
  authService: {
    signUp: vi.fn(),
  },
}));

const signUp = vi.mocked(authService.signUp);

/** The answer the API gives when signup succeeds. */
const PENDING = { status: "verification_pending" as const };

/** Submits the form by event — one form here, so a selector cannot mislead. */
function submit(): void {
  const form = document.querySelector("form");
  expect(form).not.toBeNull();
  fireEvent.submit(form!);
}

/** Types into the field with the given accessible label. */
function fill(label: RegExp | string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** Ticks the terms checkbox. */
function acceptTerms(): void {
  fireEvent.click(screen.getByRole("checkbox"));
}

/** Picks an account type by its card title. */
function choose(type: "Individual" | "Organization"): void {
  fireEvent.click(
    screen.getByRole("radio", { name: new RegExp(`^${type}`) }),
  );
}

/**
 * Fills everything except the account type — the one choice that must always
 * be made explicitly. Each test picks (or pointedly does not pick) it, so the
 * behaviour under test is never buried in a shared helper.
 */
function fillCommonFields(): void {
  fill("Name", "Ada Lovelace");
  fill("Email", "ada@example.com");
  fill("Password", "Str0ng!Passw0rd");
  fill("Confirm password", "Str0ng!Passw0rd");
  acceptTerms();
}

beforeEach(() => {
  push.mockClear();
  signUp.mockReset();
});

describe("the account-type choice", () => {
  it("offers both types and preselects neither", () => {
    render(<SignupForm />);

    // Never inferred from anything — not the email domain, not a default.
    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(radios).toHaveLength(2);
    expect(radios.every((radio) => !radio.checked)).toBe(true);
    expect(screen.getByRole("radio", { name: /^Individual/ })).toBeDefined();
    expect(screen.getByRole("radio", { name: /^Organization/ })).toBeDefined();
  });

  it("blocks submit until a type is chosen and focuses the choice", async () => {
    signUp.mockResolvedValue(PENDING);
    render(<SignupForm />);

    fillCommonFields();
    submit();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/choose individual or organization/i);
    expect(signUp).not.toHaveBeenCalled();
    // The keyboard lands on the first option instead of nowhere.
    expect(document.activeElement).toBe(
      screen.getByRole("radio", { name: /^Individual/ }),
    );
  });

  it("shows organization fields only while Organization is selected", () => {
    render(<SignupForm />);

    expect(screen.queryByLabelText("Organization name")).toBeNull();
    expect(screen.queryByLabelText("Your role")).toBeNull();

    choose("Organization");
    expect(screen.getByLabelText("Organization name")).toBeDefined();
    const role = screen.getByLabelText("Your role") as HTMLSelectElement;
    // Only the two senior roles exist as options — no member, no viewer, no
    // way to type a different one.
    expect(Array.from(role.options).map((option) => option.value)).toEqual([
      "admin",
      "project_manager",
    ]);

    choose("Individual");
    expect(screen.queryByLabelText("Organization name")).toBeNull();
    expect(screen.queryByLabelText("Your role")).toBeNull();
  });
});

describe("client-side validation", () => {
  it("rejects an unparseable email without a request", async () => {
    render(<SignupForm />);

    choose("Individual");
    fillCommonFields();
    fill("Email", "not-an-email");
    submit();

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByText("Enter a valid email address.")).toBeDefined();
    expect(signUp).not.toHaveBeenCalled();
  });

  it("blocks a confirmation that does not repeat the password", async () => {
    render(<SignupForm />);

    choose("Individual");
    fillCommonFields();
    fill("Confirm password", "Different!123");
    submit();

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByText("Passwords do not match.")).toBeDefined();
    expect(signUp).not.toHaveBeenCalled();
  });

  it("blocks submission until the terms are accepted", async () => {
    render(<SignupForm />);

    choose("Individual");
    fillCommonFields();
    fireEvent.click(screen.getByRole("checkbox")); // untick again
    submit();

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(signUp).not.toHaveBeenCalled();
  });

  it("requires an organization name for an Organization account", async () => {
    render(<SignupForm />);

    choose("Organization");
    fillCommonFields();
    submit();

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByText("Enter your organization name.")).toBeDefined();
    expect(signUp).not.toHaveBeenCalled();
  });

  it("clears a field's error as soon as it is fixed", async () => {
    render(<SignupForm />);

    choose("Individual");
    fillCommonFields();
    fill("Email", "not-an-email");
    submit();
    expect(await screen.findByText("Enter a valid email address.")).toBeDefined();

    // Errors are derived from the values, not latched on first failure.
    fill("Email", "ada@example.com");
    expect(screen.queryByText("Enter a valid email address.")).toBeNull();
  });
});

describe("password guidance", () => {
  it("tracks each rule and announces which are met", () => {
    render(<SignupForm />);
    const guidance = document.getElementById("password-guidance")!;

    // The list is linked to the field, so it is read with the password prompt.
    expect(
      screen.getByLabelText("Password").getAttribute("aria-describedby"),
    ).toBe("password-guidance");

    expect(guidance.textContent).toMatch(/12 or more characters \(not met\)/);
    fill("Password", "Str0ng!Passw0rd");
    expect(guidance.textContent).toMatch(/12 or more characters \(met\)/);
    expect(guidance.textContent).toMatch(/An uppercase letter \(met\)/);
  });

  it("keeps the password masked by default with a reveal toggle", () => {
    render(<SignupForm />);

    const field = screen.getByLabelText("Password") as HTMLInputElement;
    expect(field.type).toBe("password");

    const toggle = screen.getAllByRole("button", {
      name: "Show password",
    })[0];
    fireEvent.click(toggle);
    expect(field.type).toBe("text");
  });

  it("stays advisory — a weak password is still submitted", async () => {
    // The client mirrors the *default* policy as guidance only: an admin can
    // relax the real policy server-side, so a hard block here would lock out
    // members whose organization allows weaker passwords. The server rejects
    // if its policy says so, and that message is shown as-is.
    signUp.mockResolvedValue(PENDING);
    render(<SignupForm />);

    choose("Individual");
    fill("Name", "Ada Lovelace");
    fill("Email", "ada@example.com");
    fill("Password", "abc");
    fill("Confirm password", "abc");
    acceptTerms();
    submit();

    await waitFor(() => expect(signUp).toHaveBeenCalledTimes(1));
  });
});

describe("submitting", () => {
  it("creates an individual account and routes to verification", async () => {
    signUp.mockResolvedValue(PENDING);
    render(<SignupForm />);

    choose("Individual");
    fillCommonFields();
    submit();

    await waitFor(() =>
      expect(signUp).toHaveBeenCalledWith({
        accountType: "individual",
        name: "Ada Lovelace",
        email: "ada@example.com",
        password: "Str0ng!Passw0rd",
        confirmPassword: "Str0ng!Passw0rd",
        acceptTerms: true,
      }),
    );
    // Never a dashboard: signup issues no session.
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/signup/verify?email=ada%40example.com",
      ),
    );
  });

  it("creates an organization account with the chosen senior role", async () => {
    signUp.mockResolvedValue(PENDING);
    render(<SignupForm />);

    choose("Organization");
    fillCommonFields();
    fill("Organization name", "Acme Inc.");
    fireEvent.change(screen.getByLabelText("Your role"), {
      target: { value: "project_manager" },
    });
    submit();

    await waitFor(() =>
      expect(signUp).toHaveBeenCalledWith(
        expect.objectContaining({
          accountType: "organization",
          organizationName: "Acme Inc.",
          role: "project_manager",
        }),
      ),
    );
    await waitFor(() => expect(push).toHaveBeenCalled());
  });

  it("shows the server's failure and stays put", async () => {
    signUp.mockRejectedValue(new Error("An account with this email exists."));
    render(<SignupForm />);

    choose("Individual");
    fillCommonFields();
    submit();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/account with this email exists/i);
    expect(push).not.toHaveBeenCalled();
  });

  it("disables the button and says so while the request is in flight", async () => {
    // Prevents a double submit creating two accounts.
    let release: (value: typeof PENDING) => void = () => {};
    signUp.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );

    render(<SignupForm />);
    choose("Individual");
    fillCommonFields();
    submit();

    const button = await screen.findByRole("button", {
      name: /creating account/i,
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);

    release(PENDING);
    await waitFor(() => expect(push).toHaveBeenCalled());
  });
});

describe("cross-links", () => {
  it("links back to sign in for people who already have an account", () => {
    render(<SignupForm />);

    const link = screen.getByRole("link", { name: "Log in" });
    expect(link.getAttribute("href")).toBe("/login");
  });
});
