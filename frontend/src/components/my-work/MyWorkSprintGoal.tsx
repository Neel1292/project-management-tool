import { Card, ProgressBar } from "@/components/ui/Card";
import { Target } from "lucide-react";

export function MyWorkSprintGoal({
  percent,
  cleared,
  total,
  daysRemaining,
}: {
  percent: number;
  cleared: number;
  total: number;
  daysRemaining: number;
}) {
  return (
    <Card>
      <div className="flex items-center gap-2">
        <Target className="size-4 text-primary" strokeWidth={1.75} />
        <h3 className="text-sm font-semibold text-text">Sprint Goal Progress</h3>
        <span className="ml-auto text-sm font-semibold tabular-nums text-primary">
          {percent}%
        </span>
      </div>
      <div className="mt-3">
        <ProgressBar value={percent} tone="primary" />
      </div>
      <p className="mt-2 text-xs text-text-muted">
        {cleared} of {total} checkpoints cleared · {daysRemaining} day
        {daysRemaining === 1 ? "" : "s"} remaining
      </p>
    </Card>
  );
}
