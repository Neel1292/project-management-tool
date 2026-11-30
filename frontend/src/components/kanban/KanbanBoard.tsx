"use client";

import { KanbanSprintHeader } from "@/components/kanban/KanbanSprintHeader";
import { TaskCard } from "@/components/kanban/TaskCard";
import { TaskDetailDrawer } from "@/components/tasks/TaskDetailDrawer";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { useToast } from "@/components/ui/Toast";
import { taskService } from "@/lib/services";
import type {
  JiraIssue,
  Project,
  ProjectJiraWorkspace,
  Task,
  TaskPriority,
  TaskStatus,
  User,
} from "@/lib/types";
import { KANBAN_COLUMNS } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  CheckCircle2,
  ExternalLink,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Ticket,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

const JIRA_STATUS_LABEL: Record<JiraIssue["status"], string> = {
  to_do: "To Do",
  in_progress: "In Progress",
  in_review: "In Review",
  done: "Done",
  blocked: "Blocked",
};

export function KanbanBoard({
  project,
  initialTasks,
  users,
  permissions,
  jiraWorkspace,
}: {
  project: Project;
  initialTasks: Task[];
  users: User[];
  permissions: {
    canCreate: boolean;
    canEdit: boolean;
    canMove: boolean;
    canAssign: boolean;
    canDelete: boolean;
  };
  jiraWorkspace?: ProjectJiraWorkspace;
}) {
  const [tasks, setTasks] = useState(initialTasks);
  const [query, setQuery] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | "all">(
    "all",
  );
  const [labelFilter, setLabelFilter] = useState<string>("all");
  const [dueFilter, setDueFilter] = useState<
    "all" | "today" | "overdue" | "upcoming"
  >("all");
  const [jiraFilter, setJiraFilter] = useState<"all" | "linked" | "unlinked">(
    "all",
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<TaskStatus | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const { flash, toast } = useToast();
  const userMap = useMemo(
    () => Object.fromEntries(users.map((u) => [u.id, u])),
    [users],
  );

  const labels = useMemo(() => {
    const set = new Set<string>();
    tasks.forEach((t) => t.labels.forEach((l) => set.add(l)));
    return Array.from(set).sort();
  }, [tasks]);

  const filtered = tasks.filter((task) => {
    const q = query.trim().toLowerCase();
    const matchesQuery =
      !q ||
      task.title.toLowerCase().includes(q) ||
      task.key.toLowerCase().includes(q) ||
      task.labels.some((l) => l.toLowerCase().includes(q)) ||
      (task.jiraIssue?.id.toLowerCase().includes(q) ?? false);
    const matchesAssignee =
      assigneeFilter === "all" || task.assigneeId === assigneeFilter;
    const matchesPriority =
      priorityFilter === "all" || task.priority === priorityFilter;
    const matchesLabel =
      labelFilter === "all" || task.labels.includes(labelFilter);
    const today = new Date().toISOString().slice(0, 10);
    const matchesDue =
      dueFilter === "all" ||
      (dueFilter === "today" && task.dueDate === today) ||
      (dueFilter === "overdue" &&
        !!task.dueDate &&
        task.dueDate < today &&
        task.status !== "done") ||
      (dueFilter === "upcoming" && !!task.dueDate && task.dueDate > today);
    const matchesJira =
      jiraFilter === "all" ||
      (jiraFilter === "linked" && Boolean(task.jiraIssue)) ||
      (jiraFilter === "unlinked" && !task.jiraIssue);
    return (
      matchesQuery &&
      matchesAssignee &&
      matchesPriority &&
      matchesLabel &&
      matchesDue &&
      matchesJira
    );
  });

  const jiraIssues = jiraWorkspace?.issues ?? [];
  const jiraLinked = Boolean(jiraWorkspace?.link);
  const doneCount = tasks.filter((t) => t.status === "done").length;
  const blockerCount = tasks.filter((t) => t.status === "blocked").length;

  async function moveTask(taskId: string, status: TaskStatus) {
    if (!permissions.canMove) return;
    const previous = tasks;
    setTasks((list) =>
      list.map((t) => (t.id === taskId ? { ...t, status } : t)),
    );
    const updated = await taskService.updateStatus(taskId, status);
    if (!updated) setTasks(previous);
    else {
      setTasks((list) => list.map((t) => (t.id === updated.id ? updated : t)));
    }
  }

  async function createTask() {
    if (!newTitle.trim() || !permissions.canCreate) return;
    const created = await taskService.create({
      projectId: project.id,
      projectKey: project.key,
      title: newTitle.trim(),
      status: "todo",
    });
    setTasks((list) => [created, ...list]);
    setNewTitle("");
    setCreateOpen(false);
    setSelectedId(created.id);
  }

  /** Delete is confirmed, never a single stray click on the card. */
  async function destroy() {
    if (!confirmDelete || deleting) return;
    setDeleting(true);
    const result = await taskService.remove(confirmDelete.id);
    setDeleting(false);

    const gone = confirmDelete;
    setConfirmDelete(null);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setTasks((list) => list.filter((t) => t.id !== gone.id));
    if (selectedId === gone.id) setSelectedId(null);
    flash(`${gone.key} deleted.`, "success");
  }

  /** The card's corner kebab: Edit opens the drawer, Delete asks first. */
  function actionsFor(task: Task) {
    return (
      <Menu
        label={`${task.key} actions`}
        trigger={(props) => (
          <button
            {...props}
            type="button"
            aria-label={`Actions for ${task.key}`}
            className="inline-flex size-8 items-center justify-center rounded-[6px] bg-surface text-text-muted hover:bg-surface-subtle hover:text-text"
          >
            <MoreVertical className="size-4" strokeWidth={1.75} />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              icon={<Pencil className="size-3.5" />}
              onSelect={() => {
                close();
                setSelectedId(task.id);
              }}
            >
              Edit
            </MenuItem>
            {permissions.canDelete ? (
              <MenuItem
                tone="danger"
                icon={<Trash2 className="size-3.5" />}
                onSelect={() => {
                  close();
                  setConfirmDelete(task);
                }}
              >
                Delete
              </MenuItem>
            ) : null}
          </>
        )}
      </Menu>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <KanbanSprintHeader
          project={project}
          doneCount={doneCount}
          totalCount={tasks.length}
          blockerCount={blockerCount}
        />
        <Button
          className="shrink-0"
          leftIcon={<Plus className="size-3.5" />}
          disabled={!permissions.canCreate}
          onClick={() => setCreateOpen(true)}
          title={
            permissions.canCreate
              ? "Create task"
              : "You do not have permission to create tasks"
          }
        >
          Add Task
        </Button>
      </div>

      {jiraLinked ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Ticket className="size-4 text-text-muted" strokeWidth={1.75} />
              <h3 className="text-sm font-semibold text-text">
                Jira · {jiraWorkspace!.link!.jiraProjectKey}
              </h3>
              <Badge tone="neutral">Demo</Badge>
            </div>
            <Link
              href={`/projects/${project.id}/integrations`}
              className="text-xs font-medium text-primary hover:underline"
            >
              Manage Jira
            </Link>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {jiraIssues.slice(0, 8).map((issue) => (
              <button
                key={issue.id}
                type="button"
                onClick={() => {
                  if (issue.linkedTaskId) setSelectedId(issue.linkedTaskId);
                  else if (issue.url)
                    window.open(issue.url, "_blank", "noopener");
                }}
                className="min-w-[200px] shrink-0 rounded-[6px] border border-border bg-surface-subtle px-2.5 py-2 text-left hover:border-border-strong"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-text-muted">
                    {issue.key}
                  </span>
                  <Badge tone="neutral">
                    {JIRA_STATUS_LABEL[issue.status]}
                  </Badge>
                </div>
                <div className="mt-1 line-clamp-2 text-xs font-medium text-text">
                  {issue.title}
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-text-muted">
                  <span>{issue.assigneeName}</span>
                  {issue.linkedTaskKey ? (
                    <span className="text-primary">{issue.linkedTaskKey}</span>
                  ) : (
                    <ExternalLink className="size-3" />
                  )}
                </div>
              </button>
            ))}
          </div>
        </Card>
      ) : null}

      <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-subtle" />
          <Input
            className="pl-9"
            placeholder="Search tasks"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            aria-label="Filter by assignee"
          >
            <option value="all">All assignees</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <select
            className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
            value={priorityFilter}
            onChange={(e) =>
              setPriorityFilter(e.target.value as TaskPriority | "all")
            }
            aria-label="Filter by priority"
          >
            <option value="all">All priorities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <select
            className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
            value={labelFilter}
            onChange={(e) => setLabelFilter(e.target.value)}
            aria-label="Filter by label"
          >
            <option value="all">All labels</option>
            {labels.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
          <select
            className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
            value={dueFilter}
            onChange={(e) => setDueFilter(e.target.value as typeof dueFilter)}
            aria-label="Filter by due date"
          >
            <option value="all">Any due date</option>
            <option value="today">Due today</option>
            <option value="overdue">Overdue</option>
            <option value="upcoming">Upcoming</option>
          </select>
          <select
            className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
            value={jiraFilter}
            onChange={(e) =>
              setJiraFilter(e.target.value as typeof jiraFilter)
            }
            aria-label="Filter by Jira link"
          >
            <option value="all">Any Jira link</option>
            <option value="linked">Linked to Jira</option>
            <option value="unlinked">No Jira link</option>
          </select>
        </div>
      </div>

      {!permissions.canMove ? (
        <p className="text-xs text-text-muted">
          Drag-and-drop is disabled for your role. You can still open tasks and
          update status where permitted.
        </p>
      ) : null}

      <div className="-mx-1 overflow-x-auto pb-2">
        <div className="flex min-w-max gap-3 px-1">
          {KANBAN_COLUMNS.map((column) => {
            const columnTasks = filtered.filter((t) => t.status === column.id);
            return (
              <section
                key={column.id}
                className={cn(
                  "flex w-72 shrink-0 flex-col rounded-[10px] border bg-surface-subtle/70",
                  dragOverColumn === column.id
                    ? "border-primary bg-primary-soft/40"
                    : "border-border",
                )}
                onDragOver={(e) => {
                  if (!permissions.canMove) return;
                  e.preventDefault();
                  setDragOverColumn(column.id);
                }}
                onDragLeave={() => setDragOverColumn(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverColumn(null);
                  const taskId = e.dataTransfer.getData("text/task-id");
                  if (taskId) void moveTask(taskId, column.id);
                }}
              >
                <header className="flex items-center justify-between px-3 py-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                    {column.label}
                  </h3>
                  <span className="inline-flex items-center gap-1 rounded-[4px] bg-surface px-1.5 text-[11px] font-medium text-text-muted">
                    {column.id === "done" ? (
                      <CheckCircle2
                        className="size-3 text-success"
                        strokeWidth={1.75}
                      />
                    ) : null}
                    {columnTasks.length}
                  </span>
                </header>
                <div className="flex flex-1 flex-col gap-2 px-2 pb-2">
                  {columnTasks.map((task) => (
                    <TaskCard
                      key={task.id}
                      task={task}
                      assignee={
                        task.assigneeId ? userMap[task.assigneeId] : undefined
                      }
                      onOpen={() => setSelectedId(task.id)}
                      draggable={permissions.canMove}
                      actions={actionsFor(task)}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 text-xs text-text-muted">
        <span>
          {jiraLinked
            ? `Jira Cloud · ${jiraWorkspace!.link!.jiraProjectKey}`
            : "Jira not linked"}
        </span>
        <span aria-hidden>|</span>
        <span>Last synced 1m ago</span>
        <span aria-hidden>|</span>
        <span className="text-success">Build #1488 PASSING</span>
      </footer>

      <TaskDetailDrawer
        taskId={selectedId}
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        users={users}
        onUpdated={(task) =>
          setTasks((list) => list.map((t) => (t.id === task.id ? task : t)))
        }
        canEdit={permissions.canEdit}
        canMove={permissions.canMove}
        canCreate={permissions.canCreate}
        canDelete={permissions.canDelete}
        onDeleted={(id) =>
          setTasks((list) => list.filter((t) => t.id !== id))
        }
        projects={[project]}
      />

      <Dialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Delete this task?"
        description="This cannot be undone. The task and its activity are removed from the project."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(null)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={deleting} onClick={() => void destroy()}>
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </>
        }
      />
      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create task"
        description={`Add a task to ${project.name}.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!newTitle.trim()} onClick={createTask}>
              Create
            </Button>
          </>
        }
      >
        <Input
          autoFocus
          placeholder="Task title"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void createTask();
          }}
        />
      </Dialog>
      {toast}
    </div>
  );
}
