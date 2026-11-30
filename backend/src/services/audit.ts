import type { AuditAction, AuditLogEntry } from "@frontend/lib/types";
import { config } from "../config";
import { COLLECTIONS } from "../database/collections";
import { newId, nowIso } from "../domain/ids";
import { countWhere, deleteWhere, findAll, insertRecord } from "../database/repositories/repo";

export interface AuditInput {
  userId: string;
  action: AuditAction;
  summary: string;
  resourceType: string;
  resourceId?: string;
  resourceLabel: string;
  projectId?: string;
  metadata?: Record<string, string>;
}

/**
 * Audit entries are written by the services, never by the UI. Vault payloads are
 * deliberately never part of `metadata` — only the fact that a reveal happened.
 *
 * ## The retention cap
 *
 * The audit log is the fastest-growing collection, so it is capped at
 * `config.auditLogLimit` rows: after each insert the oldest rows beyond the
 * cap are deleted (the old in-memory store did the same by truncating the
 * array). Keeping "newest N" means `/settings/audit` never slows down as the
 * app is used, at the documented cost that very old entries age out.
 */
export async function record(input: AuditInput): Promise<AuditLogEntry> {
  const entry: AuditLogEntry = {
    id: newId("aud"),
    timestamp: nowIso(),
    userId: input.userId,
    action: input.action,
    summary: input.summary,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    resourceLabel: input.resourceLabel,
    projectId: input.projectId,
    metadata: input.metadata,
  };

  await insertRecord(COLLECTIONS.auditLogs, entry as unknown as Record<string, unknown>);

  // Enforce the cap: delete the oldest rows beyond it. Two concurrent inserts
  // may both trim (or trim the same rows twice) — harmless; the invariant
  // "newest `limit` kept" converges either way.
  const count = await countWhere(COLLECTIONS.auditLogs);
  const excess = count - config.auditLogLimit;
  if (excess > 0) {
    const oldest = await findAll<AuditLogEntry>(COLLECTIONS.auditLogs, {}, {
      sort: { timestamp: 1, _id: 1 },
      limit: excess,
    });
    await deleteWhere(COLLECTIONS.auditLogs, {
      _id: { $in: oldest.map((row) => row.id) },
    });
  }

  return entry;
}

export interface AuditFilters {
  query?: string;
  userId?: string;
  projectId?: string;
  action?: AuditAction | "all";
  from?: string;
  to?: string;
  limit?: number;
}

export async function list(filters: AuditFilters = {}): Promise<AuditLogEntry[]> {
  let list = await findAll<AuditLogEntry>(COLLECTIONS.auditLogs);

  const q = filters.query?.trim().toLowerCase();
  if (q) {
    list = list.filter(
      (entry) =>
        entry.summary.toLowerCase().includes(q) ||
        entry.resourceLabel.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        entry.resourceType.toLowerCase().includes(q),
    );
  }

  // "all" is the UI's sentinel for "no filter"; normalize it away once here so
  // each check below stays a plain comparison.
  const userId =
    filters.userId && filters.userId !== "all" ? filters.userId : undefined;
  const projectId =
    filters.projectId && filters.projectId !== "all"
      ? filters.projectId
      : undefined;
  const action =
    filters.action && filters.action !== "all" ? filters.action : undefined;
  const { from, to } = filters;

  if (userId) list = list.filter((entry) => entry.userId === userId);
  if (projectId) list = list.filter((entry) => entry.projectId === projectId);
  if (action) list = list.filter((entry) => entry.action === action);
  if (from) list = list.filter((entry) => entry.timestamp.slice(0, 10) >= from);
  if (to) list = list.filter((entry) => entry.timestamp.slice(0, 10) <= to);

  list.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
  );
  return filters.limit ? list.slice(0, filters.limit) : list;
}
