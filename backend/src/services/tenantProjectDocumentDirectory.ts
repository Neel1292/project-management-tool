import type { ProjectDocument } from "@frontend/lib/types";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { forbidden, notFound } from "../http/errors";
import type { ListOptions } from "../http/pagination";

/**
 * Only non-content metadata is returned. Do not include previewText, owner
 * identity, storage credentials, signed URLs or raw document internals.
 * Organization-wide documents have a distinct access policy and are not
 * exposed by this project-scoped read endpoint.
 */
export type TenantProjectDocumentSummary = Pick<
  ProjectDocument, "id" | "projectId" | "name" | "type" | "sizeLabel" | "updatedAt" | "version" | "folder" | "pinned"
>;

export async function listTenantProjectDocuments(
  scope: TenantScope, projectId: string, { limit, offset }: ListOptions,
): Promise<TenantProjectDocumentSummary[]> {
  const db = requireMongoDb();
  const active = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne({
    organizationId: scope.organizationId, userId: scope.actorId, status: "active",
  }, { projection: { _id: 1 } });
  if (!active) throw forbidden("An active organization membership is required.");

  const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(
    withTenantFilter(scope, { _id: projectId }), { projection: { _id: 1 } },
  );
  if (!project) throw notFound("Project not found.");

  const assignment = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
    withTenantFilter(scope, { projectId, userId: scope.actorId }),
    { projection: { overrides: 1 } },
  );
  if (!assignment || assignment.overrides?.["project.view"] !== "allow") throw forbidden();

  // Mixed legacy/tenant data is expected during T4. Missing ownership and
  // organization-wide access must not widen the project document directory.
  const documents = await db.collection<AnyDoc>(COLLECTIONS.documents)
    .find(withTenantFilter(scope, { projectId, access: "project" }), {
      projection: {
        id: 1, projectId: 1, name: 1, type: 1,
        sizeLabel: 1, updatedAt: 1, version: 1, folder: 1, pinned: 1,
      },
    })
    .sort({ updatedAt: -1, _id: -1 })
    .skip(offset).limit(limit).toArray();

  return documents.map(doc => ({
    id: doc.id,
    projectId: doc.projectId,
    name: doc.name,
    type: doc.type,
    sizeLabel: doc.sizeLabel,
    updatedAt: doc.updatedAt,
    version: doc.version,
    folder: doc.folder,
    pinned: doc.pinned,
  }));
}
