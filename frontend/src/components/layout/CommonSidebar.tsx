"use client";

import { SidebarFrame, SidebarLink } from "@/components/layout/SidebarFrame";
import {
  activeNavHref,
  COMMON_FOOTER_NAV,
  COMMON_NAV,
  WORKSPACE_HOME,
} from "@/lib/navigation";
import { usePathname } from "next/navigation";

/**
 * The common workspace sidebar.
 *
 * Shown for every top-level route — Dashboard, My Work, Projects, Team,
 * Documents, Reports, Integrations, Notifications, Organization and Settings.
 *
 * It contains no project-specific links at all. Inside a project the other
 * sidebar (`ProjectSidebar`) takes over, so a member is never shown a mix of the
 * two navigation contexts.
 *
 * Its destinations come from `lib/navigation`, not from a local list, so there
 * is exactly one definition of where the global destinations live.
 */
export function CommonSidebar({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const pathname = usePathname();
  // One winner per list: nested routes (e.g. `/settings/profile`) must light
  // up only their own entry, never also a parent that prefixes them.
  const activeFooterHref = activeNavHref(pathname, COMMON_FOOTER_NAV);
  const activeMainHref = activeNavHref(pathname, COMMON_NAV);

  return (
    <SidebarFrame
      collapsed={collapsed}
      onToggle={onToggle}
      label="Workspace"
      brandHref={WORKSPACE_HOME}
      footer={
        <div className="space-y-0.5 border-t border-border p-2">
          {COMMON_FOOTER_NAV.map((item) => (
            <SidebarLink
              key={item.href}
              item={item}
              href={item.href}
              active={item.href === activeFooterHref}
              collapsed={collapsed}
            />
          ))}
        </div>
      }
    >
      {COMMON_NAV.map((item) => (
        <SidebarLink
          key={item.href}
          item={item}
          href={item.href}
          active={item.href === activeMainHref}
          collapsed={collapsed}
        />
      ))}
    </SidebarFrame>
  );
}