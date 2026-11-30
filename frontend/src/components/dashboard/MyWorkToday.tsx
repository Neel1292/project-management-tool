"use client";

import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { PriorityBadge } from "@/components/ui/Status";
import type { Project, Task } from "@/lib/types";
import { cn, formatDate } from "@/lib/utils";
import {
  Check,
  CircleCheckBig,
  GitMerge,
  LockKeyhole,
  FileText,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

function taskMetaIcon(task: Task) {
  if (task.hasPr) return GitMerge;
  if (task.status === "blocked") return LockKeyhole;
  if (task.labels.some((l) => /rfc|spec|doc/i.test(l))) return FileText;
  return SlidersHorizontal;
}

export function MyWorkToday({
  tasks,
  projects,
}: {
  tasks: Task[];
  projects: Project[];
}) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const projectMap = Object.fromEntries(projects.map((p) => [p.id, p]));

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <CircleCheckBig
            className="size-5 shrink-0 text-primary"
            strokeWidth={1.75}
            aria-hidden
          />
          <h2 className="text-lg font-semibold text-text">My Work Today</h2>
        </div>
        <Link href="/my-work" className="text-sm font-medium text-primary">
          View all
        </Link>
      </div>
      <Card padding={false}>
        {tasks.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-text-muted">
            No tasks due today. You are clear.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {tasks.map((task) => {
              const project = projectMap[task.projectId];
              const done = checked[task.id] ?? false;
              const MetaIcon = taskMetaIcon(task);
              const label =
                task.labels[0] ??
                (task.hasPr && task.pullRequest
                  ? `PR #${task.pullRequest.number}`
                  : task.hasPr
                    ? "Has PR"
                    : null);

              return (
                <li key={task.id} className="px-4 py-3">
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setChecked((prev) => ({
                          ...prev,
                          [task.id]: !prev[task.id],
                        }))
                      }
                      className={cn(
                        "mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-[3px] border transition-colors",
                        done
                          ? "border-primary bg-primary text-white"
                          : "border-border-strong bg-surface text-transparent hover:border-primary",
                      )}
                      aria-label={done ? "Mark incomplete" : "Mark complete"}
                      aria-pressed={done}
                    >
                      <Check className="size-3" strokeWidth={3} />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] text-text-muted">
                          {task.key}
                        </span>
                        <PriorityBadge priority={task.priority} />
                        {task.status === "blocked" ? (
                          <Badge tone="danger" className="uppercase">
                            Blocked
                          </Badge>
                        ) : null}
                        {task.dueDate ? (
                          <span className="text-[11px] text-text-subtle">
                            Due {formatDate(task.dueDate)}
                          </span>
                        ) : null}
                      </div>
                      <div
                        className={cn(
                          "mt-0.5 text-sm font-medium text-text",
                          done && "line-through text-text-muted",
                        )}
                      >
                        {task.title}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                        {project ? <span>{project.name}</span> : null}
                        {label ? (
                          <span className="inline-flex items-center gap-1 rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.5 font-medium text-text-secondary">
                            <MetaIcon className="size-3" strokeWidth={1.75} />
                            {label}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </section>
  );
}
