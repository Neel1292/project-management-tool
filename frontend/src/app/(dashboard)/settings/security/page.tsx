import { OrgSecurityView } from "@/components/security/OrgSecurityView";
import { authService, securityService } from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Security",
  description: "Password, multi-factor authentication, and session settings.",
};

export default async function SecuritySettingsPage() {
  const [settings, posture, canManage] = await Promise.all([
    securityService.getOrgSettings(),
    securityService.getPosture(),
    authService.can("security.manage"),
  ]);

  return (
    <OrgSecurityView
      initialSettings={settings}
      initialPosture={posture}
      permissions={{ canManage }}
    />
  );
}
