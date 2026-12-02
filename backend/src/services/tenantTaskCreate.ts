import type { Project, Task, TaskPriority, TaskStatus } from "@frontend/lib/types";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { insertForTenant } from "../database/repositories/tenantRepo";
import { newId, nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";

/**
 * First tenant-aware task write. Restrict input to local task fields; assignee,
 * links, comments, notifications and legacy audit writes must wait until their
 * full downstream tenancy has been verified.
 */
export interface TenantTaskCreateInput {
  title: string;
  description?: string;
  priority?: TaskPriority;
  status?: TaskStatus;
  dueDate?: string;
  labels?: string[];
}

/**
 * One MongoDB transaction joins the current membership, parent project,
 * explicit task.create permission, key allocation, task insert and project stats.
 * The project write serializes competing task creators on the same project.
 * Nothing is selected by a client-controlled organizationId.
 */
export async function createTenantTask(
  scope: TenantScope,
  projectId: string,
  input: TenantTaskCreateInput,
): Promise<Pick<Task, "id" | "key" | "projectId" | "title" | "status">> {
  const parentFilter = withTenantFilter(scope, { _id: projectId });
  const membershipFilter = { organizationId: scope.organizationId, userId: scope.actorId, status: "active" };
  const assignmentFilter = withTenantFilter(scope, { projectId, userId: scope.actorId });
  const taskFilter = withTenantFilter(scope, { projectId });
  const db = requireMongoDb();

  return withTransaction(async (session) => {
    const membership = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships)
      .findOne(membershipFilter, { session });
    if (!membership) throw forbidden("An active organization membership is required.");

    const project = await db.collection<AnyDoc>(COLLECTIONS.projects)
      .findOne(parentFilter, { session }) as (Project & { tenantTaskSequence?: number }) | null;
    if (!project) throw notFound("Project not found.");
    if (project.status === "archived") throw conflict("Archived projects are read-only.");

    const assignment = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments)
      .findOne(assignmentFilter, { session });
    if (!assignment || assignment.overrides?.["task.create"] !== "allow") throw forbidden();

    // Numeric keys retain the legacy PROJECT-1, PROJECT-2 convention. Existing
    // tenant-owned task keys are considered, without reading foreign/legacy rows.
    const keys = await db.collection<AnyDoc>(COLLECTIONS.tasks)
      .find(taskFilter, { session, projection: { key: 1 } }).toArray();
    const prefix = project.key + "-";
    const highest = keys.reduce((max, row) => {
      const suffix = typeof row.key === "string" && row.key.startsWith(prefix)
        ? row.key.slice(prefix.length) : "";
      return /^\d+$/.test(suffix) ? Math.max(max, Number(suffix)) : max;
    }, 0);
    const previousSequence = Number.isSafeInteger(project.tenantTaskSequence)
      ? (project.tenantTaskSequence as number) : 0;
    const sequence = Math.max(highest, previousSequence) + 1;
    if (!Number.isSafeInteger(sequence)) throw conflict("Task key sequence exhausted.");

    const createdAt = nowIso();
    const task: Task = {
      id: newId("task"),
      key: prefix + sequence,
      title: input.title,
      description: input.description ?? "",
      projectId,
      status: input.status ?? "todo",
      priority: input.priority ?? "medium",
      reporterId: scope.actorId,
      dueDate: input.dueDate,
      labels: input.labels ?? [],
      commentCount: 0,
      hasAttachment: false,
      hasPr: false,
      checklist: [],
      comments: [],
      attachments: [],
      updatedAt: createdAt,
    };
    // Never trust client-provided ownership. The tenant repository sets it.
    await insertForTenant(scope, COLLECTIONS.tasks, task as unknown as Record<string, unknown>, session);

    const stats = await db.collection<AnyDoc>(COLLECTIONS.tasks)
      .aggregate<{ _id: string; count: number }>([
        { $match: taskFilter },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ], { session }).toArray();
    const count = stats.reduce((sum, row) => sum + row.count, 0);
    const done = stats.find(row => row._id === "done")?.count ?? 0;
    const blocked = stats.find(row => row._id === "blocked")?.count ?? 0;
    const update = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      parentFilter,
      { $set: {
        tenantTaskSequence: sequence,
        openTasks: count - done,
        blockedTasks: blocked,
        progress: count ? Math.round(done / count * 100) : 0,
        lastActivity: createdAt,
      } },
      { session },
    );
    if (update.matchedCount !== 1) throw notFound("Project not found.");
    return { id: task.id, key: task.key, projectId, title: task.title, status: task.status };
  });
}
