import { NotificationsView } from "@/components/notifications/NotificationsView";
import { notificationService, projectService } from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Notifications",
  description: "Mentions, announcements, and workspace updates in one list.",
};

export default async function NotificationsPage() {
  const [items, projects] = await Promise.all([
    notificationService.listForUser(),
    projectService.list(),
  ]);

  return <NotificationsView initialItems={items} projects={projects} />;
}