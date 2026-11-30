import { TeamView } from "@/components/team/TeamView";
import { authService, userService } from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Team",
  description: "Workspace members, their roles, and their access levels.",
};

export default async function TeamPage() {
  const [users, current, canManage] = await Promise.all([
    userService.list(),
    authService.getCurrentUser(),
    authService.can("team.manage"),
  ]);

  return (
    <TeamView
      initialUsers={users}
      currentUserId={current.id}
      canManage={canManage}
    />
  );
}
