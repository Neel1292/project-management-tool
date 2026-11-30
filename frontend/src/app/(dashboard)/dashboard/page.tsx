import { ActivityFeed } from "@/components/dashboard/ActivityFeed";
import { CommonVaultCard } from "@/components/dashboard/CommonVaultCard";
import { DailySummaryEod } from "@/components/dashboard/DailySummaryEod";
import { DashboardKpiRow } from "@/components/dashboard/DashboardKpiRow";
import { MyWorkToday } from "@/components/dashboard/MyWorkToday";
import { ProjectHealthMonitor } from "@/components/dashboard/ProjectHealthMonitor";
import { PageHeader } from "@/components/layout/Topbar";
import { Button } from "@/components/ui/Button";
import {
  authService,
  commonVaultService,
  dashboardService,
  userService,
} from "@/lib/services";
import { greetingForHour } from "@/lib/utils";
import { Calendar, Download, Plus, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Dashboard",
  description: "Project health, today's tasks, and recent activity across your workspace.",
};

export default async function DashboardPage() {
  const [user, data, users, canViewVault] = await Promise.all([
    authService.getCurrentUser(),
    dashboardService.get(),
    userService.list(),
    authService.can("vault.view"),
  ]);

  // The card is an entry point, not a requirement: only ask for the count when
  // the caller may actually open the vault, so a member without the permission
  // never sees a link that would 403 — and never pays for the request.
  const commonSecretCount = canViewVault
    ? (await commonVaultService.list()).length
    : 0;

  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const firstName = user.name.split(" ")[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${greetingForHour()}, ${firstName}.`}
        description={`Here is what needs your attention today across ${data.kpis.activeProjects} active projects.`}
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<Calendar className="size-3.5" strokeWidth={1.75} />}
              disabled
              title="Date range filters coming later"
            >
              Last 7 Days
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<Download className="size-3.5" strokeWidth={1.75} />}
              disabled
              title="Export coming later"
            >
              Export Report
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={
                <SlidersHorizontal className="size-3.5" strokeWidth={1.75} />
              }
              disabled
              title="Configure coming later"
            >
              Configure
            </Button>
            <Link href="/projects/new">
              <Button
                size="sm"
                leftIcon={<Plus className="size-3.5" strokeWidth={1.75} />}
              >
                New project
              </Button>
            </Link>
          </>
        }
      />

      <DashboardKpiRow kpis={data.kpis} />

      <ProjectHealthMonitor projects={data.projects} userMap={userMap} />

      {canViewVault ? (
        <div className="max-w-md">
          <CommonVaultCard count={commonSecretCount} />
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-2">
        <MyWorkToday tasks={data.myTasks} projects={data.projects} />
        <DailySummaryEod dailySummary={data.dailySummary} />
      </div>

      <ActivityFeed
        activity={data.activity}
        userMap={userMap}
        projects={data.projects}
      />
    </div>
  );
}
