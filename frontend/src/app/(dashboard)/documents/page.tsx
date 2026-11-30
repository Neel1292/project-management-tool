import { DocumentsView } from "@/components/documents/DocumentsView";
import {
  authService,
  documentService,
  projectService,
  userService,
} from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Documents",
  description: "Shared files and documents across the workspace.",
};

export default async function OrganizationDocumentsPage() {
  const [docs, users, projects, canView, canUpload, canEdit, canDelete] =
    await Promise.all([
      documentService.listRecent(50),
      userService.list(),
      projectService.list(),
      authService.can("document.view"),
      authService.can("document.upload"),
      authService.can("document.edit"),
      authService.can("document.delete"),
    ]);

  // Org library: org-level docs + recent across projects for discovery
  const orgDocs = await documentService.listOrganization();
  const byId = new Map<string, (typeof docs)[number]>();
  [...orgDocs, ...docs].forEach((d) => byId.set(d.id, d));
  const merged = Array.from(byId.values());

  const projectNames = Object.fromEntries(projects.map((p) => [p.id, p.name]));

  return (
    <DocumentsView
      scope="organization"
      projectId={null}
      initialDocuments={merged}
      users={users}
      projectNames={projectNames}
      permissions={{ canView, canUpload, canEdit, canDelete }}
    />
  );
}
