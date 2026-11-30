"use client";

import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { PriorityBadge } from "@/components/ui/Status";
import type { Task, User } from "@/lib/types";
import { formatDate } from "@/lib/utils";
import type { ReactNode } from "react";

import {
  GitBranch,
  GitPullRequest,
  MessageSquare,
  Paperclip,
  ShieldAlert,
  Ticket,
} from "lucide-react";

export function TaskCard({
  task,
  assignee,
  onOpen,
  draggable,
  onDragStart,
  actions,
}: {
  task: Task;
  assignee?: User;
  onOpen: () => void;
  draggable?: boolean;
  onDragStart?: () => void;
  /** Kebab (Edit / Delete) for the corner. A sibling of the card button, not a
   * child: a `<button>` may not nest interactive elements, and a click on the
   * menu must not also trigger the card's open. */
  actions?: ReactNode;
}) {
  const isBlocked = task.status === "blocked";

  return (
    <div className="relative">
      <button
        type="button"
        draggable={draggable}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/task-id", task.id);
          e.dataTransfer.effectAllowed = "move";
          onDragStart?.();
        }}
        onClick={onOpen}
        className={`w-full rounded-[8px] border bg-surface p-3 text-left shadow-[var(--shadow-sm)] transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 ${
          isBlocked ? "border-danger/40" : "border-border"
        }`}
      >
        {isBlocked ? (
          <div className="mb-2 flex items-center gap-1.5 rounded-[4px] bg-danger-bg px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-danger">
            <ShieldAlert className="size-3 shrink-0" strokeWidth={1.75} />
            Blocked
          </div>
        ) : null}
        <div className="flex items-start justify-between gap-2 pr-8">
          <span className="font-mono text-[11px] text-text-muted">{task.key}</span>
          <PriorityBadge priority={task.priority} />
        </div>
        <div className="mt-1.5 text-sm font-medium leading-snug text-text">
          {task.title}
        </div>
        {task.labels.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1">
            {task.labels.map((label) => (
              <Badge key={label} tone="neutral">
                {label}
              </Badge>
            ))}
          </div>
        ) : null}
        {(task.gitBranch || task.pullRequest) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {task.gitBranch ? (
              <span className="inline-flex max-w-full items-center gap-1 truncate rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-text-secondary">
                <GitBranch className="size-3 shrink-0" strokeWidth={1.75} />
                {task.gitBranch}
              </span>
            ) : null}
            {task.pullRequest ? (
              <span className="inline-flex items-center gap-1 rounded-[4px] border border-border bg-surface-subtle px-1.5 py-0.5 text-[10px] text-text-secondary">
                <GitPullRequest className="size-3 shrink-0" strokeWidth={1.75} />
                PR #{task.pullRequest.number}
              </span>
            ) : null}
          </div>
        )}
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-text-muted">
            {task.commentCount > 0 ? (
              <span className="inline-flex items-center gap-1 text-[11px]">
                <MessageSquare className="size-3" strokeWidth={1.75} />
                {task.commentCount}
              </span>
            ) : null}
            {task.hasAttachment || task.attachments.length > 0 ? (
              <Paperclip
                className="size-3"
                strokeWidth={1.75}
                aria-label="Has attachments"
              />
            ) : null}
            {task.jiraIssue ? (
              <span
                className="inline-flex items-center gap-0.5 text-[11px]"
                title={task.jiraIssue.id}
              >
                <Ticket
                  className="size-3"
                  strokeWidth={1.75}
                  aria-label="Linked Jira issue"
                />
                <span className="font-mono">{task.jiraIssue.id}</span>
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {task.dueDate ? (
              <span className="text-[11px] tabular-nums text-text-muted">
                {formatDate(task.dueDate)}
              </span>
            ) : null}
            {assignee ? (
              <Avatar
                initials={assignee.initials}
                size="sm"
                title={assignee.name}
              />
            ) : null}
          </div>
        </div>
      </button>
      {actions ? (
        <div className="absolute right-1.5 top-1.5 z-10">{actions}</div>
      ) : null}
    </div>
  );
}
