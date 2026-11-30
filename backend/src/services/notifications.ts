import type { NotificationItem, NotificationType } from "@frontend/lib/types";
import { newId, nowIso } from "../domain/ids";
import { notFound } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import {
  countWhere,
  deleteWhere,
  findAll,
  insertRecord,
  findOneWhere,
  updateRecord,
  updateWhere,
} from "../database/repositories/repo";

export interface NotifyInput {
  userId: string;
  title: string;
  description: string;
  type: NotificationType;
  href: string;
  projectId?: string;
}

/**
 * Adds one notification to a member's inbox.
 *
 * Returns `undefined` when the recipient does not exist — a fan-out to a
 * deleted member must not leave an orphan row behind. Reads sort by
 * `createdAt` themselves, so rows are appended rather than prepended.
 */
export async function notify(
  input: NotifyInput,
): Promise<NotificationItem | undefined> {
  const recipient = await countWhere(COLLECTIONS.users, { _id: input.userId });
  if (recipient === 0) return undefined;

  const item: NotificationItem = {
    id: newId("ntf"),
    title: input.title,
    description: input.description,
    projectId: input.projectId,
    href: input.href,
    read: false,
    createdAt: nowIso(),
    type: input.type,
    userId: input.userId,
  };
  await insertRecord(COLLECTIONS.notifications, item as unknown as Record<string, unknown>);
  return item;
}

/**
 * Notifications are strictly per-recipient: every read and write resolves the
 * owner first, so one member can never read or mutate another's inbox even if
 * they learn an id.
 */

async function owned(
  userId: string,
  notificationId: string,
): Promise<NotificationItem> {
  const item = await findOneWhere<NotificationItem>(
    COLLECTIONS.notifications,
    { _id: notificationId, userId },
  );
  if (!item) throw notFound("Notification not found.");
  return item;
}

export async function listForUser(userId: string): Promise<NotificationItem[]> {
  const rows = await findAll<NotificationItem>(COLLECTIONS.notifications, {
    userId,
  });
  return rows.sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

export async function unreadCount(userId: string): Promise<number> {
  return countWhere(COLLECTIONS.notifications, { userId, read: false });
}

export async function setRead(
  userId: string,
  notificationId: string,
  read: boolean,
): Promise<NotificationItem> {
  const item = await owned(userId, notificationId);
  if (item.read === read) return item;
  await updateRecord(COLLECTIONS.notifications, notificationId, { read });
  return { ...item, read };
}

export async function markAllRead(userId: string): Promise<NotificationItem[]> {
  await updateWhere(COLLECTIONS.notifications, { userId }, { read: true });
  return listForUser(userId);
}

export async function remove(
  userId: string,
  notificationId: string,
): Promise<void> {
  await owned(userId, notificationId);
  await deleteWhere(COLLECTIONS.notifications, {
    _id: notificationId,
    userId,
  });
}

/** Fan-out helper for services that need to notify several members at once. */
export async function notifyMany(
  userIds: readonly string[],
  input: Omit<NotifyInput, "userId">,
): Promise<NotificationItem[]> {
  const items: NotificationItem[] = [];
  for (const userId of new Set(userIds)) {
    const item = await notify({ ...input, userId });
    if (item) items.push(item);
  }
  return items;
}
