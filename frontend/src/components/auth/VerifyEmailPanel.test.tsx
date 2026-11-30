import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { VerifyEmailPanel } from "./VerifyEmailPanel";
import { ApiError } from "@/lib/api/http";
import { authService } from "@/lib/services";

/**
 * The activation-link consumer (`/verify-email?token=…`).
 *
 * The panel's whole job is to spend a single-use token exactly once and to
 * tell the truth about what happened:
 *
 *   verified   → hand off to /login?verified=1 (no session is issued here),
 *   400        → the server's one generic rejection + a way to get a new link,
 *   no network → a different failure entirely, with a retry — never be
 *                reported as a dead link.
 *
 * The StrictMode case is the load-bearing one: Next enables it by default, so
 * the mount effect runs twice in development. Without the panel's spent-token
 * ref, the second run would burn nothing and fail after the first succeeded.
 */
const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/verify-email",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

vi.mock("@/lib/services", () => ({
  authService: {
    verifyEmail: vi.fn(),
  },
}));

const verifyEmail = vi.mocked(authService.verifyEmail);

/** The server's single generic answer for any unusable link (400). */
const DEAD_LINK = new ApiError(
  400,
  "This verification link is invalid or has expired.",
  "bad_request",
);

beforeEach(() => {
  push.mockClear();
  verifyEmail.mockReset();
});

describe("VerifyEmailPanel", () => {
  it("spends the token once and hands off to the login screen", async () => {
    verifyEmail.mockResolvedValue({ status: "verified" });
    render(<VerifyEmailPanel token="raw-token" />);

    await waitFor(() => expect(push).toHaveBeenCalledWith("/login?verified=1"));

    expect(verifyEmail).toHaveBeenCalledTimes(1);
    expect(verifyEmail).toHaveBeenCalledWith("raw-token");
  });

  it("still spends it exactly once under StrictMode double-mounting", async () => {
    // Regression guard for the spent-token ref: React's dev double effect
    // must not turn one link into two requests (the second would fail —
    // single-use — and overwrite the success with a failure).
    verifyEmail.mockResolvedValue({ status: "verified" });
    render(
      <StrictMode>
        <VerifyEmailPanel token="raw-token" />
      </StrictMode>,
    );

    await waitFor(() => expect(push).toHaveBeenCalledWith("/login?verified=1"));
    expect(verifyEmail).toHaveBeenCalledTimes(1);
  });

  it("reports a dead link generically and offers a way to get a new one", async () => {
    verifyEmail.mockRejectedValue(DEAD_LINK);
    render(<VerifyEmailPanel token="already-used" />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/invalid or has expired/i);

    // Never authenticated anybody, and no pretending otherwise.
    expect(push).not.toHaveBeenCalled();

    const fresh = screen.getByRole("link", {
      name: /request a new activation link/i,
    });
    expect(fresh.getAttribute("href")).toBe("/signup/verify");
    expect(
      screen.getByRole("link", { name: /back to sign in/i }).getAttribute("href"),
    ).toBe("/login");
  });

  it("fails on sight when the link carries no token, without a request", async () => {
    render(<VerifyEmailPanel />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/invalid or has expired/i);
    expect(verifyEmail).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("treats a network failure as retryable, not as a dead link", async () => {
    verifyEmail.mockRejectedValueOnce(
      new Error("Cannot reach the WorkSphere API at http://localhost:4000/api."),
    );
    render(<VerifyEmailPanel token="raw-token" />);

    // A transport problem must not borrow the dead-link wording: the link
    // may be perfectly fine, the server just was not there.
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/cannot reach the worksphere api/i);
    expect(push).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("link", { name: /request a new activation link/i }),
    ).toBeNull();

    verifyEmail.mockResolvedValue({ status: "verified" });
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/login?verified=1"));
    expect(verifyEmail).toHaveBeenCalledTimes(2);
  });
});
