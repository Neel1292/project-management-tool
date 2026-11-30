import { CommonVaultView } from "@/components/vault/CommonVaultView";
import {
  authService,
  commonVaultService,
  userService,
} from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Common Vault",
  description: "Credentials and secrets shared by the whole workspace, with access controls.",
};

/**
 * The Common Secret Vault, at `/vault`.
 *
 * Organization-scoped like the rest of the `(dashboard)` group: no project id
 * in the URL, and the permission flags resolved here come from the caller's
 * organization role — the same `vault.*` actions the project vault uses, but
 * decided without reference to any project.
 */
export default async function CommonVaultPage() {
  const [items, users, canView, canReveal, canCreate, canEdit, canDelete] =
    await Promise.all([
      commonVaultService.list(),
      userService.list(),
      authService.can("vault.view"),
      authService.can("vault.reveal"),
      authService.can("vault.create"),
      authService.can("vault.edit"),
      authService.can("vault.delete"),
    ]);

  return (
    <CommonVaultView
      initialItems={items}
      users={users}
      permissions={{ canView, canReveal, canCreate, canEdit, canDelete }}
    />
  );
}
