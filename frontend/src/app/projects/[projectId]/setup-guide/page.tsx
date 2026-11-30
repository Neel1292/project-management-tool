import { SetupGuideView } from "@/components/setup-guide/SetupGuideView";
import { EmptyState } from "@/components/ui/Card";
import {
  authService,
  projectService,
  setupGuideService,
  userService,
} from "@/lib/services";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Setup guide",
  description: "Steps to finish configuring this project.",
};

export default async function SetupGuidePage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const [project, guide, users, canEdit] = await Promise.all([
    projectService.getById(projectId),
    setupGuideService.getByProject(projectId),
    userService.list(),
    authService.can("project.edit"),
  ]);

  if (!project) notFound();

  if (!guide) {
    return (
      <EmptyState
        title="No setup guide yet"
        description="Create onboarding documentation for this project in a later iteration."
      />
    );
  }

  return <SetupGuideView guide={guide} users={users} canEdit={canEdit} />;
}
