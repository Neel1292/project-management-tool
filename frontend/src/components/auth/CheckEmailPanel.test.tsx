import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CheckEmailPanel } from "./CheckEmailPanel";
import { ApiError } from "@/lib/api/http";
import { authService } from "@/lib/services";

/**
 * The post-signup "check your email" screen.
 *
 * What is worth testing here is the *contract*, not the pixels:
 *
 *   - the resend posts the address it shows,
 *   - its confirmation stays non-committal (the server's answer is identical
 *     whether or not the account exists — plan §5.5),
 *   - a rate-limit rejection surfaces the server's message verbatim,
 *   - a malformed address never reaches the network.
 *
 * `authService` is replaced, so no HTTP happens; `ApiError` is the real class
 * so `messageOf` behaves exactly as it does in production.
 */
vi.mock("@/lib/services", () => ({
  authService: {
    resendVerification: vi.fn(),
  },
}));

const resendVerification = vi.mocked(authService.resendVerification);

beforeEach(() => {
  resendVerification.mockReset();
});

/** Submits the panel's resend control (the panel has no nested form). */
function clickResend(): void {
  fireEvent.click(
    screen.getByRole("button", { name: /resend activation email/i }),
  );
}

describe("CheckEmailPanel", () => {
  it("names the address the signup just used", () => {
    render(<CheckEmailPanel email="ada@example.com" />);

    expect(
      screen.getByRole("heading", { name: /check your email/i }),
    ).toBeDefined();
    expect(screen.getByText(/ada@example\.com/)).toBeDefined();
  });

  it("resends to the prefilled address and answers without confirming delivery", async () => {
    resendVerification.mockResolvedValue({ status: "accepted" });
    render(<CheckEmailPanel email="ada@example.com" />);

    clickResend();

    await waitFor(() =>
      expect(resendVerification).toHaveBeenCalledWith("ada@example.com"),
    );

    const status = await screen.findByRole("status");
    // The constant server answer, echoed without claiming an email exists —
    // same wording as the login guidance and ForgotPasswordForm.
    expect(status.textContent).toMatch(/belongs to a WorkSphere account/i);
    expect(status.textContent).toMatch(/spam folder/i);

    // Free for another attempt: the server owns the real cooldown (429).
    const button = screen.getByRole("button", {
      name: /resend activation email/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it("shows the server's rate-limit message when resends are pushed back", async () => {
    resendVerification.mockRejectedValue(
      new ApiError(
        429,
        "Too many attempts. Please wait a moment and try again.",
        "rate_limited",
      ),
    );
    render(<CheckEmailPanel email="ada@example.com" />);

    clickResend();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/too many attempts/i);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("refuses an invalid address without calling the API", async () => {
    // Arrived without ?email= — the field starts empty, so the first
    // validation to fire is the required-one.
    render(<CheckEmailPanel />);

    clickResend();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/enter your email/i);
    expect(resendVerification).not.toHaveBeenCalled();
  });

  it("disables the button while the request is in flight", async () => {
    let release: (value: { status: "accepted" }) => void = () => {};
    resendVerification.mockImplementation(
      () => new Promise((resolve) => { release = resolve; }),
    );
    render(<CheckEmailPanel email="ada@example.com" />);

    clickResend();

    const busy = await screen.findByRole("button", { name: /sending/i });
    expect((busy as HTMLButtonElement).disabled).toBe(true);

    release({ status: "accepted" });
    await screen.findByRole("status");
  });
});
