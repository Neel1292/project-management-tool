import { ProfileSecurityView } from "@/components/security/ProfileSecurityView";
import {
  authService,
  projectService,
  securityService,
} from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Profile",
  description: "Your name, email, and personal preferences.",
};

export default async function ProfilePage() {
  const user = await authService.getCurrentUser();
  const [projects, security, sessions, accounts, mfa] = await Promise.all([
    projectService.list(),
    securityService.getUserSecurity(),
    securityService.listSessions(),
    securityService.listConnectedAccounts(),
    securityService.getMfaStatus(),
  ]);

  return (
    <ProfileSecurityView
      user={user}
      projects={projects}
      initialSecurity={security}
      initialSessions={sessions}
      initialAccounts={accounts}
      initialMfa={mfa}
    />
  );
}
