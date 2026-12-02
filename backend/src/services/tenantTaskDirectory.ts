import type { Task } from "@frontend/lib/types";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import type { ListOptions } from "../http/pagination";

/** Read-only, explicitly authorized task summaries. No task comments, secret
 * integration details, or unscoped legacy task repository reads are used.
 */
export type TenantTaskSummary = Pick<Task, "id" | "key" | "title" | "projectId" | "status">;

/**
 * A task is listed only when:
 * 1) it is owned by the verified session tenant;
 * 2) its parent project is owned by the SAME tenant; and
 * 3) the actor has an assignment on that project with an explicit task.view
 *    "allow" override in the same tenant.
 *
 * Both joins run inside MongoDB BEFORE ordering/pagination. Never apply
 * filtering after skip/limit, and never use global org roles as fallback.
 */
export async function listAuthorizedTenantTasks(
  scope: TenantScope,
  { limit, offset }: ListOptions,
  projectId?: string,
): Promise<TenantTaskSummary[]> {
  const tenantMatch = withTenantFilter(scope, projectId ? { projectId } : {});
  return requireMongoDb().collection<AnyDoc>(COLLECTIONS.tasks)
    .aggregate<TenantTaskSummary>([
      { $match: tenantMatch },
      {
        $lookup: {
          from: COLLECTIONS.projects,
          let: { parentId: "$projectId" },
          pipeline: [
            {
              $match: {
                organizationId: scope.organizationId,
                $expr: { $eq: ["$_id", "$$parentId"] },
              },
            },
            {
              $lookup: {
                from: COLLECTIONS.projectRoleAssignments,
                let: { authorizedProjectId: "$_id" },
                pipeline: [
                  {
                    $match: {
                      organizationId: scope.organizationId,
                      userId: scope.actorId,
                      $expr: {
                        $and: [
                          { $eq: ["$projectId", "$$authorizedProjectId"] },
                          {
                            $eq: [
                              { $getField: { field: "task.view", input: "$overrides" } },
                              "allow",
                            ],
                          },
                        ],
                      },
                    },
                  },
                  { $limit: 1 },
                  { $project: { _id: 1 } },
                ],
                as: "explicitTaskPermission",
              },
            },
            { $match: { "explicitTaskPermission.0": { $exists: true } } },
            { $limit: 1 },
            { $project: { _id: 1 } },
          ],
          as: "authorizedParent",
        },
      },
      { $match: { "authorizedParent.0": { $exists: true } } },
      { $sort: { key: 1, _id: 1 } },
      { $skip: offset },
      { $limit: limit },
      {
        $project: {
          _id: 0,
          id: "$_id",
          key: 1,
          title: 1,
          projectId: 1,
          status: 1,
        },
      },
    ]).toArray();
}
