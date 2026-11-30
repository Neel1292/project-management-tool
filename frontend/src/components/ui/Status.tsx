import { Badge } from "@/components/ui/Badge";
import type { ProjectHealth, ProjectStatus, TaskPriority, TaskStatus } from "@/lib/types";

export function projectHealthTone(health: ProjectHealth) {
  switch (health) {
    case "on_track":
      return "primary" as const;
    case "needs_attention":
      return "danger" as const;
    case "at_risk":
      return "warning" as const;
  }
}

export function projectHealthLabel(health: ProjectHealth) {
  switch (health) {
    case "on_track":
      return "On Track";
    case "needs_attention":
      return "Needs Attention";
    case "at_risk":
      return "At Risk";
  }
}

export function ProjectHealthBadge({ health }: { health: ProjectHealth }) {
  return (
    <Badge tone={projectHealthTone(health)} className="uppercase">
      {projectHealthLabel(health)}
    </Badge>
  );
}

export function projectStatusTone(status: ProjectStatus) {
  switch (status) {
    case "active":
      return "success" as const;
    case "planning":
      return "primary" as const;
    case "on_hold":
      return "warning" as const;
    case "completed":
      return "neutral" as const;
    case "archived":
      return "neutral" as const;
  }
}

export function projectStatusLabel(status: ProjectStatus) {
  return status.replace("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return (
    <Badge tone={projectStatusTone(status)} dot>
      {projectStatusLabel(status)}
    </Badge>
  );
}

export function taskStatusTone(status: TaskStatus) {
  switch (status) {
    case "done":
      return "success" as const;
    case "blocked":
      return "danger" as const;
    case "in_progress":
    case "review":
      return "primary" as const;
    case "todo":
      return "warning" as const;
    default:
      return "neutral" as const;
  }
}

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const label = status.replace("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return (
    <Badge tone={taskStatusTone(status)} dot>
      {label}
    </Badge>
  );
}

export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  const tone =
    priority === "critical" || priority === "high"
      ? "danger"
      : priority === "medium"
        ? "warning"
        : "neutral";
  return (
    <Badge tone={tone}>{priority.charAt(0).toUpperCase() + priority.slice(1)}</Badge>
  );
}
