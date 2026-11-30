"use client";

import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { PriorityBadge, TaskStatusBadge } from "@/components/ui/Status";
import type { Project, Task } from "@/lib/types";
import { formatDate } from "@/lib/utils";
import {
  Calendar,
  CheckCircle2,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Lock,
  MoreVertical,
} from "lucide-react";
import Link from "next/link";

export type MyWorkTab =
  | "active"
  | "reviews"
  | "blocked"
  | "completed";

const TABS: { id: MyWorkTab; label: string }[] = [
  { id: "active", label: "Active Tasks" },
  { id: "reviews", label: "Review Requests" },
  { id: "blocked", label: "Blocked / Attention" },
  { id: "completed", label: "Completed" },
];

export function MyWorkTasksTable({
  tab,
  counts,
  tasks,
  projects,
  onTabChange,
  onOpen,
}: {
  tab: MyWorkTab;
  counts: Record<MyWorkTab, number>;
  tasks: Task[];
  projects: Record<string, Project>;
  onTabChange: (tab: MyWorkTab) => void;
  onOpen: (taskId: string) => void;
}) {
  return (
    <Card padding={false} className="overflow-hidden">
      <div className="flex flex-wrap gap-1 border-b border-border px-3 pt-3">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onTabChange(item.id)}
            className={`rounded-t-[6px] px-3 py-2 text-sm font-medium transition-colors ${
              tab === item.id
                ? "border-b-2 border-primary text-primary"
                : "text-text-muted hover:text-text"
            }`}
          >
            {item.label}
            <span className="ml-1.5 tabular-nums text-xs text-text-subtle">
              {counts[item.id]}
            </span>
          </button>
        ))}
      </div>

      {tasks.length === 0 ? (
        <div className="p-6">
          <EmptyState
            title="No tasks in this view"
            description="Assigned work across your projects will appear here."
            action={
              <Link href="/projects">
                <Button variant="secondary">Browse projects</Button>
              </Link>
            }
          />
        </div>
      ) : (
        <div className="overflow-x-auto">
          {/* min-w keeps every column legible when the rail stacks, but it is a
              floor, not a target: the wrapper scrolls rather than widening the
              page. Short tokens (task key, due date) must never wrap mid-value. */}
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-subtle/80 text-[11px] uppercase tracking-wide text-text-muted">
                <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">
                  ID
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Task Title &amp; Context
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Project
                </th>
                <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">
                  Priority
                </th>
                <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">
                  Status
                </th>
                <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">
                  Due
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Git / Branch
                </th>
                <th scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {tasks.map((task) => {
                const project = projects[task.projectId];
                return (
                  <tr key={task.id} className="hover:bg-canvas/60">
                    <td className="whitespace-nowrap px-3 py-3 align-top">
                      <span className="font-mono text-xs text-text-muted">
                        {task.key}
                      </span>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <button
                        type="button"
                        className="text-left"
                        onClick={() => onOpen(task.id)}
                      >
                        <div className="font-medium text-text">{task.title}</div>
                        {task.description ? (
                          <p className="mt-0.5 line-clamp-1 text-xs text-text-muted">
                            {task.description}
                          </p>
                        ) : null}
                      </button>
                    </td>
                    <td className="px-3 py-3 align-top">
                      {project ? (
                        <Link
                          href={`/projects/${project.id}/overview`}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-text-secondary hover:text-text"
                        >
                          <Lock
                            className="size-3 shrink-0 text-text-muted"
                            strokeWidth={1.75}
                          />
                          <span
                            className="size-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: project.iconColor }}
                          />
                          {project.name}
                        </Link>
                      ) : (
                        <span className="text-xs text-text-muted">Unknown</span>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top">
                      <PriorityBadge priority={task.priority} />
                    </td>
                    <td className="px-3 py-3 align-top">
                      <TaskStatusBadge status={task.status} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 align-top">
                      {task.dueDate ? (
                        <span className="inline-flex items-center gap-1 text-xs text-text-secondary">
                          <Calendar
                            className="size-3 text-text-muted"
                            strokeWidth={1.75}
                          />
                          {formatDate(task.dueDate)}
                        </span>
                      ) : (
                        <span className="text-xs text-text-muted">None</span>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top">
                      <GitCell task={task} />
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onOpen(task.id)}
                        >
                          Open
                        </Button>
                        <button
                          type="button"
                          className="inline-flex size-8 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle"
                          aria-label="More actions"
                          onClick={() => onOpen(task.id)}
                        >
                          <MoreVertical className="size-4" strokeWidth={1.75} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function GitCell({ task }: { task: Task }) {
  if (!task.gitBranch && !task.pullRequest) {
    return (
      <span className="text-xs text-text-muted">Unassigned branch</span>
    );
  }
  return (
    <div className="space-y-1">
      {task.gitBranch ? (
        <div className="inline-flex items-center gap-1 font-mono text-[11px] text-text-secondary">
          <GitBranch className="size-3 shrink-0" strokeWidth={1.75} />
          {task.gitBranch}
        </div>
      ) : null}
      {task.pullRequest ? (
        <div className="inline-flex items-center gap-1 text-[11px] text-text-muted">
          {task.pullRequest.status === "merged" ? (
            <GitMerge className="size-3" strokeWidth={1.75} />
          ) : task.pullRequest.status.toLowerCase().includes("pass") ||
            task.pullRequest.status === "open" ? (
            <CheckCircle2 className="size-3 text-success" strokeWidth={1.75} />
          ) : (
            <GitPullRequest className="size-3" strokeWidth={1.75} />
          )}
          PR #{task.pullRequest.number}
        </div>
      ) : null}
    </div>
  );
}
