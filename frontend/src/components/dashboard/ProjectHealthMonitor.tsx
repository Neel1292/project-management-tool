import { Avatar, AvatarGroup } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Card, ProgressBar } from "@/components/ui/Card";
import {
  ProjectHealthBadge,
  projectHealthTone,
} from "@/components/ui/Status";
import type { Project, User } from "@/lib/types";
import { deriveProjectHealth, formatDate } from "@/lib/utils";
import { ArrowRight, Activity, ListFilter } from "lucide-react";
import Link from "next/link";

export function ProjectHealthMonitor({
  projects,
  userMap,
}: {
  projects: Project[];
  userMap: Record<string, User>;
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <Activity
            className="mt-0.5 size-5 shrink-0 text-primary"
            strokeWidth={1.75}
            aria-hidden
          />
          <div>
            <h2 className="text-lg font-semibold text-text">
              Project Health Monitor
            </h2>
            <p className="mt-0.5 text-sm text-text-muted">
              Delivery risk across active programs
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="inline-flex size-8 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle hover:text-text"
            aria-label="Filter projects"
            title="Filter"
          >
            <ListFilter className="size-[18px]" strokeWidth={1.75} />
          </button>
          <Link href="/projects" className="text-sm font-medium text-primary">
            View all
          </Link>
        </div>
      </div>

      <Card padding={false} className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead>
              <tr className="border-b border-border-strong bg-surface-subtle text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                <th className="px-4 py-2.5 font-semibold">Project</th>
                <th className="px-4 py-2.5 font-semibold">Lead PM</th>
                <th className="px-4 py-2.5 font-semibold w-44">Progress</th>
                <th className="px-4 py-2.5 font-semibold">Target</th>
                <th className="px-4 py-2.5 font-semibold">Team</th>
                <th className="px-4 py-2.5 font-semibold text-right">Open</th>
                <th className="px-4 py-2.5 font-semibold text-right">Blocked</th>
                <th className="px-4 py-2.5 w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {projects.map((project) => {
                const health = deriveProjectHealth(project);
                const manager = userMap[project.managerId];
                const members = project.memberIds
                  .map((id) => userMap[id])
                  .filter(Boolean);
                const barTone =
                  projectHealthTone(health) === "primary"
                    ? "primary"
                    : projectHealthTone(health) === "danger"
                      ? "danger"
                      : "warning";

                return (
                  <tr
                    key={project.id}
                    className="group transition-colors hover:bg-canvas"
                  >
                    <td className="px-4 py-3">
                      <Link
                        href={`/projects/${project.id}/overview`}
                        className="flex items-start gap-3 min-w-0"
                      >
                        <span
                          className="inline-flex size-8 shrink-0 items-center justify-center rounded-[6px] text-[10px] font-bold text-white"
                          style={{ backgroundColor: project.iconColor }}
                        >
                          {project.key.slice(0, 2)}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-text group-hover:text-primary">
                              {project.name}
                            </span>
                            <span className="font-mono text-[11px] text-text-muted">
                              {project.key}
                            </span>
                          </div>
                          <div className="mt-1">
                            <ProjectHealthBadge health={health} />
                          </div>
                        </div>
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      {manager ? (
                        <div className="flex items-center gap-2 text-text-secondary">
                          <Avatar initials={manager.initials} size="sm" />
                          <span className="truncate">{manager.name}</span>
                        </div>
                      ) : (
                        <span className="text-text-muted">Unassigned</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <ProgressBar value={project.progress} tone={barTone} />
                        </div>
                        <span className="tabular-nums text-xs font-medium text-text-secondary">
                          {project.progress}%
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-text-secondary tabular-nums whitespace-nowrap">
                      {formatDate(project.targetDate)}
                    </td>
                    <td className="px-4 py-3">
                      <AvatarGroup
                        people={members.map((m) => ({
                          initials: m.initials,
                          name: m.name,
                        }))}
                      />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-text-secondary">
                      {project.openTasks}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {project.blockedTasks > 0 ? (
                        <Badge tone="danger" className="tabular-nums">
                          {project.blockedTasks}
                        </Badge>
                      ) : (
                        <span className="tabular-nums text-text-muted">0</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/projects/${project.id}/overview`}
                        className="inline-flex size-7 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle hover:text-text"
                        aria-label={`Open ${project.name}`}
                      >
                        <ArrowRight className="size-4" strokeWidth={1.75} />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </section>
  );
}
