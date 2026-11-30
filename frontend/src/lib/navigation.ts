/**
 * Navigation configuration and route helpers.
 *
 * ## Why this file exists
 *
 * The app has two shells — the common workspace and a project workspace — and
 * each needs its own navigation. Before this module the nav lists were written
 * out inline in two different components (`Sidebar` and `ProjectHeader`), so the
 * same route could be spelled two different ways and drift apart silently.
 *
 * Everything about "where can I go" now lives here instead:
 *
 * - `COMMON_NAV` — destinations reachable from any page in the workspace
 * - `PROJECT_NAV` — destinations inside one project
 * - `projectPath()` — builds a project URL from an id and a slug
 *
 * A sidebar is then just a renderer for one of these lists, and a test can
 * assert against the same data the UI renders.
 *
 * ## The one rule this module enforces
 *
 * `PROJECT_NAV` deliberately contains **no** `/dashboard` link. Inside a project,
 * "Overview" is the landing page; the common dashboard is reached only through
 * the single "Back to Workspace" action at the bottom of the project sidebar.
 * Keeping that out of the data — rather than filtering it out in the component —
 * means it cannot reappear by accident.
 */

import {
  Activity,
  Bell,
  Building2,
  FileText,
  FolderKanban,
  KeyRound,
  LayoutDashboard,
  Link2,
  ListTodo,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";

/** One navigation entry. */
export interface NavItem {
  /** Path template. For project items this is a slug, not a full path. */
  readonly href: string;
  readonly label: string;
  readonly icon: LucideIcon;
}

/**
 * The canonical common-workspace dashboard.
 *
 * Both the common sidebar's Dashboard item and the project sidebar's
 * "Back to Workspace" action point here, so there is exactly one definition of
 * where the workspace lives.
 */
export const WORKSPACE_HOME = "/dashboard";

/** Projects directory — the entry point into every project workspace. */
export const PROJECTS_HOME = "/projects";

/**
 * Build a URL inside a project.
 *
 * Every project link goes through here, which is what guarantees the project id
 * is never dropped or hand-typed inconsistently.
 */
export function projectPath(projectId: string, slug = "overview"): string {
  return `${PROJECTS_HOME}/${projectId}/${slug}`;
}

/** Absolute path of a project workspace, or of its overview page. */
export function projectHome(projectId: string): string {
  return projectPath(projectId, "overview");
}

/* ------------------------------------------------ common workspace nav -- */

/**
 * Global destinations.
 *
 * Rendered in the common shell only. Every entry here is a top-level workspace
 * route, so none of them appear inside a project.
 */
export const COMMON_NAV: readonly NavItem[] = [
  { href: WORKSPACE_HOME, label: "Dashboard", icon: LayoutDashboard },
  { href: "/my-work", label: "My Work", icon: ListTodo },
  { href: PROJECTS_HOME, label: "Projects", icon: FolderKanban },
  { href: "/team", label: "Team", icon: Users },
  { href: "/documents", label: "Documents", icon: FileText },
  // The Common Vault is a workspace-wide surface, so it lives in the common
  // nav — never in PROJECT_NAV, where it would wrongly suggest the secrets
  // belong to one project.
  { href: "/vault", label: "Common Vault", icon: KeyRound },
  { href: "/reports", label: "Reports", icon: ListTodo },
  { href: "/integrations", label: "Integrations", icon: Link2 },
  { href: "/notifications", label: "Notifications", icon: Bell },
] as const;

/** Organization-scoped entries, shown in the common sidebar footer. */
export const COMMON_FOOTER_NAV: readonly NavItem[] = [
  { href: "/settings", label: "Organization", icon: Building2 },
  { href: "/settings/profile", label: "Settings", icon: Settings },
] as const;

/* ---------------------------------------------------- project workspace -- */

/**
 * Project-scoped destinations.
 *
 * `href` is a **slug** relative to the project, resolved by `projectPath()`. That
 * is why these cannot point outside the project by accident.
 *
 * Ordering is intentional: the things a member opens most (Overview, Board,
 * Tasks) come first, then the content and collaboration surfaces, then the
 * administrative ones.
 */
export const PROJECT_NAV: readonly NavItem[] = [
  { href: "overview", label: "Overview", icon: LayoutDashboard },
  { href: "board", label: "Board", icon: FolderKanban },
  { href: "tasks", label: "Tasks", icon: ListTodo },
  { href: "vault", label: "Vault", icon: KeyRound },
  { href: "documents", label: "Documents", icon: FileText },
  { href: "announcements", label: "Announcements", icon: Bell },
  { href: "activity", label: "Activity", icon: Activity },
  { href: "integrations", label: "Integrations", icon: Link2 },
  { href: "setup-guide", label: "Setup Guide", icon: FileText },
  { href: "settings", label: "Project Settings", icon: Settings },
] as const;

/** Label for the single workspace-exit action at the bottom of the project sidebar. */
export const BACK_TO_WORKSPACE_LABEL = "Back to Workspace";

/* --------------------------------------------------------- active state -- */

/**
 * Whether a nav entry is the current page.
 *
 * An entry matches its own path and anything nested beneath it, so
 * `/projects/p1/tasks` keeps "Tasks" active. Exact comparison is used first so
 * that sibling routes such as `/settings` and `/settings/profile` do not both
 * light up.
 */
export function isActivePath(pathname: string, href: string): boolean {
  if (pathname === href) return true;
  return pathname.startsWith(`${href}/`);
}

/**
 * The single entry that should read as active for a pathname.
 *
 * `isActivePath` alone lights up every entry that prefixes the current route,
 * which is wrong whenever two entries nest: the footer's Organization
 * (`/settings`) also matches `/settings/profile`, so both footer items used to
 * highlight together on the profile page. Picking the most specific match —
 * longest href wins — is what makes exactly one entry active per list, no matter
 * how the routes are grouped.
 *
 * Returns `null` when nothing in the list matches, so callers can clear the
 * active state instead of keeping a stale highlight from a previous route.
 */
export function activeNavHref(
  pathname: string,
  items: readonly NavItem[],
): string | null {
  let winner: NavItem | null = null;
  for (const item of items) {
    if (!isActivePath(pathname, item.href)) continue;
    if (winner === null || item.href.length > winner.href.length) {
      winner = item;
    }
  }
  return winner?.href ?? null;
}