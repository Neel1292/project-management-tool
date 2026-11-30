import { ProjectIntegrationsView } from "@/components/integrations/ProjectIntegrationsView";
import {
  authService,
  integrationService,
  projectService,
} from "@/lib/services";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Integrations",
  description: "External services connected to this project.",
};

export default async function ProjectIntegrationsPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const [
    project,
    workspaces,
    jira,
    remoteProjects,
    miro,
    availableMiro,
    jiraConnected,
    miroConnected,
    canView,
    canConfigure,
    canManage,
  ] = await Promise.all([
    projectService.getById(projectId),
    integrationService.listProjectGit(projectId),
    integrationService.getProjectJira(projectId),
    integrationService.listJiraRemoteProjects(),
    integrationService.getProjectMiro(projectId),
    integrationService.listAvailableMiroBoards(),
    integrationService.isProviderConnected("jira"),
    integrationService.isProviderConnected("miro"),
    authService.can("integration.view"),
    authService.can("integration.configure"),
    authService.can("integration.manage"),
  ]);

  if (!project) notFound();

  return (
    <ProjectIntegrationsView
      projectId={project.id}
      projectName={project.name}
      initialWorkspaces={workspaces}
      initialJira={jira}
      jiraRemoteProjects={remoteProjects}
      jiraGloballyConnected={jiraConnected}
      initialMiro={miro}
      availableMiroBoards={availableMiro}
      miroGloballyConnected={miroConnected}
      permissions={{ canView, canConfigure, canManage }}
    />
  );
}
