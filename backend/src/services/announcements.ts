import type { Announcement, User } from "@frontend/lib/types";
import { newId, nowIso } from "../domain/ids";
import { findAnnouncement, findProject } from "../domain/scope";
import { badRequest } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import {
  deleteRecord,
  findAll,
  insertRecord,
  updateRecord,
  type DocFilter,
} from "../database/repositories/repo";
import * as audit from "./audit";
import { notifyMany } from "./notifications";

/**
 * Announcements.
 *
 * Two audiences: `organization` (visible to everyone, no project) and `project`
 * (visible to that project's members). Reads union both for the project feed so
 * `/projects/:id/announcements` shows org-wide notices alongside local ones.
 *
 * Every function is `async` since Phase 6: announcements live in MongoDB.
 */

export interface AnnouncementCreateInput {
  title: string;
  content: string;
  audience: "organization" | "project";
  projectId?: string;
  priority?: "normal" | "important";
}

export interface AnnouncementPatch {
  title?: string;
  content?: string;
  priority?: "normal" | "important";
  pinned?: boolean;
  archived?: boolean;
}

function byPinnedThenNewest(a: Announcement, b: Announcement): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
}

/**
 * The "not archived" half of the read filters.
 *
 * `$ne: true` rather than `archived: false`: a document written before the
 * field existed has no `archived` key at all, and the old JS `!item.archived`
 * treated that as not archived.
 */
function notArchived(): DocFilter {
  return { archived: { $ne: true } };
}

export async function listByProject(
  projectId: string,
  includeArchived = false,
): Promise<Announcement[]> {
  const items = await findAll<Announcement>(COLLECTIONS.announcements, {
    $or: [{ projectId }, { audience: "organization", projectId: null }],
    ...(includeArchived ? {} : notArchived()),
  });
  return items.sort(byPinnedThenNewest);
}

export async function listOrganization(
  includeArchived = false,
): Promise<Announcement[]> {
  const items = await findAll<Announcement>(COLLECTIONS.announcements, {
    audience: "organization",
    ...(includeArchived ? {} : notArchived()),
  });
  return items.sort(byPinnedThenNewest);
}

export async function create(
  actor: User,
  input: AnnouncementCreateInput,
): Promise<Announcement> {
  if (input.audience === "project" && !input.projectId) {
    throw badRequest("Project announcements require a project.");
  }
  if (input.projectId) await findProject(input.projectId);

  const title = input.title.trim();
  const content = input.content.trim();
  if (!title) throw badRequest("Announcement title is required.");
  if (!content) throw badRequest("Announcement content is required.");

  const item: Announcement = {
    id: newId("ann"),
    title,
    content,
    authorId: actor.id,
    audience: input.audience,
    projectId: input.audience === "project" ? input.projectId : undefined,
    priority: input.priority ?? "normal",
    createdAt: nowIso(),
    pinned: false,
    archived: false,
    attachments: [],
  };

  await insertRecord(
    COLLECTIONS.announcements,
    item as unknown as Record<string, unknown>,
  );

  await audit.record({
    userId: actor.id,
    action: "announcement.created",
    summary: `${actor.name} published ${title}`,
    resourceType: "announcement",
    resourceId: item.id,
    resourceLabel: title,
    projectId: item.projectId,
  });

  await notifyRecipients(item, actor);

  return item;
}

export async function update(
  actor: User,
  announcementId: string,
  patch: AnnouncementPatch,
): Promise<Announcement> {
  const item = await findAnnouncement(announcementId);

  const changes: Record<string, unknown> = {};
  if (patch.title !== undefined) changes.title = patch.title;
  if (patch.content !== undefined) changes.content = patch.content;
  if (patch.priority !== undefined) changes.priority = patch.priority;
  if (patch.pinned !== undefined) changes.pinned = patch.pinned;
  if (patch.archived !== undefined) changes.archived = patch.archived;

  await updateRecord(COLLECTIONS.announcements, announcementId, changes);

  await audit.record({
    userId: actor.id,
    action: "announcement.created",
    summary: `${actor.name} edited announcement ${item.title}`,
    resourceType: "announcement",
    resourceId: item.id,
    resourceLabel: item.title,
    projectId: item.projectId,
    metadata: { fields: Object.keys(patch).join(", ") },
  });

  return { ...item, ...changes } as Announcement;
}

export async function remove(
  actor: User,
  announcementId: string,
): Promise<void> {
  const item = await findAnnouncement(announcementId);

  await deleteRecord(COLLECTIONS.announcements, announcementId);

  await audit.record({
    userId: actor.id,
    action: "announcement.created",
    summary: `${actor.name} deleted announcement ${item.title}`,
    resourceType: "announcement",
    resourceId: item.id,
    resourceLabel: item.title,
    projectId: item.projectId,
  });
}

/** Fans an announcement out to exactly the audience it was addressed to. */
async function notifyRecipients(item: Announcement, actor: User): Promise<void> {
  const recipients =
    item.audience === "project" && item.projectId
      ? (await findProject(item.projectId)).memberIds ?? []
      : (await findAll<{ id: string }>(COLLECTIONS.users)).map((user) => user.id);

  await notifyMany(
    recipients.filter((id) => id !== actor.id),
    {
      title: item.priority === "important" ? `Important · ${item.title}` : item.title,
      description: item.content.slice(0, 140),
      type: "announcement",
      href: item.projectId
        ? `/projects/${item.projectId}/announcements`
        : "/notifications",
      projectId: item.projectId,
    },
  );
}
