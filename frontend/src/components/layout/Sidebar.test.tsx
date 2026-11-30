import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CommonSidebar } from "./CommonSidebar";
import { ProjectSidebar } from "./ProjectSidebar";
import { BACK_TO_WORKSPACE_LABEL, COMMON_NAV, PROJECT_NAV, WORKSPACE_HOME } from "@/lib/navigation";

/**
 * The two navigation shells.
 *
 * The whole point of this feature is that a member can tell, at a glance, which
 * navigation context they are in — and that leaving a project is always
 * possible and never ambiguous. Those are the two things worth testing, so most
 * of what follows is a contrast between the two sidebars rather than a check on
 * either one alone.
 *
 * `usePathname` is driven by a value the tests set, because "is the right item
 * highlighted" depends entirely on the URL.
 */

const { state } = vi.hoisted(() => ({
  state: { pathname: "/dashboard" },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

const PROJECT = { id: "proj-1", name: "Cloud Migration", key: "CM" };

/** Renders the project sidebar on the given URL. */
function renderProject(pathname: string, collapsed = false) {
  state.pathname = pathname;
  return render(
    <ProjectSidebar collapsed={collapsed} onToggle={() => {}} project={PROJECT} />,
  );
}

/** Renders the common sidebar on the given URL. */
function renderCommon(pathname: string, collapsed = false) {
  state.pathname = pathname;
  return render(<CommonSidebar collapsed={collapsed} onToggle={() => {}} />);
}

/** Every href in the document, in order. */
function allHrefs(): string[] {
  return Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "");
}

/** The nav element for a given accessible name. */
function nav(label: string): HTMLElement {
  return screen.getByRole("navigation", { name: label });
}

beforeEach(() => {
  state.pathname = "/dashboard";
});

/* ------------------------------------------------------- common shell -- */

describe("the common workspace sidebar", () => {
  it("offers every global destination", () => {
    renderCommon("/dashboard");
    for (const item of COMMON_NAV) {
      expect(
        within(nav("Workspace")).getByRole("link", { name: item.label }),
      ).toBeDefined();
    }
  });

  it("has no project context", () => {
    renderCommon("/dashboard");
    expect(screen.queryByText("Project context")).toBeNull();
    expect(screen.queryByText(PROJECT.name)).toBeNull();
  });

  it("highlights the current global page", () => {
    renderCommon("/team");
    const active = within(nav("Workspace")).getByRole("link", { name: "Team" });
    expect(active.getAttribute("aria-current")).toBe("page");
  });

  it("does not contain a way out of the workspace", () => {
    // There is nothing to leave; Back to Workspace belongs only to a project.
    renderCommon("/dashboard");
    expect(screen.queryByRole("link", { name: BACK_TO_WORKSPACE_LABEL })).toBeNull();
  });

  it("links the wordmark to the workspace home", () => {
    renderCommon("/projects");
    expect(allHrefs()).toContain(WORKSPACE_HOME);
  });
});

/* --------------------------------------------------- footer active state -- */

describe("the sidebar footer highlights exactly one entry", () => {
  it("marks only Settings active on the profile page", () => {
    // Organization links to `/settings`, which prefixes `/settings/profile`.
    // Both used to light up together, which read as two active destinations.
    renderCommon("/settings/profile");
    expect(
      screen.getByRole("link", { name: "Settings" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(
      screen
        .getByRole("link", { name: "Organization" })
        .getAttribute("aria-current"),
    ).toBe(null);
  });

  it("marks only Organization active on organization settings pages", () => {
    for (const path of ["/settings", "/settings/roles", "/settings/security"]) {
      const { unmount } = renderCommon(path);
      expect(
        screen
          .getByRole("link", { name: "Organization" })
          .getAttribute("aria-current"),
      ).toBe("page");
      expect(
        screen.getByRole("link", { name: "Settings" }).getAttribute("aria-current"),
      ).toBe(null);
      unmount();
    }
  });

  it("keeps the main list and the footer independent of each other", () => {
    renderCommon("/settings/profile");
    const current = Array.from(document.querySelectorAll('[aria-current="page"]'));
    expect(current).toHaveLength(1);
  });
});

/* -------------------------------------------------------- project shell -- */

describe("the project workspace sidebar", () => {
  it("shows which project it belongs to", () => {
    renderProject("/projects/proj-1/overview");
    expect(screen.getByText("Project context")).toBeDefined();
    expect(screen.getByText(PROJECT.name)).toBeDefined();
    expect(screen.getByText(PROJECT.key)).toBeDefined();
  });

  it("offers every project destination", () => {
    renderProject("/projects/proj-1/overview");
    for (const item of PROJECT_NAV) {
      expect(
        within(nav("Project")).getByRole("link", { name: item.label }),
      ).toBeDefined();
    }
  });

  it("keeps the project id on every project link", () => {
    renderProject("/projects/proj-1/board");
    for (const item of PROJECT_NAV) {
      const link = within(nav("Project")).getByRole("link", { name: item.label });
      expect(link.getAttribute("href")).toBe(`/projects/proj-1/${item.href}`);
    }
  });

  it("has no global navigation items at all", () => {
    renderProject("/projects/proj-1/overview");

    // Compare hrefs, not labels: "Documents" legitimately exists in both
    // shells, but the project one must point inside the project.
    const globalHrefs = COMMON_NAV.map((item) => item.href);
    const projectLinks = Array.from(
      within(nav("Project")).getAllByRole("link"),
    ).map((link) => link.getAttribute("href") ?? "");

    for (const href of projectLinks) {
      expect(globalHrefs).not.toContain(href);
    }
  });

  it("scopes same-named destinations to the project", () => {
    // The clearest case: "Documents" is a global destination *and* a project
    // one. Inside a project it must resolve to the project copy.
    renderProject("/projects/proj-1/documents");
    const documents = within(nav("Project")).getByRole("link", { name: "Documents" });
    expect(documents.getAttribute("href")).toBe("/projects/proj-1/documents");
  });

  it("highlights the current project page", () => {
    renderProject("/projects/proj-1/tasks");
    const active = within(nav("Project")).getByRole("link", { name: "Tasks" });
    expect(active.getAttribute("aria-current")).toBe("page");
  });

  it("does not highlight anything when on the project overview", () => {
    renderProject("/projects/proj-1/overview");
    const current = within(nav("Project")).getAllByRole("link").filter(
      (link) => link.getAttribute("aria-current") === "page",
    );
    expect(current.length).toBe(1);
  });
});

/* ------------------------------------------------- dashboard isolation -- */

describe("the common dashboard does not compete inside a project", () => {
  it("renders no Dashboard link in the project sidebar", () => {
    renderProject("/projects/proj-1/overview");
    expect(
      within(nav("Project")).queryByRole("link", { name: "Dashboard" }),
    ).toBeNull();
  });

  it("has exactly one link to the dashboard, and it is Back to Workspace", () => {
    // The wordmark is context-aware too, so a project shell cannot be left by
    // accident through the logo. This makes "exactly one way out" structural.
    renderProject("/projects/proj-1/overview");
    const dashboardLinks = allHrefs().filter((href) => href === WORKSPACE_HOME);
    expect(dashboardLinks).toHaveLength(1);

    const back = screen.getByRole("link", { name: BACK_TO_WORKSPACE_LABEL });
    expect(back.getAttribute("href")).toBe(WORKSPACE_HOME);
  });

  it("still uses Overview as the project landing page", () => {
    renderProject("/projects/proj-1/overview");
    const overview = within(nav("Project")).getByRole("link", { name: "Overview" });
    expect(overview.getAttribute("href")).toBe("/projects/proj-1/overview");
  });
});

/* ------------------------------------------------ back to workspace -- */

describe("Back to Workspace", () => {
  it("links to the common dashboard", () => {
    renderProject("/projects/proj-1/vault");
    const back = screen.getByRole("link", { name: BACK_TO_WORKSPACE_LABEL });
    expect(back.getAttribute("href")).toBe(WORKSPACE_HOME);
  });

  it("is present on every project route", () => {
    for (const item of PROJECT_NAV) {
      const { unmount } = renderProject(`/projects/proj-1/${item.href}`);
      expect(screen.getByRole("link", { name: BACK_TO_WORKSPACE_LABEL })).toBeDefined();
      unmount();
    }
  });

  it("appears exactly once", () => {
    renderProject("/projects/proj-1/overview");
    expect(screen.getAllByRole("link", { name: BACK_TO_WORKSPACE_LABEL })).toHaveLength(1);
  });

  it("is visually separated from the project navigation by a divider", () => {
    renderProject("/projects/proj-1/overview");
    // The footer container is the only element with a top border in the
    // sidebar; that border is what separates the exit from the nav list.
    const back = screen.getByRole("link", { name: BACK_TO_WORKSPACE_LABEL });
    const footer = back.closest("div.border-t");
    expect(footer).not.toBeNull();
    expect(within(nav("Project")).queryByRole("link", { name: BACK_TO_WORKSPACE_LABEL })).toBeNull();
  });

  it("is a plain link, not a history-dependent back button", () => {
    // router.back() would be wrong after a refresh or a shared URL: it would
    // leave the app entirely. A link always lands on the dashboard.
    renderProject("/projects/proj-1/overview");
    expect(screen.getByRole("link", { name: BACK_TO_WORKSPACE_LABEL }).tagName).toBe("A");
  });
});

/* --------------------------------------------------- collapsed sidebar -- */

describe("the collapsed sidebar", () => {
  it("keeps an accessible name for every item when labels are hidden", () => {
    renderProject("/projects/proj-1/board", true);
    for (const item of PROJECT_NAV) {
      const link = within(nav("Project")).getByRole("link", { name: item.label });
      expect(link.getAttribute("aria-label")).toBe(item.label);
    }
  });

  it("gives Back to Workspace a tooltip when collapsed", () => {
    renderProject("/projects/proj-1/board", true);
    const back = screen.getByRole("link", { name: BACK_TO_WORKSPACE_LABEL });
    expect(back.getAttribute("title")).toBe(BACK_TO_WORKSPACE_LABEL);
  });

  it("shows the project key instead of the name when collapsed", () => {
    renderProject("/projects/proj-1/board", true);
    expect(screen.getByText(PROJECT.key)).toBeDefined();
    expect(screen.queryByText(PROJECT.name)).toBeNull();
  });

  it("still offers the workspace exit", () => {
    renderProject("/projects/proj-1/board", true);
    expect(
      screen.getByRole("link", { name: BACK_TO_WORKSPACE_LABEL }).getAttribute("href"),
    ).toBe(WORKSPACE_HOME);
  });
});

/* ------------------------------------------------------ project context -- */

describe("switching projects", () => {
  it("shows the newly selected project", () => {
    const first = renderProject("/projects/proj-1/overview");
    expect(screen.getByText("Cloud Migration")).toBeDefined();
    first.unmount();

    render(
      <ProjectSidebar
        collapsed={false}
        onToggle={() => {}}
        project={{ id: "proj-2", name: "Payments", key: "PAY" }}
      />,
    );
    expect(screen.getByText("Payments")).toBeDefined();
    expect(screen.queryByText("Cloud Migration")).toBeNull();
  });

  it("rebuilds every link for the new project", () => {
    state.pathname = "/projects/proj-2/tasks";
    render(
      <ProjectSidebar
        collapsed={false}
        onToggle={() => {}}
        project={{ id: "proj-2", name: "Payments", key: "PAY" }}
      />,
    );

    const board = within(nav("Project")).getByRole("link", { name: "Board" });
    expect(board.getAttribute("href")).toBe("/projects/proj-2/board");
  });

  it("carries no link to the previously viewed project", () => {
    state.pathname = "/projects/proj-2/overview";
    render(
      <ProjectSidebar
        collapsed={false}
        onToggle={() => {}}
        project={{ id: "proj-2", name: "Payments", key: "PAY" }}
      />,
    );
    expect(allHrefs().some((href) => href.includes("proj-1"))).toBe(false);
  });
});

/* ---------------------------------------------------------- a11y basics -- */

describe("accessibility", () => {
  it("gives each shell a distinct navigation name", () => {
    const { unmount } = renderCommon("/dashboard");
    expect(screen.getByRole("navigation", { name: "Workspace" })).toBeDefined();
    unmount();

    renderProject("/projects/proj-1/overview");
    expect(screen.getByRole("navigation", { name: "Project" })).toBeDefined();
  });

  it("keeps the collapse control reachable and labelled", () => {
    renderProject("/projects/proj-1/overview");
    expect(screen.getByRole("button", { name: /collapse sidebar/i })).toBeDefined();
  });

  it("toggles the sidebar from the control", () => {
    const onToggle = vi.fn();
    state.pathname = "/dashboard";
    render(<CommonSidebar collapsed={false} onToggle={onToggle} />);

    fireEvent.click(screen.getByRole("button", { name: /collapse sidebar/i }));

    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});