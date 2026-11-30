"use client";

import { CommonSidebar } from "@/components/layout/CommonSidebar";
import { ProjectSidebar, type ProjectContext } from "@/components/layout/ProjectSidebar";
import { Topbar } from "@/components/layout/Topbar";
import { projectHome, WORKSPACE_HOME } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { usePathname } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";

function titleCase(segment: string) {
  return segment
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * The application frame: one sidebar, one topbar, one content area.
 *
 * ## Shell selection is a prop, not client state
 *
 * `projectContext` is supplied by the route's layout — `(dashboard)/layout.tsx`
 * omits it, `projects/[projectId]/layout.tsx` passes it. Because that decision
 * lives in the router's layout tree rather than in this component's state, the
 * correct sidebar follows the URL automatically: direct links, refreshes and
 * browser back/forward all resolve to the right shell without any bookkeeping
 * here that could fall out of sync.
 */
export function AppShell({
  children,
  user,
  projectContext,
  breadcrumbs: breadcrumbOverride,
}: {
  children: ReactNode;
  user: { name: string; initials: string };
  projectContext?: ProjectContext | null;
  breadcrumbs?: { label: string; href?: string }[];
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const breadcrumbs = useMemo(() => {
    if (breadcrumbOverride) return breadcrumbOverride;
    const crumbs: { label: string; href?: string }[] = [
      { label: "WorkSphere", href: WORKSPACE_HOME },
    ];
    const parts = pathname.split("/").filter(Boolean);
    let href = "";
    for (const part of parts) {
      href += `/${part}`;
      if (part.startsWith("proj-") && projectContext) {
        crumbs.push({
          label: projectContext.name,
          href: projectHome(projectContext.id),
        });
        continue;
      }
      crumbs.push({
        label: titleCase(part),
        href,
      });
    }
    if (crumbs.length > 1) {
      crumbs[crumbs.length - 1] = { label: crumbs[crumbs.length - 1].label };
    }
    return crumbs;
  }, [breadcrumbOverride, pathname, projectContext]);

  /**
   * Renders the sidebar that belongs to the current shell.
   *
   * A function rather than a variable so both branches are ordinary elements —
   * no `null` placeholder that a future edit could forget to handle.
   */
  const renderSidebar = (collapsedState: boolean) =>
    projectContext ? (
      <ProjectSidebar
        collapsed={collapsedState}
        onToggle={() => setCollapsed((v) => !v)}
        project={projectContext}
      />
    ) : (
      <CommonSidebar
        collapsed={collapsedState}
        onToggle={() => setCollapsed((v) => !v)}
      />
    );

  return (
    <div className="min-h-screen bg-canvas">
      <div className="hidden lg:block">{renderSidebar(collapsed)}</div>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-text/40"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 w-60 shadow-lg">
            {renderSidebar(false)}
          </div>
        </div>
      ) : null}

      <div
        className={cn(
          "min-h-screen transition-[padding] duration-200",
          collapsed ? "lg:pl-16" : "lg:pl-60",
        )}
      >
        <Topbar
          breadcrumbs={breadcrumbs}
          user={user}
          onMenuClick={() => setMobileOpen(true)}
        />
        <main className="px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
