import { Badge } from "@/components/ui/Badge";
import type { Project } from "@/lib/types";
import { AlertTriangle, Flag } from "lucide-react";

const STATUS_LABEL: Record<Project["status"], string> = {
  active: "Active",
  planning: "Planning",
  on_hold: "On Hold",
  completed: "Completed",
  archived: "Archived",
};

export function KanbanSprintHeader({
  project,
  doneCount,
  totalCount,
  blockerCount,
}: {
  project: Project;
  doneCount: number;
  totalCount: number;
  blockerCount: number;
}) {
  const health =
    blockerCount >= 3 || project.blockedTasks >= 3
      ? "at_risk"
      : blockerCount > 0 || project.blockedTasks > 0
        ? "needs_attention"
        : "on_track";

  const healthLabel =
    health === "on_track"
      ? "On Track"
      : health === "needs_attention"
        ? "Needs Attention"
        : "At Risk";

  const healthTone =
    health === "on_track"
      ? "success"
      : health === "needs_attention"
        ? "warning"
        : "danger";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
        <Flag className="size-3.5 text-primary" strokeWidth={1.75} />
        <span className="font-medium text-text-secondary">Sprint Active</span>
        <span aria-hidden>·</span>
        <span className="tabular-nums">
          {doneCount}/{totalCount} Done
        </span>
        {blockerCount > 0 ? (
          <>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1 text-danger">
              <AlertTriangle className="size-3" strokeWidth={1.75} />
              {blockerCount} Blocker{blockerCount === 1 ? "" : "s"}
            </span>
          </>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight text-text">
              {project.name}
            </h2>
            <Badge tone="neutral">{project.key}</Badge>
            <Badge tone={healthTone}>{healthLabel}</Badge>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">
            {project.description}
          </p>
        </div>
        <Badge tone="primary">{STATUS_LABEL[project.status]}</Badge>
      </div>
    </div>
  );
}
