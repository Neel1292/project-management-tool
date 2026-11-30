import { Badge } from "@/components/ui/Badge";
import { ProgressBar } from "@/components/ui/Card";
import { KpiCard } from "@/components/ui/KpiCard";
import type { DashboardData } from "@/lib/types";
import {
  AlarmClock,
  FolderCog,
  ListChecks,
  ShieldAlert,
  Users,
} from "lucide-react";

export function DashboardKpiRow({ kpis }: { kpis: DashboardData["kpis"] }) {
  const duePct =
    kpis.dueTodayTotal > 0
      ? Math.round((kpis.dueTodayDone / kpis.dueTodayTotal) * 100)
      : 0;

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <KpiCard
        label="Active Projects"
        icon={FolderCog}
        iconClassName="size-[18px] text-primary"
        footer="Across the organization"
      >
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tabular-nums text-text">
            {kpis.activeProjects}
          </span>
          {kpis.activeProjectsDelta > 0 ? (
            <Badge tone="primary">+{kpis.activeProjectsDelta} new</Badge>
          ) : null}
        </div>
      </KpiCard>

      <KpiCard
        label="My Open Tasks"
        icon={ListChecks}
        iconClassName="size-[18px] text-text-secondary"
        footer="Assigned to you"
      >
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tabular-nums text-text">
            {kpis.myOpenTasks}
          </span>
          {kpis.highPriorityCount > 0 ? (
            <Badge tone="danger">{kpis.highPriorityCount} high priority</Badge>
          ) : null}
        </div>
      </KpiCard>

      <KpiCard
        label="Tasks Due Today"
        icon={AlarmClock}
        iconClassName="size-[18px] text-text-secondary"
      >
        <div className="text-2xl font-semibold tabular-nums text-text">
          {kpis.dueTodayTotal}{" "}
          <span className="text-base font-medium text-text-muted">
            <span className="text-primary tabular-nums">{kpis.dueTodayDone}</span>
            /{kpis.dueTodayTotal} done
          </span>
        </div>
        <div className="mt-2">
          <ProgressBar value={duePct} tone="primary" />
        </div>
      </KpiCard>

      <KpiCard
        label="Team Utilization"
        icon={Users}
        iconClassName="size-[18px] text-text-secondary"
        footer="Capacity this sprint"
      >
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tabular-nums text-text">
            {kpis.teamUtilization}%
          </span>
          <Badge tone="success">{kpis.utilizationLabel}</Badge>
        </div>
      </KpiCard>

      <KpiCard
        label="Blocked Tasks"
        icon={ShieldAlert}
        iconClassName="size-[18px] text-danger"
        footer="Needs PM intervention"
      >
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tabular-nums text-text">
            {kpis.blockedTasks}
          </span>
          {kpis.blockedTasks > 0 ? (
            <Badge tone="danger" className="uppercase">
              Action req
            </Badge>
          ) : (
            <Badge tone="success">Clear</Badge>
          )}
        </div>
      </KpiCard>
    </div>
  );
}
