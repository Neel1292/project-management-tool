"use client";

import { WorkSphereWordmark } from "@/components/brand/WorkSphereLogo";
import type { NavItem } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

/**
 * Shared chrome for both sidebars.
 *
 * The common workspace and a project each need their own navigation, but they
 * should not each re-implement the sidebar *frame* — the fixed positioning, the
 * collapse toggle, the wordmark header, the active-item styling and the
 * collapsed-label rules. Those live here once, and each sidebar supplies only
 * its own links.
 *
 * That is what keeps `CommonSidebar` and `ProjectSidebar` from drifting into
 * near-duplicates of each other.
 */

/**
 * The sidebar container.
 *
 * `children` is the scrolling link list; `footer` is the pinned bottom area.
 * Passing the footer separately is what lets the project sidebar put its one
 * "Back to Workspace" action physically below a divider, outside the nav list.
 */
export function SidebarFrame({
  collapsed,
  onToggle,
  label,
  brandHref,
  header,
  children,
  footer,
}: {
  collapsed: boolean;
  onToggle: () => void;
  /** Accessible name for the `<nav>`, e.g. "Workspace" or "Project". */
  label: string;
  /**
   * Where the wordmark links to — the home of the *current* context.
   *
   * In the common shell that is the dashboard; inside a project it is that
   * project's overview. Making it context-aware means the brand anchor is never
   * a second, unlabelled way out of a project, which keeps "Back to Workspace"
   * genuinely the only exit.
   */
  brandHref: string;
  /** Rendered under the wordmark — the project identity block, if any. */
  header?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <aside
      className={cn(
        "fixed inset-y-0 left-0 z-30 flex flex-col border-r border-border bg-surface transition-[width] duration-200",
        collapsed ? "w-16" : "w-60",
      )}
    >
      {/* When collapsed the rail is 64px, which cannot fit the mark, the toggle
          and the header padding on one row (32 + 8 + 32 + 24 = 96px). The toggle
          becomes an edge tab that straddles the border instead of competing with
          the mark for the same 64px. */}
      <div
        className={cn(
          "relative flex h-14 items-center border-b border-border",
          collapsed ? "justify-center px-1" : "justify-between gap-2 px-3",
        )}
      >
        <Link href={brandHref} className="min-w-0 shrink-0">
          <WorkSphereWordmark compact={collapsed} />
        </Link>
        <button
          type="button"
          onClick={onToggle}
          className={cn(
            "inline-flex items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle hover:text-text",
            collapsed
              ? "absolute -right-3 top-1/2 size-6 -translate-y-1/2 border border-border bg-surface shadow-[var(--shadow-sm)]"
              : "size-8",
          )}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? (
            <ChevronRight className="size-3.5" />
          ) : (
            <ChevronLeft className="size-4" />
          )}
        </button>
      </div>

      {header}

      <nav
        aria-label={label}
        className="flex-1 space-y-0.5 overflow-y-auto p-2"
      >
        {children}
      </nav>

      {footer}
    </aside>
  );
}

/**
 * One navigation link.
 *
 * Handles the three states every sidebar item needs, identically in both
 * sidebars:
 *
 * - **active** — tinted background, primary text, `aria-current="page"`
 * - **expanded** — icon plus label
 * - **collapsed** — icon only, centred, with `title` *and* `aria-label` so the
 *   item still has an accessible name and a tooltip on hover
 */
export function SidebarLink({
  item,
  href,
  active,
  collapsed,
  tone = "default",
}: {
  item: NavItem;
  /** Fully-resolved URL. For project items this comes from `projectPath()`. */
  href: string;
  active: boolean;
  collapsed: boolean;
  /** `default` for in-context links; `muted` for the workspace-exit action. */
  tone?: "default" | "muted";
}) {
  const Icon = item.icon;

  return (
    <Link
      href={href}
      // Always present, not just when collapsed: it is what a screen reader uses
      // once the text label is removed from the collapsed DOM.
      title={item.label}
      aria-label={item.label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-[13px] font-medium transition-colors",
        active
          ? "bg-primary-soft text-primary"
          : tone === "muted"
            ? "text-text-muted hover:bg-surface-subtle hover:text-text"
            : "text-text-secondary hover:bg-surface-subtle hover:text-text",
        collapsed && "justify-center px-0",
      )}
    >
      <Icon className="size-4 shrink-0" />
      {!collapsed ? <span>{item.label}</span> : null}
    </Link>
  );
}