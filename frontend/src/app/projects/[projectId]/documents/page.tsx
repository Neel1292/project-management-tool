import { DocumentsView } from "@/components/documents/DocumentsView";
import {
  authService,
  documentService,
  projectService,
  userService,
} from "@/lib/services";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Documents",
  description: "Files and documents attached to this project.",
};

export default async function ProjectDocumentsPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const [project, docs, users, canView, canUpload, canEdit, canDelete] =
    await Promise.all([
      projectService.getById(projectId),
      documentService.listByProject(projectId),
      userService.list(),
      authService.can("document.view"),
      authService.can("document.upload"),
      authService.can("document.edit"),
      authService.can("document.delete"),
    ]);

  if (!project) notFound();

  return (
    <DocumentsView
      scope="project"
      projectId={project.id}
      projectName={project.name}
      initialDocuments={docs}
      users={users}
      permissions={{ canView, canUpload, canEdit, canDelete }}
    />
  );
}
