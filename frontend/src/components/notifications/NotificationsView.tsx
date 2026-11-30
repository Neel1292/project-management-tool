"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { notificationService } from "@/lib/services";
import type { NotificationItem, NotificationType, Project } from "@/lib/types";
import { cn, formatRelative } from "@/lib/utils";
import {
  AtSign,
  Bell,
  CheckCheck,
  FileUp,
  GitMerge,
  GitPullRequest,
  KeyRound,
  Link2,
  Megaphone,
  MessageSquare,
  Shield,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

const TYPE_META: Record<
  NotificationType,
  { label: string; icon: typeof Bell }
> = {
  task_assigned: { label: "Task assigned", icon: UserPlus },
  task_updated: { label: "Task updated", icon: Bell },
  mention: { label: "Mention", icon: AtSign },
  comment: { label: "Comment", icon: MessageSquare },
  announcement: { label: "Announcement", icon: Megaphone },
  pr_created: { label: "PR created", icon: GitPullRequest },
  pr_merged: { label: "PR merged", icon: GitMerge },
  document_uploaded: { label: "Document uploaded", icon: FileUp },
  vault_updated: { label: "Vault updated", icon: KeyRound },
  permission_changed: { label: "Permission changed", icon: Shield },
  integration_event: { label: "Integration", icon: Link2 },
};

type Filter = "all" | "unread" | NotificationType;

export function NotificationsView({
  initialItems,
  projects,
}: {
  initialItems: NotificationItem[];
  projects: Project[];
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState(false);

  const projectMap = useMemo(
    () => Object.fromEntries(projects.map((p) => [p.id, p])),
    [projects],
  );

  const unreadCount = items.filter((n) => !n.read).length;

  const filtered = items.filter((item) => {
    if (filter === "all") return true;
    if (filter === "unread") return !item.read;
    return item.type === filter;
  });

  async function markAllRead() {
    setBusy(true);
    const next = await notificationService.markAllRead();
    setItems(next);
    setBusy(false);
  }

  async function openNotification(item: NotificationItem) {
    if (!item.read) {
      const updated = await notificationService.markRead(item.id);
      if (updated) {
        setItems((list) =>
          list.map((n) => (n.id === item.id ? updated : n)),
        );
      }
    }
    router.push(item.href);
  }

  async function toggleRead(item: NotificationItem) {
    const updated = item.read
      ? await notificationService.markUnread(item.id)
      : await notificationService.markRead(item.id);
    if (updated) {
      setItems((list) => list.map((n) => (n.id === item.id ? updated : n)));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-text">
            Notifications
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            {unreadCount > 0
              ? `${unreadCount} unread · click an item to open the related page.`
              : "You are caught up."}
          </p>
        </div>
        <Button
          variant="secondary"
          leftIcon={<CheckCheck className="size-3.5" />}
          disabled={busy || unreadCount === 0}
          onClick={() => void markAllRead()}
        >
          Mark all as read
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ["all", "All"],
            ["unread", "Unread"],
            ["task_assigned", "Assigned"],
            ["comment", "Comments"],
            ["announcement", "Announcements"],
            ["vault_updated", "Vault"],
            ["integration_event", "Integrations"],
          ] as Array<[Filter, string]>
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setFilter(value)}
            className={cn(
              "rounded-[6px] border px-2.5 py-1.5 text-xs font-medium",
              filter === value
                ? "border-primary bg-primary-soft text-primary"
                : "border-border bg-surface text-text-secondary hover:bg-surface-subtle",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No notifications"
          description="New assignments, comments, and project events will appear here."
        />
      ) : (
        <Card padding={false}>
          <ul className="divide-y divide-border">
            {filtered.map((item) => {
              const meta = TYPE_META[item.type];
              const Icon = meta.icon;
              const project = item.projectId
                ? projectMap[item.projectId]
                : undefined;
              return (
                <li
                  key={item.id}
                  className={cn(
                    "flex gap-3 px-4 py-3 transition-colors",
                    !item.read ? "bg-primary-soft/30" : "bg-surface",
                  )}
                >
                  <div
                    className={cn(
                      "mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-[8px] border",
                      !item.read
                        ? "border-primary/20 bg-primary-soft text-primary"
                        : "border-border bg-surface-subtle text-text-muted",
                    )}
                  >
                    <Icon className="size-4" />
                  </div>

                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => void openNotification(item)}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-text">
                        {item.title}
                      </span>
                      {!item.read ? (
                        <Badge tone="primary">Unread</Badge>
                      ) : null}
                      <Badge tone="neutral">{meta.label}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-text-secondary">
                      {item.description}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-text-muted">
                      {project ? (
                        <span className="inline-flex items-center gap-1">
                          <span
                            className="size-1.5 rounded-full"
                            style={{ backgroundColor: project.iconColor }}
                          />
                          {project.name}
                        </span>
                      ) : (
                        <span>Organization</span>
                      )}
                      <span>·</span>
                      <span>{formatRelative(item.createdAt)}</span>
                    </div>
                  </button>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void toggleRead(item)}
                    >
                      {item.read ? "Mark unread" : "Mark read"}
                    </Button>
                    <Link
                      href={item.href}
                      className="text-[11px] font-medium text-primary hover:underline"
                      onClick={() => {
                        if (!item.read) void notificationService.markRead(item.id);
                      }}
                    >
                      Open
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
