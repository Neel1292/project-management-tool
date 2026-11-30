import { ProjectSettingsView } from "@/components/settings/ProjectSettingsView";
import {
  authService,
  projectService,
  roleService,
  userService,
} from "@/lib/services";
import type { PermissionAction } from "@/lib/types";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

const SAMPLE_ACTIONS: PermissionAction[] = [
  "vault.reveal",
  "task.delete",
  "announcement.create",
  "integration.manage",
];

export const metadata: Metadata = {
  title: "Project settings",
  description: "Name, dates, and membership for this project.",
};

export default async function ProjectSettingsPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const [project, users, roles, assignments, canManage] = await Promise.all([
    projectService.getById(projectId),
    userService.list(),
    roleService.listRoles(),
    roleService.listProjectAssignments(projectId),
    authService.can("team.manage"),
  ]);

  if (!project) notFound();

  const members = users.filter((u) => project.memberIds.includes(u.id));

  // Membership is managed from Project Settings, not at creation time, so the
  // Add-member dialog needs the whole organization to choose from.
  const orgUsers = users.filter((u) => u.status !== "disabled");

  return (
    <ProjectSettingsView
      projectId={project.id}
      projectName={project.name}
      members={members}
      orgUsers={orgUsers}
      roles={roles}
      initialAssignments={assignments}
      sampleActions={SAMPLE_ACTIONS}
      permissions={{ canManage }}
    />
  );
}
