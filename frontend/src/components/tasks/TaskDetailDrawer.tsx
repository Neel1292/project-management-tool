"use client";

import { TaskAttributesPanel } from "@/components/tasks/TaskAttributesPanel";
import { TaskDefinitionOfDone } from "@/components/tasks/TaskDefinitionOfDone";
import { TaskDevPipeline } from "@/components/tasks/TaskDevPipeline";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Dialog, Drawer } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { PriorityBadge, TaskStatusBadge } from "@/components/ui/Status";
import { useToast } from "@/components/ui/Toast";
import { taskService, vaultService, type TaskDetailPatch } from "@/lib/services";
import type {
  Project,
  Task,
  TaskPriority,
  TaskStatus,
  User,
  VaultItem,
} from "@/lib/types";
import { KANBAN_COLUMNS } from "@/lib/types";
import { formatRelative, normalizeIsoDate } from "@/lib/utils";
import { Calendar, Copy, History } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * The drawer's editable fields, exactly as the user last typed them.
 *
 * Kept separate from `Task` on purpose: the server copy stays authoritative
 * until Update is pressed, so nothing here writes to the API implicitly. That
 * separation is what makes "disabled until edited" computable — the two copies
 * are compared field by field.
 */
interface TaskDraft {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  /** `""` is the select's "Unassigned" option. */
  assigneeId: string;
  /** Raw `<input type="date">` value: ISO when set, `""` when empty. */
  dueDate: string;
}

function draftOf(task: Task): TaskDraft {
  return {
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    assigneeId: task.assigneeId ?? "",
    dueDate: task.dueDate ?? "",
  };
}

export function TaskDetailDrawer({
  taskId,
  open,
  onClose,
  users,
  onUpdated,
  canEdit,
  canMove,
  canCreate,
  canDelete,
  onDeleted,
  projects = [],
}: {
  taskId: string | null;
  open: boolean;
  onClose: () => void;
  users: User[];
  onUpdated: (task: Task) => void;
  canEdit: boolean;
  canMove: boolean;
  canCreate: boolean;
  canDelete: boolean;
  /** The parent drops the task from its list; the drawer only owned the view. */
  onDeleted: (taskId: string) => void;
  projects?: Project[];
}) {
  const [task, setTask] = useState<Task | null>(null);
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [vaultItems, setVaultItems] = useState<VaultItem[]>([]);
  const [copied, setCopied] = useState(false);
  /** A close was requested while there was something unsaved to lose. */
  const [confirming, setConfirming] = useState(false);
  /** Delete asked for; waiting on the member's explicit confirmation. */
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { flash, toast } = useToast();
  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const projectMap = Object.fromEntries(projects.map((p) => [p.id, p]));

  /**
   * Clear stale data when the drawer opens for a *different* task.
   *
   * Done during render rather than inside the effect below. React explicitly
   * supports adjusting state while rendering when it depends on a prop: it
   * re-renders immediately without a wasted commit, and the effect then only
   * has one job — fetching. Clearing inside the effect instead would produce a
   * second render pass showing the previous task for one frame.
   *
   * @see https://react.dev/reference/react/useState#storing-information-from-previous-renders
   */
  const [shownTaskId, setShownTaskId] = useState<string | null>(null);
  if (open && taskId && taskId !== shownTaskId) {
    setShownTaskId(taskId);
    setTask(null);
    setDraft(null);
    setVaultItems([]);
    setConfirmDelete(false);
  }

  /**
   * Closing drops every local copy.
   *
   * All three call sites keep this component mounted, so without this a
   * reopened drawer would render the discarded draft for a frame — or keep
   * it entirely, if the refetch failed — before the server copy arrived.
   * Clearing here means a reopened drawer can only ever show what the
   * database holds, which is the whole point of the draft model.
   */
  if (
    !open &&
    (task !== null ||
      draft !== null ||
      confirming ||
      confirmDelete ||
      comment !== "" ||
      copied)
  ) {
    setTask(null);
    setDraft(null);
    setVaultItems([]);
    setComment("");
    setConfirming(false);
    setConfirmDelete(false);
    setCopied(false);
  }

  useEffect(() => {
    if (!open || !taskId) return;

    // `cancelled` guards against setting state after the drawer closes or the
    // user picks a different task while the fetch was still in flight.
    let cancelled = false;
    taskService.getById(taskId).then((found) => {
      if (cancelled) return;
      setTask(found ?? null);
      setDraft(found ? draftOf(found) : null);
      if (found) {
        void vaultService.listByProject(found.projectId).then((items) => {
          if (!cancelled) setVaultItems(items.filter((i) => i.type !== "env_var"));
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, taskId]);

  /** True when any field differs from what the server last confirmed. */
  const dirty =
    task !== null &&
    draft !== null &&
    (draft.title !== task.title ||
      draft.description !== task.description ||
      draft.status !== task.status ||
      draft.priority !== task.priority ||
      draft.assigneeId !== (task.assigneeId ?? "") ||
      normalizeIsoDate(draft.dueDate) !== (task.dueDate ?? ""));

  function edit<K extends keyof TaskDraft>(key: K, value: TaskDraft[K]) {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  }

  /**
   * The drawer's only exit, so one check guards the X, Escape and the
   * backdrop alike. A clean drawer closes at once; one holding unsaved work
   * asks first, because closing throws that work away and the member has not
   * been told yet. Discarding is an explicit choice, never a side effect of
   * reaching for the close button.
   *
   * The comment box counts too: `dirty` only tracks the fields Update sends,
   * but a typed comment is equally unrecoverable, so the two are OR-ed here
   * (and deliberately not in `dirty`, which must keep meaning "Update would
   * send something").
   */
  function requestClose() {
    // While a confirm dialog is up it owns Escape and the backdrop; the
    // drawer must not re-open what the dialog just dismissed. Both components
    // listen on `document`, so this guard keeps the outcome the same no matter
    // which listener runs first.
    if (confirming || confirmDelete) return;
    if (dirty || comment.trim() !== "") {
      setConfirming(true);
      return;
    }
    onClose();
  }

  /**
   * The delete path, behind its own explicit confirmation.
   *
   * It bypasses the discard question on purpose: confirming a delete is a
   * stronger statement than closing, so asking "discard your edits?" first
   * would be two prompts for one decision. The list learns about it through
   * `onDeleted` — the drawer never owned the parent's copy.
   */
  async function deleteTask() {
    if (!task || deleting) return;
    setDeleting(true);
    const result = await taskService.remove(task.id);
    setDeleting(false);
    setConfirmDelete(false);

    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    flash("Task deleted.", "success");
    onDeleted(task.id);
    onClose();
  }

  /**
   * The drawer's only write path.
   *
   * Nothing is PATCHed while typing; pressing Update sends exactly the fields
   * that changed (ownership goes through its own endpoint, because it has its
   * own capability) and the result is reported as a toast — success, the
   * server's own error text, a warning for an invalid edit, or an honest
   * "nothing to update" when the raw edits normalize away to no change.
   */
  async function submitUpdate() {
    if (!task || !draft || saving || !dirty) return;
    if (draft.status !== task.status && !canMove) {
      flash("You don't have permission to move this task.", "warn");
      return;
    }

    const title = draft.title.trim();
    if (!title) {
      flash("Title can't be empty.", "warn");
      return;
    }

    const patch: TaskDetailPatch = {};
    if (title !== task.title) patch.title = title;
    if (draft.description !== task.description) {
      patch.description = draft.description;
    }
    if (draft.priority !== task.priority) patch.priority = draft.priority;
    if (draft.status !== task.status) patch.status = draft.status;
    const dueDate = normalizeIsoDate(draft.dueDate);
    if (dueDate !== (task.dueDate ?? "")) {
      // `null` clears the date: JSON.stringify drops `undefined`, which would
      // round-trip as "never changed".
      patch.dueDate = dueDate === "" ? null : dueDate;
    }
    const assigneeChanged = draft.assigneeId !== (task.assigneeId ?? "");

    if (Object.keys(patch).length === 0 && !assigneeChanged) {
      // The raw edits normalized away (trailing spaces, a repaired year).
      // Say so instead of calling the API with an empty patch.
      setDraft(draftOf(task));
      flash("Nothing to update.", "info");
      return;
    }

    setSaving(true);
    let updated: Task | null = null;

    if (Object.keys(patch).length > 0) {
      const result = await taskService.update(task.id, patch);
      if ("error" in result) {
        setSaving(false);
        flash(result.error, "error");
        return;
      }
      updated = result;
    }

    if (assigneeChanged) {
      const assigned = await taskService.assign(
        task.id,
        draft.assigneeId || null,
      );
      if ("error" in assigned) {
        setSaving(false);
        if (updated) {
          setTask(updated);
          setDraft(draftOf(updated));
          onUpdated(updated);
        }
        flash(
          `Saved, but the assignee change failed: ${assigned.error}`,
          "error",
        );
        return;
      }
      updated = assigned;
    }

    setSaving(false);
    if (updated === null) {
      // Unreachable: both write paths either assign `updated` or return early.
      // Kept as a guard so a future refactor fails loudly here rather than
      // silently skipping the state commit.
      flash("Nothing to update.", "info");
      return;
    }
    setTask(updated);
    setDraft(draftOf(updated));
    onUpdated(updated);
    flash("Task updated.", "success");
  }

  async function submitComment() {
    if (!task || !comment.trim()) return;
    setSaving(true);
    const updated = await taskService.addComment(task.id, comment.trim());
    setSaving(false);
    if (updated) {
      setTask(updated);
      onUpdated(updated);
      setComment("");
    }
  }

  async function copyKey() {
    if (!task) return;
    try {
      await navigator.clipboard.writeText(task.key);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  }

  const project = task ? projectMap[task.projectId] : undefined;
  const reporter = task ? userMap[task.reporterId] : undefined;

  return (
    <>
      <Drawer
        open={open}
        onClose={requestClose}
        title={
          task ? (
            <span className="flex min-w-0 items-center gap-2">
              <span className="font-mono text-xs text-text-muted">{task.key}</span>
              <span className="truncate">{task.title}</span>
            </span>
          ) : (
            "Task"
          )
        }
        widthClassName="max-w-3xl"
      >
        {!task || !draft ? (
          <div className="p-6 text-sm text-text-muted">Loading task…</div>
        ) : (
          <div className="space-y-6 p-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
              <button
                type="button"
                onClick={() => void copyKey()}
                className="inline-flex items-center gap-1 rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.5 font-mono hover:border-border-strong"
              >
                {task.key}
                <Copy className="size-3" strokeWidth={1.75} />
                {copied ? <span className="text-success">Copied</span> : null}
              </button>
              <span className="inline-flex items-center gap-1">
                <History className="size-3" strokeWidth={1.75} />
                Updated {formatRelative(task.updatedAt)}
              </span>
              {reporter ? <span>Opened by {reporter.name}</span> : null}
              <TaskStatusBadge status={task.status} />
              <PriorityBadge priority={task.priority} />
            </div>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_240px]">
              <div className="space-y-6">
                <div className="space-y-3">
                  <label className="block text-xs font-medium uppercase tracking-wide text-text-muted">
                    Title
                  </label>
                  <input
                    className="w-full rounded-[6px] border border-border-strong bg-surface px-3 py-2 text-base font-semibold text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:opacity-60"
                    value={draft.title}
                    disabled={!canEdit}
                    onChange={(e) => edit("title", e.target.value)}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm">
                    <span className="mb-1.5 block text-xs font-medium text-text-muted">
                      Status
                    </span>
                    <select
                      className="h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2 text-sm disabled:opacity-60"
                      value={draft.status}
                      disabled={!canMove}
                      onChange={(e) =>
                        edit("status", e.target.value as TaskStatus)
                      }
                    >
                      {KANBAN_COLUMNS.map((col) => (
                        <option key={col.id} value={col.id}>
                          {col.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    <span className="mb-1.5 block text-xs font-medium text-text-muted">
                      Priority
                    </span>
                    <select
                      className="h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2 text-sm disabled:opacity-60"
                      value={draft.priority}
                      disabled={!canEdit}
                      onChange={(e) =>
                        edit("priority", e.target.value as TaskPriority)
                      }
                    >
                      {(
                        ["low", "medium", "high", "critical"] as TaskPriority[]
                      ).map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    <span className="mb-1.5 block text-xs font-medium text-text-muted">
                      Assignee
                    </span>
                    <select
                      className="h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2 text-sm disabled:opacity-60"
                      value={draft.assigneeId}
                      disabled={!canCreate && !canEdit}
                      onChange={(e) => edit("assigneeId", e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    <span className="mb-1.5 flex items-center gap-1 text-xs font-medium text-text-muted">
                      <Calendar className="size-3" strokeWidth={1.75} />
                      Due date
                    </span>
                    {/*
                      Uncontrolled on purpose: `defaultValue` plus a remount key
                      instead of `value`. Chromium parses the year segment on
                      every keystroke, and echoing its half-typed answer back
                      through a controlled value made it reject further digits
                      (typing "0" or "2002" appeared to do nothing). The key
                      remounts the field only when the server-confirmed date
                      changes, which is the one moment a fresh defaultValue is
                      wanted; between saves the browser owns the input.
                    */}
                    <input
                      type="date"
                      key={`${task.id}:${task.dueDate ?? ""}`}
                      className="h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2 text-sm disabled:opacity-60"
                      defaultValue={draft.dueDate}
                      disabled={!canEdit}
                      onChange={(e) => edit("dueDate", e.target.value)}
                    />
                  </label>
                </div>

                <div>
                  <label className="block text-xs font-medium uppercase tracking-wide text-text-muted">
                    Description
                  </label>
                  <textarea
                    className="mt-1.5 min-h-28 w-full rounded-[6px] border border-border-strong bg-surface px-3 py-2 text-sm text-text-secondary focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:opacity-60"
                    value={draft.description}
                    disabled={!canEdit}
                    onChange={(e) => edit("description", e.target.value)}
                  />
                </div>

                {canEdit || canMove || canCreate ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border bg-surface-subtle px-3 py-2.5">
                    <p className="text-xs text-text-muted">
                      {dirty
                        ? "You have unsaved changes."
                        : "Edits apply only when you select Update."}
                    </p>
                    <Button
                      size="sm"
                      disabled={!dirty || saving}
                      onClick={() => void submitUpdate()}
                    >
                      {saving ? "Updating…" : "Update"}
                    </Button>
                  </div>
                ) : null}

                <TaskDefinitionOfDone items={task.checklist} />
                <TaskDevPipeline task={task} />

                <div>
                  <h3 className="text-sm font-semibold text-text">
                    Activity & Comments
                  </h3>
                  <ul className="mt-2 space-y-3">
                    {task.comments.map((item) => {
                      const author = userMap[item.authorId];
                      return (
                        <li key={item.id} className="flex gap-2">
                          <Avatar
                            initials={author?.initials ?? "?"}
                            size="sm"
                            title={author?.name}
                          />
                          <div className="min-w-0 flex-1 rounded-[8px] border border-border bg-surface-subtle px-3 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-text">
                                {author?.name ?? "Unknown"}
                              </span>
                              <span className="text-[11px] text-text-subtle">
                                {formatRelative(item.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1 text-sm text-text-secondary">
                              {item.body}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="mt-3 space-y-2">
                    <Input
                      placeholder="Add a comment or note"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />
                    <Button
                      size="sm"
                      onClick={() => void submitComment()}
                      disabled={saving || !comment.trim()}
                    >
                      Add comment
                    </Button>
                  </div>
                </div>

                <div className="border-t border-border pt-3 text-xs text-text-muted">
                  Reporter: {reporter?.name ?? "Unknown"} · Updated{" "}
                  {formatRelative(task.updatedAt)}
                  {saving ? " · Saving…" : null}
                </div>
              </div>

              <TaskAttributesPanel
                task={task}
                project={project}
                vaultItems={vaultItems}
                canDelete={canDelete}
                onDelete={() => setConfirmDelete(true)}
              />
            </div>
          </div>
        )}
        {toast}
      </Drawer>
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Discard unsaved changes?"
        description="Your changes have not been saved to the task. Discarding them cannot be undone."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Keep editing
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirming(false);
                onClose();
              }}
            >
              Discard
            </Button>
          </>
        }
      />
      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this task?"
        description="This cannot be undone. The task and its activity are removed from the project."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={deleting} onClick={() => void deleteTask()}>
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </>
        }
      />
    </>
  );
}
