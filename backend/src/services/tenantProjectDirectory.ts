import type { Project } from "@frontend/lib/types";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import type { ListOptions } from "../http/pagination";

/**
 * The project directory is built with ONE MongoDB aggregation. A tenant-owned
 * project is visible only if the same actor has an explicit project.view=allow
 * override on a tenant-owned role assignment for that very project.
 *
 * The lookup is performed BEFORE skip/limit. Paging the project collection
 * first would return short/inconsistent pages and could expose counts of
 * foreign or unauthorized projects.
 *
 * This intentionally does not use legacy User.orgRole, global permission
 * templates or unscoped project services. It is an opt-in T4 read path only.
 */
export async function listAuthorizedTenantProjects(
  scope: TenantScope,
  { limit, offset }: ListOptions,
): Promise<Array<Pick<Project, "id" | "key" | "name" | "status">>> {
  // Reject forged, unbranded scope even when the collection happens to be empty.
  const tenantMatch = withTenantFilter(scope);

  const cursor = requireMongoDb().collection<AnyDoc>(COLLECTIONS.projects).aggregate<{
    id: string;
    key: string;
    name: string;
    status: Project["status"];
  }>([
    { $match: tenantMatch },
    {
      $lookup: {
        from: COLLECTIONS.projectRoleAssignments,
        let: { projectId: "$_id" },
        pipeline: [
          {
            $match: {
              organizationId: scope.organizationId,
              userId: scope.actorId,
              $expr: {
                $and: [
                  { $eq: ["$projectId", "$$projectId"] },
                  { $eq: [{ $getField: { field: "project.view", input: "$overrides" } }, "allow"] },
                ],
              },
            },
          },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: "explicitAccess",
      },
    },
    { $match: { "explicitAccess.0": { $exists: true } } },
    { $sort: { key: 1, _id: 1 } },
    { $skip: offset },
    { $limit: limit },
    {
      $project: {
        _id: 0,
        id: "$_id",
        key: 1,
        name: 1,
        status: 1,
      },
    },
  ]);
  return cursor.toArray();
}
