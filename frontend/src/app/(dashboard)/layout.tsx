import { AppShell } from "@/components/layout/AppShell";
import { authService } from "@/lib/services";
import type { ReactNode } from "react";

export default async function DashboardGroupLayout({
  children,
}: {
  children: ReactNode;
}) {
  const user = await authService.getCurrentUser();

  return (
    <AppShell user={{ name: user.name, initials: user.initials }}>
      {children}
    </AppShell>
  );
}
