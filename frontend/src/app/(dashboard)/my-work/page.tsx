import { MyWorkView } from "@/components/my-work/MyWorkView";
import {
  authService,
  dashboardService,
  projectService,
  taskService,
  userService,
} from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "My Work",
  description: "Tasks assigned to you across every project, grouped by due date.",
};

export default async function MyWorkPage() {
  const [
    groups,
    projects,
    users,
    dashboard,
    canEdit,
    canMove,
    canCreate,
    canAssign,
    canDelete,
  ] = await Promise.all([
    taskService.getMyWork(),
    projectService.list(),
    userService.list(),
    dashboardService.get(),
    authService.can("task.edit"),
    authService.can("task.move"),
    authService.can("task.create"),
    authService.can("task.assign"),
    authService.can("task.delete"),
  ]);

  return (
    <MyWorkView
      projects={projects}
      users={users}
      initialGroups={groups}
      dailySummary={dashboard.dailySummary}
      permissions={{ canEdit, canMove, canCreate, canAssign, canDelete }}
    />
  );
}