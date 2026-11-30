import { GlobalIntegrationsView } from "@/components/integrations/GlobalIntegrationsView";
import { authService, integrationService } from "@/lib/services";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Integrations",
  description: "Connect WorkSphere with Jira, GitHub, and other services.",
};

export default async function IntegrationsPage() {
  const [catalog, connections, canView, canConfigure, canManage] =
    await Promise.all([
      integrationService.listCatalog(),
      integrationService.listGlobalConnections(),
      authService.can("integration.view"),
      authService.can("integration.configure"),
      authService.can("integration.manage"),
    ]);

  return (
    <GlobalIntegrationsView
      catalog={catalog}
      initialConnections={connections}
      permissions={{ canView, canConfigure, canManage }}
    />
  );
}
