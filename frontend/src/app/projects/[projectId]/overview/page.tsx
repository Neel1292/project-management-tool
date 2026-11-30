import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Card, ProgressBar } from "@/components/ui/Card";
import { TaskStatusBadge } from "@/components/ui/Status";
import {
  announcementService,
  projectService,
  taskService,
  userService,
} from "@/lib/services";
import { formatDate, formatRelative } from "@/lib/utils";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Overview",
  description: "Timeline, health, and key numbers for this project.",
};

export default async function ProjectOverviewPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const [project, tasks, users, announcements, projectActivity] =
    await Promise.all([
      projectService.getById(projectId),
      taskService.listByProject(projectId),
      userService.list(),
      announcementService.listByProject(projectId),
      projectService.listActivity(projectId),
    ]);

  if (!project) notFound();

  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const completed = tasks.filter((t) => t.status === "done").length;
  const blocked = tasks.filter((t) => t.status === "blocked").length;
  const open = tasks.filter((t) => t.status !== "done").length;

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <div className="text-xs font-medium uppercase tracking-wide text-text-muted">
            Progress
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums">
            {project.progress}%
          </div>
          <div className="mt-3">
            <ProgressBar value={project.progress} />
          </div>
        </Card>
        <Card>
          <div className="text-xs font-medium uppercase tracking-wide text-text-muted">
            Open tasks
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums">{open}</div>
        </Card>
        <Card>
          <div className="text-xs font-medium uppercase tracking-wide text-text-muted">
            Completed
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-success">
            {completed}
          </div>
        </Card>
        <Card>
          <div className="text-xs font-medium uppercase tracking-wide text-text-muted">
            Blocked
          </div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-danger">
            {blocked}
          </div>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <section className="xl:col-span-2 space-y-6">
          <Card>
            <h2 className="text-base font-semibold text-text">Project health</h2>
            <p className="mt-1 text-sm text-text-muted">{project.description}</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3 text-sm">
              <div>
                <div className="text-xs text-text-muted">Status</div>
                <div className="mt-1 capitalize text-text-secondary">
                  {project.status.replace("_", " ")}
                </div>
              </div>
              <div>
                <div className="text-xs text-text-muted">Start</div>
                <div className="mt-1 text-text-secondary">
                  {formatDate(project.startDate)}
                </div>
              </div>
              <div>
                <div className="text-xs text-text-muted">Target</div>
                <div className="mt-1 text-text-secondary">
                  {formatDate(project.targetDate)}
                </div>
              </div>
            </div>
          </Card>

          <Card padding={false}>
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-base font-semibold text-text">Upcoming work</h2>
            </div>
            <ul className="divide-y divide-border">
              {tasks
                .filter((t) => t.status !== "done")
                .slice(0, 6)
                .map((task) => (
                  <li
                    key={task.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] text-text-muted">
                        {task.key}
                      </div>
                      <div className="truncate text-sm font-medium text-text">
                        {task.title}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <TaskStatusBadge status={task.status} />
                      {task.assigneeId ? (
                        <Avatar
                          size="sm"
                          initials={userMap[task.assigneeId]?.initials ?? "?"}
                        />
                      ) : null}
                    </div>
                  </li>
                ))}
            </ul>
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-text">Team workload</h2>
            <ul className="mt-3 space-y-2">
              {project.memberIds.map((id) => {
                const member = userMap[id];
                const count = tasks.filter((t) => t.assigneeId === id && t.status !== "done").length;
                if (!member) return null;
                return (
                  <li
                    key={id}
                    className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <Avatar initials={member.initials} size="sm" />
                      <span className="text-sm text-text">{member.name}</span>
                    </div>
                    <span className="text-xs tabular-nums text-text-muted">
                      {count} open
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
        </section>

        <aside className="space-y-6">
          <Card padding={false}>
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-base font-semibold text-text">Announcements</h2>
            </div>
            <ul className="divide-y divide-border">
              {announcements.length === 0 ? (
                <li className="px-4 py-6 text-sm text-text-muted">
                  No announcements yet.
                </li>
              ) : (
                announcements.map((item) => (
                  <li key={item.id} className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-text">
                        {item.title}
                      </span>
                      {item.priority === "important" ? (
                        <Badge tone="warning">Important</Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-text-muted">{item.content}</p>
                  </li>
                ))
              )}
            </ul>
          </Card>

          <Card padding={false}>
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-base font-semibold text-text">Activity</h2>
            </div>
            <ul className="divide-y divide-border">
              {projectActivity.map((item) => (
                <li key={item.id} className="px-4 py-3">
                  <div className="text-sm font-medium text-text">{item.title}</div>
                  <div className="text-xs text-text-muted">{item.description}</div>
                  <div className="mt-1 text-[11px] text-text-subtle">
                    {formatRelative(item.createdAt)}
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-text">Vault activity</h2>
            <p className="mt-2 text-sm text-text-muted">
              Recent vault changes are summarized without revealing secret values.
            </p>
            <div className="mt-3 rounded-[6px] border border-border bg-surface-subtle px-3 py-2 font-mono text-xs text-text-secondary">
              Production API Key · •••••••••••••• · rotated
            </div>
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-text">Documents</h2>
            <ul className="mt-3 space-y-2 text-sm text-text-secondary">
              <li className="flex justify-between border-b border-border pb-2">
                <span>API Documentation.pdf</span>
                <span className="text-xs text-text-muted">2.1 MB</span>
              </li>
              <li className="flex justify-between">
                <span>Local Setup.md</span>
                <span className="text-xs text-text-muted">18 KB</span>
              </li>
            </ul>
          </Card>
        </aside>
      </div>
    </div>
  );
}
