import { api, attempt, ensureSession } from "@/lib/api/http";
import type { OrgRole, User } from "@/lib/types";

/** Organization directory. */

async function list(): Promise<User[]> {
  await ensureSession();
  return api.get<User[]>("/users");
}

export const userService = {
  list,

  async getById(id: string): Promise<User | undefined> {
    await ensureSession();
    try {
      return await api.get<User>(`/users/${id}`);
    } catch {
      return undefined;
    }
  },

  updateOrgRole: (userId: string, orgRole: OrgRole) =>
    attempt(() => api.patch<User>(`/users/${userId}/org-role`, { orgRole })),
};