import { AnnouncementsView } from "@/components/announcements/AnnouncementsView";
import {
  announcementService,
  authService,
  projectService,
  userService,
} from "@/lib/services";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Announcements",
  description: "Updates published to everyone on this project.",
};

export default async function AnnouncementsPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const [project, items, users, canCreate, canEdit, canDelete] =
    await Promise.all([
      projectService.getById(projectId),
      announcementService.listByProject(projectId, { includeArchived: true }),
      userService.list(),
      authService.can("announcement.create"),
      authService.can("announcement.edit"),
      authService.can("announcement.delete"),
    ]);

  if (!project) notFound();

  return (
    <AnnouncementsView
      projectId={project.id}
      projectName={project.name}
      initialItems={items}
      users={users}
      permissions={{ canCreate, canEdit, canDelete }}
    />
  );
}
