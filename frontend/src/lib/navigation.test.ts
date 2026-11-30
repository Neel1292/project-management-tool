import { describe, expect, it } from "vitest";

import {
  BACK_TO_WORKSPACE_LABEL,
  activeNavHref,
  COMMON_FOOTER_NAV,
  COMMON_NAV,
  isActivePath,
  PROJECTS_HOME,
  projectHome,
  projectPath,
  PROJECT_NAV,
  WORKSPACE_HOME,
} from "./navigation";

/**
 * Navigation configuration.
 *
 * These tests guard the *data* both sidebars render from. Most of them are
 * cheap invariants rather than behaviour, which is deliberate: a sidebar is
 * mostly a list, and the ways a list goes wrong — a dead route, a stray global
 * link, a missing exit — are exactly the things that never fail a build and are
 * only noticed by a member clicking the wrong thing.
 */

describe("route helpers", () => {
  it("builds a project path from an id and a slug", () => {
    expect(projectPath("proj-1", "board")).toBe("/projects/proj-1/board");
  });

  it("defaults to the project overview", () => {
    expect(projectPath("proj-1")).toBe("/projects/proj-1/overview");
    expect(projectHome("proj-1")).toBe("/projects/proj-1/overview");
  });

  it("keeps the project id in every generated path", () => {
    for (const item of PROJECT_NAV) {
      expect(projectPath("proj-42", item.href)).toContain("/projects/proj-42/");
    }
  });
});

describe("project navigation", () => {
  it("has no link to the common dashboard", () => {
    // The single most important rule in the whole feature. If a `/dashboard`
    // link ever appears here, a member inside a project would have two
    // competing "leave this context" destinations.
    const hrefs = PROJECT_NAV.map((item) => item.href);
    expect(hrefs).not.toContain(WORKSPACE_HOME);
    expect(hrefs).not.toContain("/");
  });

  it("cannot escape the project, because every href is a relative slug", () => {
    for (const item of PROJECT_NAV) {
      expect(item.href.startsWith("/")).toBe(false);
      expect(item.href).not.toContain("..");
      expect(item.href).not.toContain("dashboard");
    }
  });

  it("uses unique slugs", () => {
    const hrefs = PROJECT_NAV.map((item) => item.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("uses unique labels", () => {
    const labels = PROJECT_NAV.map((item) => item.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("covers the destinations that already have pages", () => {
    // Every project route that exists in the app must be reachable, so no
    // feature becomes unreachable by moving navigation into the sidebar.
    const expected = [
      "overview",
      "board",
      "tasks",
      "vault",
      "documents",
      "announcements",
      "activity",
      "integrations",
      "setup-guide",
      "settings",
    ];
    expect(PROJECT_NAV.map((item) => item.href).sort()).toEqual([...expected].sort());
  });

  it("names the project settings destination unambiguously", () => {
    // It sits next to a global "Settings" in other shells; inside a project the
    // label must not read as the organization one.
    expect(
      PROJECT_NAV.find((item) => item.href === "settings")?.label,
    ).toBe("Project Settings");
  });

  it("exposes exactly one workspace-exit label", () => {
    // The exit is rendered from BACK_TO_WORKSPACE_LABEL, not from PROJECT_NAV,
    // so the nav list must not also contain a competing exit entry.
    expect(BACK_TO_WORKSPACE_LABEL).toBe("Back to Workspace");
    expect(PROJECT_NAV.some((i) => i.label === BACK_TO_WORKSPACE_LABEL)).toBe(false);
  });
});

describe("common navigation", () => {
  it("targets absolute workspace routes", () => {
    for (const item of COMMON_NAV) {
      expect(item.href.startsWith("/")).toBe(true);
    }
  });

  it("includes the canonical dashboard and projects directory", () => {
    const hrefs = COMMON_NAV.map((item) => item.href);
    expect(hrefs).toContain(WORKSPACE_HOME);
    expect(hrefs).toContain(PROJECTS_HOME);
  });

  it("keeps the footer entries out of the main list", () => {
    const main = COMMON_NAV.map((item) => item.href);
    const footer = COMMON_FOOTER_NAV.map((item) => item.href);
    expect(footer.some((href) => main.includes(href))).toBe(false);
  });

  it("offers the Common Vault as a workspace destination, not a project one", () => {
    // The Common Vault holds workspace-wide secrets, so it must be reachable
    // from the common shell and must never appear inside a project, where the
    // label "Vault" already means that project's own secrets.
    const common = COMMON_NAV.find((item) => item.href === "/vault");
    expect(common?.label).toBe("Common Vault");

    const inProject = PROJECT_NAV.find((item) => item.href === "vault");
    expect(inProject?.label).toBe("Vault");
  });

  it("gives the footer an accessible name for each entry", () => {
    for (const item of COMMON_FOOTER_NAV) {
      expect(item.label.length).toBeGreaterThan(0);
    }
  });
});

describe("isActivePath", () => {
  it("matches the exact path", () => {
    expect(isActivePath("/dashboard", "/dashboard")).toBe(true);
  });

  it("matches nested paths, so a child page keeps its parent active", () => {
    expect(isActivePath("/projects/proj-1/board", "/projects/proj-1")).toBe(true);
  });

  it("does not match a sibling that merely shares a prefix string", () => {
    // `/settings-report` must not light up `/settings`.
    expect(isActivePath("/settings-report", "/settings")).toBe(false);
  });

  it("is false for an unrelated path", () => {
    expect(isActivePath("/team", "/documents")).toBe(false);
  });
});

describe("activeNavHref", () => {
  it("lights only Settings on the personal profile page", () => {
    // Organization (`/settings`) prefixes `/settings/profile`, so a plain
    // `isActivePath` per item used to highlight both footer entries at once.
    expect(activeNavHref("/settings/profile", COMMON_FOOTER_NAV)).toBe(
      "/settings/profile",
    );
  });

  it("lights only Organization on organization settings pages", () => {
    expect(activeNavHref("/settings", COMMON_FOOTER_NAV)).toBe("/settings");
    expect(activeNavHref("/settings/roles", COMMON_FOOTER_NAV)).toBe("/settings");
    expect(activeNavHref("/settings/security", COMMON_FOOTER_NAV)).toBe(
      "/settings",
    );
  });

  it("returns null when no entry matches, so no stale highlight survives", () => {
    expect(activeNavHref("/somewhere-else", COMMON_FOOTER_NAV)).toBe(null);
  });

  it("matches an exact top-level route in the main list", () => {
    expect(activeNavHref("/team", COMMON_NAV)).toBe("/team");
    expect(activeNavHref(WORKSPACE_HOME, COMMON_NAV)).toBe(WORKSPACE_HOME);
  });

  it("prefers the most specific entry when several match", () => {
    const items = [
      { href: "/a", label: "A", icon: COMMON_NAV[0].icon },
      { href: "/a/b", label: "B", icon: COMMON_NAV[0].icon },
      { href: "/a/b/c", label: "C", icon: COMMON_NAV[0].icon },
    ];
    expect(activeNavHref("/a/b/c/d", items)).toBe("/a/b/c");
    expect(activeNavHref("/a/b", items)).toBe("/a/b");
  });
});