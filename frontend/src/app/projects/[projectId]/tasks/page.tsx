import { TasksListView } from "@/components/tasks/TasksListView";
import {
  authService,
  projectService,
  taskService,
  userService,
} from "@/lib/services";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Tasks",
  description: "Full task list for this project with owners and due dates.",
};

export default async function TasksPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const [
    project,
    tasks,
    users,
    canCreate,
    canEdit,
    canMove,
    canAssign,
    canDelete,
  ] = await Promise.all([
    projectService.getById(projectId),
    taskService.listByProject(projectId),
    userService.list(),
    authService.can("task.create"),
    authService.can("task.edit"),
    authService.can("task.move"),
    authService.can("task.assign"),
    authService.can("task.delete"),
  ]);

  if (!project) notFound();

  const members = users.filter((u) => project.memberIds.includes(u.id));

  return (
    <TasksListView
      project={project}
      initialTasks={tasks}
      users={members}
      permissions={{ canCreate, canEdit, canMove, canAssign, canDelete }}
    />
  );
}
