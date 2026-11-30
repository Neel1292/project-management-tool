"use client";

import { SidebarFrame, SidebarLink } from "@/components/layout/SidebarFrame";
import {
  BACK_TO_WORKSPACE_LABEL,
  isActivePath,
  projectHome,
  projectPath,
  PROJECT_NAV,
  WORKSPACE_HOME,
  type NavItem,
} from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Project identity handed down from the project layout. */
export interface ProjectContext {
  id: string;
  name: string;
  key: string;
}

/**
 * The project workspace sidebar.
 *
 * Shown for every route under `/projects/[projectId]`. It answers "where can I
 * go inside *this* project", and nothing else.
 *
 * ## Two rules this component is responsible for
 *
 * 1. **No competing Dashboard.** Every link is built from `projectPath()`, so a
 *    project destination is always inside the project. The common dashboard is
 *    reachable only through "Back to Workspace" below.
 * 2. **Exactly one way out.** The workspace-exit action is rendered once, alone
 *    in the footer beneath a divider, so a member is never unsure how to leave.
 *    It is a plain link to the workspace home — not a history-dependent back
 *    button, which would be wrong after a refresh or a shared URL.
 */
export function ProjectSidebar({
  collapsed,
  onToggle,
  project,
}: {
  collapsed: boolean;
  onToggle: () => void;
  project: ProjectContext;
}) {
  const pathname = usePathname();

  const backToWorkspace: NavItem = {
    href: WORKSPACE_HOME,
    label: BACK_TO_WORKSPACE_LABEL,
    icon: ArrowLeft,
  };

  return (
    <SidebarFrame
      collapsed={collapsed}
      onToggle={onToggle}
      label="Project"
      brandHref={projectHome(project.id)}
      header={<ProjectIdentity project={project} collapsed={collapsed} />}
      footer={
        <div className="border-t border-border p-2">
          <SidebarLink
            item={backToWorkspace}
            href={WORKSPACE_HOME}
            active={false}
            collapsed={collapsed}
            tone="muted"
          />
        </div>
      }
    >
      {PROJECT_NAV.map((item) => {
        const href = projectPath(project.id, item.href);
        return (
          <SidebarLink
            key={item.href}
            item={item}
            href={href}
            active={isActivePath(pathname, href)}
            collapsed={collapsed}
          />
        );
      })}
    </SidebarFrame>
  );
}

/**
 * Project identity block: name, key, and a link back to the project's overview.
 *
 * This is what tells the member *which* project the whole sidebar belongs to —
 * the single most important thing to disambiguate the two navigation contexts.
 */
function ProjectIdentity({
  project,
  collapsed,
}: {
  project: ProjectContext;
  collapsed: boolean;
}) {
  return (
    <div className={cn("border-b border-border px-3 py-3", collapsed && "px-2")}>
      <Link
        href={projectHome(project.id)}
        className={cn(
          "block rounded-[8px] border border-primary/20 bg-primary-soft/60 px-2.5 py-2",
          collapsed && "px-1.5 text-center",
        )}
      >
        {collapsed ? (
          <span className="text-[10px] font-bold text-primary">{project.key}</span>
        ) : (
          <>
            <div className="text-[11px] font-medium uppercase tracking-wide text-primary">
              Project context
            </div>
            <div className="mt-0.5 truncate text-sm font-semibold text-text">
              {project.name}
            </div>
            <div className="font-mono text-[11px] text-text-muted">{project.key}</div>
          </>
        )}
      </Link>
    </div>
  );
}