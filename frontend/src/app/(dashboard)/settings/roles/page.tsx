import { RolesPermissionsView } from "@/components/roles/RolesPermissionsView";
import { authService, roleService } from "@/lib/services";
import type { RoleId } from "@/lib/types";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Roles & permissions",
  description: "Define workspace roles and control what each role can do.",
};

export default async function RolesSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string }>;
}) {
  const params = await searchParams;
  const [roles, groups, labels, matrix, canManageRoles] = await Promise.all([
    roleService.listRoles(),
    roleService.getPermissionGroups(),
    roleService.getPermissionLabels(),
    roleService.getRoleMatrix(),
    authService.can("role.manage"),
  ]);

  const highlight =
    params.role && roles.some((r) => r.id === params.role)
      ? (params.role as RoleId)
      : undefined;

  return (
    <RolesPermissionsView
      initialRoles={roles}
      groups={groups}
      labels={labels}
      initialMatrix={matrix}
      permissions={{ canManageRoles }}
      highlightRoleId={highlight}
    />
  );
}
