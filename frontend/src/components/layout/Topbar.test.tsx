import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Topbar } from "./Topbar";
import { authService, projectService } from "@/lib/services";

/**
 * The top bar's three affordances: search, create, and help.
 *
 * ## What is worth testing here
 *
 * These buttons used to be decorative — a search box that opened nothing, a
 * Create button rendered for every role because a Promise is always truthy,
 * a Help button with no help behind it. The tests below pin the wiring itself:
 *
 *   `/` (outside a field)   → search dialog opens; inside a field it does not
 *   Escape                  → dialog closes again
 *   `project.create` false  → no Create button at all
 *   `project.create` true   → Create → New project → /projects/new
 *   Help                    → Privacy policy and Terms, pushed on the router
 *
 * `authService` and `projectService` are replaced, so no HTTP happens; the
 * router is faked with a recorded `push` so navigation is asserted rather
 * than assumed.
 */

const push = vi.fn();

/**
 * `next/navigation` is faked locally (as in LoginForm.test.tsx) rather than
 * relying on the global setup: this file needs the recorded `push` in scope,
 * and `SearchDialog` reads `usePathname` for its project-section entries.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push,
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

vi.mock("@/lib/services", () => ({
  authService: { can: vi.fn(), signOut: vi.fn() },
  projectService: { list: vi.fn() },
}));

const can = vi.mocked(authService.can);
const list = vi.mocked(projectService.list);

const PROPS = {
  breadcrumbs: [{ label: "Dashboard" }],
  user: { name: "Alex Morgan", initials: "AM" },
};

beforeEach(() => {
  push.mockClear();
  can.mockReset();
  // Default: every permission check resolves; individual tests narrow it.
  can.mockResolvedValue(true);
  list.mockReset().mockResolvedValue([]);
});

describe("search", () => {
  it("opens on `/` and lists workspace destinations", () => {
    render(<Topbar {...PROPS} />);

    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(document, { key: "/" });

    const dialog = screen.getByRole("dialog", { name: "Search WorkSphere" });
    expect(within(dialog).getByRole("option", { name: /Dashboard/ })).toBeTruthy();
  });

  it("does not open while the caret is in a text field", () => {
    render(<Topbar {...PROPS} />);

    const field = document.createElement("input");
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: "/" });

    expect(screen.queryByRole("dialog")).toBeNull();
    field.remove();
  });

  it("closes on Escape", () => {
    render(<Topbar {...PROPS} />);
    fireEvent.keyDown(document, { key: "/" });

    const dialog = screen.getByRole("dialog", { name: "Search WorkSphere" });
    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("announces the dialog relationship on the trigger", () => {
    render(<Topbar {...PROPS} />);

    const trigger = screen.getByRole("button", { name: /search worksphere/i });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("create", () => {
  it("is hidden when the member lacks project.create", async () => {
    can.mockResolvedValue(false);
    render(<Topbar {...PROPS} />);

    // The permission is async; wait for the resolved answer to land.
    await waitFor(() => {
      expect(can).toHaveBeenCalled();
    });
    expect(screen.queryByRole("button", { name: /create/i })).toBeNull();
  });

  it("opens the new-project flow when permitted", async () => {
    render(<Topbar {...PROPS} />);

    fireEvent.click(await screen.findByRole("button", { name: /create/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New project" }));

    expect(push).toHaveBeenCalledWith("/projects/new");
  });
});

describe("help", () => {
  it("links to the privacy policy and terms", async () => {
    render(<Topbar {...PROPS} />);

    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Privacy policy" }));
    expect(push).toHaveBeenCalledWith("/privacy");

    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /terms/i }));
    expect(push).toHaveBeenCalledWith("/terms");
  });
});
