import { AuditLogsView } from "@/components/audit/AuditLogsView";
import {
  auditService,
  authService,
  projectService,
  userService,
} from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Audit logs",
  description: "A record of security and configuration changes across the workspace.",
};

export default async function AuditLogsPage() {
  const [entries, users, projects, canView] = await Promise.all([
    auditService.list(),
    userService.list(),
    projectService.list(),
    authService.can("audit.view"),
  ]);

  return (
    <AuditLogsView
      initialEntries={entries}
      users={users}
      projects={projects}
      actionLabels={auditService.actionLabels}
      canView={canView}
    />
  );
}
