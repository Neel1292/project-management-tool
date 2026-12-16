import type { ProjectDocument } from "@frontend/lib/types";
import { requireMongoDb } from "../config/mongo";
import { COLLECTIONS } from "../database/collections";
import type { AnyDoc } from "../database/repositories/repo";
import { withTransaction } from "../database/repositories/repo";
import { newId, nowIso } from "../domain/ids";
import { withTenantFilter, type TenantScope } from "../domain/tenantScope";
import { conflict, forbidden, notFound } from "../http/errors";
import { inferType, formatBytes } from "./documents";
import type { TenantProjectDocumentSummary } from "./tenantProjectDocumentDirectory";

/**
 * Registers document METADATA only: file binaries, uploads, storage URLs,
 * sharing controls, preview content, and legacy notifications are not used.
 * Until a tenant-specific document.upload permission is fully provisioned,
 * only the current project manager with explicit project.edit may register.
 */
export interface TenantDocumentRegistration {
  name: string;
  folder?: string;
  sizeBytes?: number;
}

export async function registerTenantProjectDocument(
  scope: TenantScope, projectId: string, input: TenantDocumentRegistration,
): Promise<TenantProjectDocumentSummary> {
  const db = requireMongoDb();
  return withTransaction(async session => {
    const active = await db.collection<AnyDoc>(COLLECTIONS.organizationMemberships).findOne(
      { organizationId: scope.organizationId, userId: scope.actorId, status: "active" }, { session },
    );
    if (!active) throw forbidden("An active organization membership is required.");

    const parentFilter = withTenantFilter(scope, { _id: projectId });
    const project = await db.collection<AnyDoc>(COLLECTIONS.projects).findOne(parentFilter, { session });
    if (!project) throw notFound("Project not found.");
    if (project.status === "archived") throw conflict("Archived projects are read-only.");
    if (project.managerId !== scope.actorId) throw forbidden("Only the current project manager may register document metadata.");

    const manager = await db.collection<AnyDoc>(COLLECTIONS.projectRoleAssignments).findOne(
      withTenantFilter(scope, { projectId, userId: scope.actorId }), { session },
    );
    if (!manager || manager.roleId !== "project_manager" ||
        manager.overrides?.["project.edit"] !== "allow") throw forbidden();

    const id = newId("doc");
    const now = nowIso();
    const sizeBytes = input.sizeBytes ?? 0;
    const document: ProjectDocument = {
      id, projectId, name: input.name, type: inferType(input.name),
      sizeBytes, sizeLabel: formatBytes(sizeBytes), ownerId: scope.actorId,
      updatedAt: now, version: "v1.0", access: "project",
      folder: input.folder ?? "Uploads", pinned: false,
    };
    await db.collection<AnyDoc>(COLLECTIONS.documents).insertOne({
      _id: id, ...document, organizationId: scope.organizationId,
    }, { session });
    const touched = await db.collection<AnyDoc>(COLLECTIONS.projects).updateOne(
      parentFilter, { $set: { lastActivity: now } }, { session },
    );
    if (touched.matchedCount !== 1) throw notFound("Project not found.");
    return {
      id, projectId, name: document.name, type: document.type,
      sizeLabel: document.sizeLabel, updatedAt: now,
      version: document.version, folder: document.folder, pinned: false,
    };
  });
}
