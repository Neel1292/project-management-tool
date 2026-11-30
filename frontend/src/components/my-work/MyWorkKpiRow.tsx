import { Badge } from "@/components/ui/Badge";
import { KpiCard } from "@/components/ui/KpiCard";
import {
  CalendarClock,
  CircleCheck,
  GitBranch,
  UserRoundCheck,
} from "lucide-react";

export function MyWorkKpiRow({
  assigned,
  inProgress,
  dueSoon,
  completed,
}: {
  assigned: number;
  inProgress: number;
  dueSoon: number;
  completed: number;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <KpiCard
        label="Assigned Tasks"
        icon={UserRoundCheck}
        iconClassName="size-[18px] text-primary"
        footer="Total across sprints"
      >
        <div className="text-2xl font-semibold tabular-nums text-text">
          {assigned}
        </div>
      </KpiCard>
      <KpiCard
        label="In Progress"
        icon={GitBranch}
        iconClassName="size-[18px] text-text-secondary"
        footer="Active branches"
      >
        <div className="text-2xl font-semibold tabular-nums text-text">
          {inProgress}
        </div>
      </KpiCard>
      <KpiCard
        label="Due Soon"
        icon={CalendarClock}
        iconClassName="size-[18px] text-warning"
        footer="Today / tomorrow"
      >
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tabular-nums text-text">
            {dueSoon}
          </span>
          {dueSoon > 0 ? <Badge tone="warning">Attention</Badge> : null}
        </div>
      </KpiCard>
      <KpiCard
        label="Completed"
        icon={CircleCheck}
        iconClassName="size-[18px] text-success"
        footer="This sprint cycle"
      >
        <div className="text-2xl font-semibold tabular-nums text-text">
          {completed}
        </div>
      </KpiCard>
    </div>
  );
}
