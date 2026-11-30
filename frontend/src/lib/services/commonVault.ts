import { api, attempt, ensureSession } from "@/lib/api/http";
import type {
  CommonVaultItem,
  VaultEnvironment,
  VaultSecretType,
} from "@/lib/types";

/**
 * Common Secret Vault — credentials shared by the whole workspace.
 *
 * Mirrors `vaultService` exactly, minus the `projectId`: the API surface is
 * `/common-vault`, organization-scoped, and decided by the caller's org role
 * rather than by any project membership. Keeping it a separate module rather
 * than a flag on `vaultService` means neither service can accidentally call the
 * other's endpoints with the wrong arguments.
 */

export const commonVaultService = {
  /** Metadata only — the API never returns plaintext from a list or get. */
  async list(): Promise<CommonVaultItem[]> {
    await ensureSession();
    return api.get<CommonVaultItem[]>("/common-vault");
  },

  async getById(id: string): Promise<CommonVaultItem | undefined> {
    await ensureSession();
    try {
      return await api.get<CommonVaultItem>(`/common-vault/${id}`);
    } catch {
      return undefined;
    }
  },

  /**
   * Returns ephemeral plaintext for the reveal dialog only.
   *
   * The result must not be written to `localStorage`, logged, or kept in state
   * longer than the auto-hide window.
   */
  reveal: (id: string) =>
    attempt(() => api.post<{ value: string }>("/common-vault/reveal", { vaultId: id })),

  create: (input: {
    name: string;
    type: VaultSecretType;
    environment: VaultEnvironment;
    value: string;
    description?: string;
  }) => attempt(() => api.post<CommonVaultItem>("/common-vault", input)),

  update: (
    id: string,
    patch: Partial<
      Pick<CommonVaultItem, "name" | "type" | "environment" | "description" | "pinned">
    > & { value?: string },
  ) => attempt(() => api.patch<CommonVaultItem>(`/common-vault/${id}`, patch)),

  rotate: (id: string) =>
    attempt(() => api.post<CommonVaultItem>("/common-vault/rotate", { vaultId: id })),

  remove: (id: string) =>
    attempt(() => api.delete<{ ok: true }>(`/common-vault/${id}`)),
};
