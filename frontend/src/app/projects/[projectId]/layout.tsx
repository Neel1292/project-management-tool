import { AppShell } from "@/components/layout/AppShell";
import { ProjectHeader } from "@/components/layout/ProjectHeader";
import { authService, projectService, userService } from "@/lib/services";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

/**
 * The project workspace shell.
 *
 * This layout is what makes "inside a project" a distinct navigation context.
 * Every route under `/projects/[projectId]` renders through here, and the
 * presence of `projectContext` is what makes `AppShell` choose the project
 * sidebar instead of the common one.
 *
 * Because that choice is made by the router — not by client state — opening a
 * project URL directly, refreshing, and using browser back/forward all resolve
 * to the correct shell with no extra bookkeeping.
 *
 * ## Project identity comes from the route
 *
 * `params.projectId` is the only source of the project id used anywhere below
 * this component. Nothing here reads a "currently selected" project from a
 * client store, so switching projects cannot leave the previous project's data
 * on screen: a different id is a different route, a different fetch, a
 * different context.
 *
 * ## Access control
 *
 * `projectService.getById` returns `undefined` for a project the caller may not
 * open (the API answers 403/404), and the layout turns that into `notFound()`.
 * Navigation visibility is never treated as the security boundary — the API
 * authorizes every request independently.
 */
export default async function ProjectLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;

  // Fetched in parallel: the shell cannot render without any of them.
  const [project, user, users] = await Promise.all([
    projectService.getById(projectId),
    authService.getCurrentUser(),
    userService.list(),
  ]);

  // Unknown, or present but not accessible to this member.
  if (!project) notFound();

  const members = users.filter((u) => project.memberIds.includes(u.id));

  return (
    <AppShell
      user={{ name: user.name, initials: user.initials }}
      projectContext={{
        id: project.id,
        name: project.name,
        key: project.key,
      }}
      breadcrumbs={[
        { label: "WorkSphere", href: "/dashboard" },
        { label: "Projects", href: "/projects" },
        { label: project.name },
      ]}
    >
      <ProjectHeader project={project} members={members} />
      {children}
    </AppShell>
  );
}