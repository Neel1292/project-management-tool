"use client";

import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { announcementService } from "@/lib/services";
import type { Announcement, User } from "@/lib/types";
import { cn, formatRelative } from "@/lib/utils";
import {
  Archive,
  Megaphone,
  Paperclip,
  Pin,
  Plus,
  Star,
} from "lucide-react";
import { useMemo, useState } from "react";

type Permissions = {
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

export function AnnouncementsView({
  projectId,
  projectName,
  initialItems,
  users,
  permissions,
}: {
  projectId: string;
  projectName: string;
  initialItems: Announcement[];
  users: User[];
  permissions: Permissions;
}) {
  const [items, setItems] = useState(initialItems);
  const [showArchived, setShowArchived] = useState(false);
  const [filter, setFilter] = useState<"all" | "project" | "organization">(
    "all",
  );
  const [composerOpen, setComposerOpen] = useState(false);
  const { flash, toast } = useToast();
  const [busy, setBusy] = useState(false);

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [audience, setAudience] = useState<"project" | "organization">(
    "project",
  );
  const [priority, setPriority] = useState<"normal" | "important">("normal");

  const userMap = useMemo(
    () => Object.fromEntries(users.map((u) => [u.id, u])),
    [users],
  );

  const visible = items
    .filter((item) => (showArchived ? true : !item.archived))
    .filter((item) => {
      if (filter === "all") return true;
      return item.audience === filter;
    });

  async function refresh() {
    const next = await announcementService.listByProject(projectId, {
      includeArchived: true,
    });
    setItems(next);
  }

  async function createAnnouncement() {
    if (!title.trim() || !content.trim()) return;
    setBusy(true);
    const result = await announcementService.create({
      title,
      content,
      audience,
      projectId: audience === "project" ? projectId : undefined,
      priority,
    });
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setComposerOpen(false);
    setTitle("");
    setContent("");
    setAudience("project");
    setPriority("normal");
    await refresh();
    flash(
      audience === "organization"
        ? "Organization announcement posted."
        : "Project announcement posted.",
      "success",
    );
  }

  async function togglePin(item: Announcement) {
    if (!permissions.canEdit) return;
    const result = await announcementService.update(item.id, {
      pinned: !item.pinned,
    });
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setItems((list) => list.map((row) => (row.id === item.id ? result : row)));
  }

  async function toggleImportant(item: Announcement) {
    if (!permissions.canEdit) return;
    const result = await announcementService.update(item.id, {
      priority: item.priority === "important" ? "normal" : "important",
    });
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setItems((list) => list.map((row) => (row.id === item.id ? result : row)));
  }

  async function toggleArchive(item: Announcement) {
    if (!permissions.canEdit) return;
    const result = await announcementService.update(item.id, {
      archived: !item.archived,
      pinned: item.archived ? item.pinned : false,
    });
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setItems((list) => list.map((row) => (row.id === item.id ? result : row)));
    flash(
      item.archived ? "Announcement restored." : "Announcement archived.",
      "success",
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Megaphone className="size-5 text-primary" />
            <h2 className="text-lg font-semibold text-text">Announcements</h2>
          </div>
          <p className="mt-1 text-sm text-text-muted">
            Broadcasts for {projectName}, plus organization-wide notices visible
            here.
          </p>
        </div>
        <Button
          leftIcon={<Plus className="size-3.5" />}
          disabled={!permissions.canCreate}
          onClick={() => setComposerOpen(true)}
        >
          New announcement
        </Button>
      </div>

      {toast}

      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["all", "All"],
            ["project", "Project"],
            ["organization", "Organization"],
          ] as const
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
        <label className="ml-auto inline-flex items-center gap-2 text-xs text-text-muted">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          Show archived
        </label>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title="No announcements"
          description="Project Managers can post project updates. Organization admins can broadcast company-wide notices."
          action={
            permissions.canCreate ? (
              <Button onClick={() => setComposerOpen(true)}>
                New announcement
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {visible.map((item) => {
            const author = userMap[item.authorId];
            return (
              <Card
                key={item.id}
                className={cn(
                  "!p-4",
                  item.archived && "opacity-70",
                  item.pinned && "border-primary/30",
                )}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-text">
                        {item.title}
                      </h3>
                      {item.pinned ? <Badge tone="primary">Pinned</Badge> : null}
                      {item.priority === "important" ? (
                        <Badge tone="warning">Important</Badge>
                      ) : null}
                      <Badge
                        tone={
                          item.audience === "organization" ? "vault" : "neutral"
                        }
                      >
                        {item.audience === "organization"
                          ? "Organization"
                          : "Project"}
                      </Badge>
                      {item.archived ? (
                        <Badge tone="neutral">Archived</Badge>
                      ) : null}
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                      {item.content}
                    </p>
                    {item.attachments.length > 0 ? (
                      <ul className="mt-3 space-y-1">
                        {item.attachments.map((file) => (
                          <li
                            key={file.id}
                            className="inline-flex items-center gap-1.5 rounded-[6px] border border-border bg-surface-subtle px-2 py-1 text-xs text-text-secondary mr-2"
                          >
                            <Paperclip className="size-3" />
                            {file.name}
                            <span className="text-text-muted">
                              {file.sizeLabel}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                      <Avatar
                        initials={author?.initials ?? "?"}
                        size="sm"
                        title={author?.name}
                      />
                      <span>{author?.name ?? "Unknown"}</span>
                      <span>·</span>
                      <span>{formatRelative(item.createdAt)}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 sm:justify-end">
                    <Button
                      size="sm"
                      variant="ghost"
                      leftIcon={<Pin className="size-3.5" />}
                      disabled={!permissions.canEdit || item.archived}
                      onClick={() => void togglePin(item)}
                    >
                      {item.pinned ? "Unpin" : "Pin"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      leftIcon={<Star className="size-3.5" />}
                      disabled={!permissions.canEdit || item.archived}
                      onClick={() => void toggleImportant(item)}
                    >
                      {item.priority === "important"
                        ? "Unmark important"
                        : "Mark important"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      leftIcon={<Archive className="size-3.5" />}
                      disabled={!permissions.canEdit}
                      onClick={() => void toggleArchive(item)}
                    >
                      {item.archived ? "Restore" : "Archive"}
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        title="New announcement"
        description="Project Managers post to the project. Organization audience reaches the whole company."
        footer={
          <>
            <Button variant="secondary" onClick={() => setComposerOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy || !title.trim() || !content.trim()}
              onClick={() => void createAnnouncement()}
            >
              Post
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Short headline"
          />
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium text-text-secondary">Content</span>
            <textarea
              className="min-h-28 rounded-[6px] border border-border-strong bg-surface px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="What should the team know?"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-text-secondary">Audience</span>
              <select
                className="h-9 rounded-[6px] border border-border-strong bg-surface px-2"
                value={audience}
                onChange={(e) =>
                  setAudience(e.target.value as "project" | "organization")
                }
              >
                <option value="project">This project</option>
                <option value="organization">Organization-wide</option>
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-text-secondary">Priority</span>
              <select
                className="h-9 rounded-[6px] border border-border-strong bg-surface px-2"
                value={priority}
                onChange={(e) =>
                  setPriority(e.target.value as "normal" | "important")
                }
              >
                <option value="normal">Normal</option>
                <option value="important">Important</option>
              </select>
            </label>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
