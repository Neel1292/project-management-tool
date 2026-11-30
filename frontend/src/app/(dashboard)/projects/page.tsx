import { ProjectsView } from "@/components/projects/ProjectsView";
import { authService, projectService, userService } from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Projects",
  description: "Browse, create, and manage every project in your workspace.",
};

export default async function ProjectsPage() {
  const [projects, users, canManageProjects, canDeleteProjects] =
    await Promise.all([
      projectService.list(),
      userService.list(),
      authService.can("project.edit"),
      authService.can("project.delete"),
    ]);

  return (
    <ProjectsView
      projects={projects}
      users={users}
      permissions={{
        canArchive: canManageProjects,
        canDelete: canDeleteProjects,
      }}
    />
  );
}