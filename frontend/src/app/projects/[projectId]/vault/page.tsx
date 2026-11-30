import { VaultView } from "@/components/vault/VaultView";
import {
  authService,
  projectService,
  userService,
  vaultService,
} from "@/lib/services";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Vault",
  description: "Secrets and credentials scoped to this project.",
};

export default async function VaultPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const [project, items, users, canView, canReveal, canCreate, canEdit, canDelete] =
    await Promise.all([
      projectService.getById(projectId),
      vaultService.listByProject(projectId),
      userService.list(),
      authService.can("vault.view"),
      authService.can("vault.reveal"),
      authService.can("vault.create"),
      authService.can("vault.edit"),
      authService.can("vault.delete"),
    ]);

  if (!project) notFound();

  return (
    <VaultView
      projectId={project.id}
      initialItems={items}
      users={users}
      permissions={{ canView, canReveal, canCreate, canEdit, canDelete }}
    />
  );
}
