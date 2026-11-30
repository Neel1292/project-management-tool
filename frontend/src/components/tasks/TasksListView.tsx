"use client";

import { TaskDetailDrawer } from "@/components/tasks/TaskDetailDrawer";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { Menu, MenuItem } from "@/components/ui/Menu";
import {
  PriorityBadge,
  TaskStatusBadge,
} from "@/components/ui/Status";
import { useToast } from "@/components/ui/Toast";
import { taskService } from "@/lib/services";
import type { Project, Task, TaskStatus, User } from "@/lib/types";
import { KANBAN_COLUMNS } from "@/lib/types";
import { formatDate } from "@/lib/utils";
import { MoreVertical, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

export function TasksListView({
  project,
  initialTasks,
  users,
  permissions,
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
}) {
  const [tasks, setTasks] = useState(initialTasks);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<TaskStatus | "all">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const { flash, toast } = useToast();
  const userMap = useMemo(
    () => Object.fromEntries(users.map((u) => [u.id, u])),
    [users],
  );

  const filtered = tasks.filter((task) => {
    const q = query.trim().toLowerCase();
    const matchesQuery =
      !q ||
      task.title.toLowerCase().includes(q) ||
      task.key.toLowerCase().includes(q);
    const matchesStatus =
      statusFilter === "all" || task.status === statusFilter;
    return matchesQuery && matchesStatus;
  });

  async function createTask() {
    if (!newTitle.trim() || !permissions.canCreate) return;
    const created = await taskService.create({
      projectId: project.id,
      projectKey: project.key,
      title: newTitle.trim(),
    });
    setTasks((list) => [created, ...list]);
    setNewTitle("");
    setCreateOpen(false);
    setSelectedId(created.id);
  }

  /** Delete is confirmed, never a single stray click on the row. */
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

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-text">Tasks</h2>
          <p className="text-sm text-text-muted">
            List view for {project.name}. Open a row for full detail.
          </p>
        </div>
        <Button
          leftIcon={<Plus className="size-3.5" />}
          disabled={!permissions.canCreate}
          onClick={() => setCreateOpen(true)}
        >
          Add Task
        </Button>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-subtle" />
          <Input
            className="pl-9"
            placeholder="Search tasks"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as TaskStatus | "all")
          }
        >
          <option value="all">All statuses</option>
          {KANBAN_COLUMNS.map((col) => (
            <option key={col.id} value={col.id}>
              {col.label}
            </option>
          ))}
        </select>
      </div>

      <Card padding={false}>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-surface-subtle text-xs uppercase tracking-wide text-text-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Task</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Priority</th>
                <th className="px-4 py-2.5 font-medium">Assignee</th>
                <th className="px-4 py-2.5 font-medium">Due</th>
                <th className="w-12 px-4 py-2.5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((task) => {
                const assignee = task.assigneeId
                  ? userMap[task.assigneeId]
                  : undefined;
                return (
                  <tr
                    key={task.id}
                    className="cursor-pointer hover:bg-canvas/80"
                    onClick={() => setSelectedId(task.id)}
                  >
                    <td className="px-4 py-3">
                      <div className="font-mono text-[11px] text-text-muted">
                        {task.key}
                      </div>
                      <div className="font-medium text-text">{task.title}</div>
                    </td>
                    <td className="px-4 py-3">
                      <TaskStatusBadge status={task.status} />
                    </td>
                    <td className="px-4 py-3">
                      <PriorityBadge priority={task.priority} />
                    </td>
                    <td className="px-4 py-3">
                      {assignee ? (
                        <div className="flex items-center gap-2">
                          <Avatar initials={assignee.initials} size="sm" />
                          <span className="text-text-secondary">
                            {assignee.name}
                          </span>
                        </div>
                      ) : (
                        <span className="text-text-muted">Unassigned</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-text-muted">
                      {task.dueDate ? formatDate(task.dueDate) : "None"}
                    </td>
                    <td className="px-4 py-3">
                      {/* The row itself opens the drawer, so every click in
                          here must stop: opening the menu (and choosing
                          Delete) should not also open the task behind it. */}
                      <div
                        className="flex justify-end"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Menu
                          label={`${task.key} actions`}
                          trigger={(props) => (
                            <button
                              {...props}
                              type="button"
                              aria-label={`Actions for ${task.key}`}
                              className="inline-flex size-8 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle hover:text-text"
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
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-sm text-text-muted"
                  >
                    No tasks match your filters.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>

      <TaskDetailDrawer
        open={Boolean(selectedId)}
        taskId={selectedId}
        onClose={() => setSelectedId(null)}
        users={users}
        canEdit={permissions.canEdit}
        canMove={permissions.canMove}
        canCreate={permissions.canCreate || permissions.canAssign}
        canDelete={permissions.canDelete}
        onDeleted={(id) =>
          setTasks((list) => list.filter((t) => t.id !== id))
        }
        onUpdated={(updated) =>
          setTasks((list) => list.map((t) => (t.id === updated.id ? updated : t)))
        }
        projects={[project]}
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
            <Button onClick={createTask} disabled={!newTitle.trim()}>
              Create
            </Button>
          </>
        }
      >
        <Input
          label="Title"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="Short, actionable title"
        />
      </Dialog>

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
      {toast}
    </div>
  );
}
