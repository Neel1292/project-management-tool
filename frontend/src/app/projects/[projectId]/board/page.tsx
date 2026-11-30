import { KanbanBoard } from "@/components/kanban/KanbanBoard";
import {
  authService,
  integrationService,
  projectService,
  taskService,
  userService,
} from "@/lib/services";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Board",
  description: "Kanban board of this project's tasks by status.",
};

export default async function BoardPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const [
    project,
    tasks,
    users,
    jiraWorkspace,
    canCreate,
    canEdit,
    canMove,
    canAssign,
    canDelete,
  ] = await Promise.all([
    projectService.getById(projectId),
    taskService.listByProject(projectId),
    userService.list(),
    integrationService.getProjectJira(projectId),
    authService.can("task.create"),
    authService.can("task.edit"),
    authService.can("task.move"),
    authService.can("task.assign"),
    authService.can("task.delete"),
  ]);

  if (!project) notFound();

  const members = users.filter((u) => project.memberIds.includes(u.id));

  return (
    <KanbanBoard
      project={project}
      initialTasks={tasks}
      users={members}
      permissions={{ canCreate, canEdit, canMove, canAssign, canDelete }}
      jiraWorkspace={jiraWorkspace}
    />
  );
}
