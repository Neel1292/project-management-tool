"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  PriorityBadge,
  TaskStatusBadge,
} from "@/components/ui/Status";
import { useToast } from "@/components/ui/Toast";
import { dailySummaryService } from "@/lib/services";
import type { DailySummaryReport, Project, Task, User } from "@/lib/types";
import { formatDate, formatRelative } from "@/lib/utils";
import {
  Copy,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Share2,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

export function DailySummaryView({
  user,
  initialReport,
  tasks,
  projects,
}: {
  user: User;
  initialReport: DailySummaryReport;
  tasks: Task[];
  projects: Project[];
}) {
  const [report, setReport] = useState(initialReport);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(initialReport.aiSummary);
  const [notes, setNotes] = useState(initialReport.notes);
  const [generating, setGenerating] = useState(false);
  const { flash, toast } = useToast();

  const taskMap = useMemo(
    () => Object.fromEntries(tasks.map((t) => [t.id, t])),
    [tasks],
  );
  const projectMap = useMemo(
    () => Object.fromEntries(projects.map((p) => [p.id, p])),
    [projects],
  );

  const completed = report.completedTaskIds
    .map((id) => taskMap[id])
    .filter(Boolean);
  const inProgress = report.inProgressTaskIds
    .map((id) => taskMap[id])
    .filter(Boolean);
  const blocked = report.blockedTaskIds.map((id) => taskMap[id]).filter(Boolean);
  const workedProjects = report.projectIds
    .map((id) => projectMap[id])
    .filter(Boolean);

  const totalMinutes = report.activity.reduce((sum, a) => sum + a.minutes, 0);

  async function generate() {
    setGenerating(true);
    const next = await dailySummaryService.generateSummary();
    setReport(next);
    setDraft(next.aiSummary);
    setGenerating(false);
    setEditing(false);
    flash("Summary drafted from your day's activity.", "success");
  }

  async function saveNotes() {
    const next = await dailySummaryService.saveNotes(notes);
    setReport(next);
    flash("Notes saved for today.", "success");
  }

  async function saveEdit() {
    const next = await dailySummaryService.updateSummaryText(draft);
    setReport(next);
    setEditing(false);
    flash("Summary updated.", "success");
  }

  async function copySummary() {
    try {
      await navigator.clipboard.writeText(report.aiSummary);
      flash("Summary copied.", "success");
    } catch {
      flash("Unable to copy.", "error");
    }
  }

  async function shareSummary() {
    const payload = `${report.aiSummary}\n\n· ${user.name}, WorkSphere EOD (${formatDate(report.date)})`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "EOD Summary", text: payload });
        return;
      } catch {
        // fall through to copy
      }
    }
    try {
      await navigator.clipboard.writeText(payload);
      flash("Share payload copied to clipboard.", "success");
    } catch {
      flash("Sharing is unavailable in this browser.", "warn");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-text">
            Daily Summary
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            {formatDate(report.date)} · {user.name}. Review work first; AI draft
            is a supporting section only.
          </p>
        </div>
        <Link href="/my-work">
          <Button variant="secondary">Open My Work</Button>
        </Link>
      </div>

      {toast}

      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard
          label="Completed today"
          value={completed.length}
          tone="success"
        />
        <MetricCard
          label="In progress"
          value={inProgress.length}
          tone="primary"
        />
        <MetricCard label="Blocked" value={blocked.length} tone="danger" />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <TaskGroup
            title="Completed"
            empty="No completed tasks for today."
            tasks={completed}
            projectMap={projectMap}
          />
          <TaskGroup
            title="In progress"
            empty="Nothing currently in progress."
            tasks={inProgress}
            projectMap={projectMap}
          />
          <TaskGroup
            title="Blocked"
            empty="No blocked tasks."
            tasks={blocked}
            projectMap={projectMap}
          />

          <Card>
            <h2 className="text-base font-semibold text-text">Notes</h2>
            <p className="mt-1 text-xs text-text-muted">
              Context for your EOD draft, saved to your daily summary.
            </p>
            <textarea
              className="mt-3 min-h-28 w-full rounded-[6px] border border-border-strong bg-surface px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Wins, risks, handoffs…"
            />
            <Button className="mt-3" size="sm" onClick={() => void saveNotes()}>
              Save notes
            </Button>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card>
            <h2 className="text-base font-semibold text-text">
              Projects worked on
            </h2>
            {workedProjects.length === 0 ? (
              <p className="mt-2 text-sm text-text-muted">No projects linked yet.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {workedProjects.map((project) => (
                  <li key={project.id}>
                    <Link
                      href={`/projects/${project.id}/overview`}
                      className="flex items-center gap-2 rounded-[6px] border border-border px-2.5 py-2 text-sm hover:border-border-strong"
                    >
                      <span
                        className="size-2.5 rounded-full"
                        style={{ backgroundColor: project.iconColor }}
                      />
                      <span className="font-medium text-text">{project.name}</span>
                      <span className="ml-auto font-mono text-[11px] text-text-muted">
                        {project.key}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-text">
              Time / activity
            </h2>
            <p className="mt-1 text-xs text-text-muted">
              Placeholder totals until timesheets connect (Phase 21+).
            </p>
            <ul className="mt-3 space-y-2">
              {report.activity.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-3 rounded-[6px] border border-border px-2.5 py-2"
                >
                  <div>
                    <div className="text-sm font-medium text-text">{item.label}</div>
                    <div className="text-xs text-text-muted">{item.detail}</div>
                  </div>
                  <div className="text-xs tabular-nums text-text-secondary">
                    {item.minutes}m
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-between text-sm">
              <span className="text-text-muted">Total</span>
              <span className="font-semibold tabular-nums text-text">
                {Math.floor(totalMinutes / 60)}h {totalMinutes % 60}m
              </span>
            </div>
          </Card>

          <Card className="border-primary/20">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-semibold text-text">
                  <Sparkles className="size-3.5 text-primary" />
                  AI Summary
                </div>
                <p className="mt-1 text-[11px] text-text-muted">
                  Drafted from a template over your activity.
                  {report.aiGeneratedAt
                    ? ` Updated ${formatRelative(report.aiGeneratedAt)}.`
                    : " Not regenerated yet."}
                </p>
              </div>
              <Badge tone="primary">EOD</Badge>
            </div>

            {editing ? (
              <textarea
                className="mt-3 min-h-28 w-full rounded-[6px] border border-border-strong bg-surface px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-text-secondary">
                {report.aiSummary}
              </p>
            )}

            <div className="mt-3 flex flex-wrap gap-1.5">
              {editing ? (
                <>
                  <Button size="sm" onClick={() => void saveEdit()}>
                    Save
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setDraft(report.aiSummary);
                      setEditing(false);
                    }}
                  >
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    leftIcon={
                      generating ? (
                        <LoaderCircle className="size-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="size-3.5" />
                      )
                    }
                    disabled={generating}
                    onClick={() => void generate()}
                  >
                    {report.aiGeneratedAt ? "Regenerate" : "Generate Summary"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={<RefreshCw className="size-3.5" />}
                    disabled={generating}
                    onClick={() => void generate()}
                  >
                    Regenerate
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    leftIcon={<Pencil className="size-3.5" />}
                    onClick={() => setEditing(true)}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    leftIcon={<Copy className="size-3.5" />}
                    onClick={() => void copySummary()}
                  >
                    Copy
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    leftIcon={<Share2 className="size-3.5" />}
                    onClick={() => void shareSummary()}
                  >
                    Share
                  </Button>
                </>
              )}
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function MetricCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "success" | "primary" | "danger";
}) {
  const color =
    tone === "success"
      ? "text-success"
      : tone === "danger"
        ? "text-danger"
        : "text-primary";
  return (
    <Card>
      <div className="text-xs font-medium uppercase tracking-wide text-text-muted">
        {label}
      </div>
      <div className={`mt-2 text-2xl font-semibold tabular-nums ${color}`}>
        {value}
      </div>
    </Card>
  );
}

function TaskGroup({
  title,
  empty,
  tasks,
  projectMap,
}: {
  title: string;
  empty: string;
  tasks: Task[];
  projectMap: Record<string, Project>;
}) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-text">{title}</h2>
        {tasks.length === 0 ? (
        <div className="rounded-[8px] border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
          {empty}
        </div>
      ) : (
        <Card padding={false}>
          <ul className="divide-y divide-border">
            {tasks.map((task) => {
              const project = projectMap[task.projectId];
              return (
                <li
                  key={task.id}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] text-text-muted">
                      {task.key}
                    </div>
                    <div className="truncate text-sm font-medium text-text">
                      {task.title}
                    </div>
                    {project ? (
                      <div className="mt-1 text-xs text-text-muted">
                        {project.name}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <PriorityBadge priority={task.priority} />
                    <TaskStatusBadge status={task.status} />
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </section>
  );
}
