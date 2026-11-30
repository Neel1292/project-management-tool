import type {
  DocumentAccess,
  DocumentFileType,
  ProjectDocument,
  User,
} from "@frontend/lib/types";
import { newId, nowIso } from "../domain/ids";
import { findDocument, findProject } from "../domain/scope";
import { badRequest } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import {
  deleteRecord,
  findAll,
  insertRecord,
  updateRecord,
} from "../database/repositories/repo";
import * as audit from "./audit";
import { notifyMany } from "./notifications";

/**
 * Documents.
 *
 * Phase 21 registers document *metadata*; binary storage lands with the Phase
 * 24 deployment work (object storage plus signed URLs). `upload` therefore
 * records a real, persisted document row rather than pretending to have stored
 * bytes — the `previewText` field is a stand-in for an extracted first page.
 *
 * Every function is `async` since Phase 6: documents live in MongoDB.
 */

export interface DocumentUploadInput {
  projectId: string | null;
  name: string;
  sizeBytes?: number;
  folder?: string;
  access?: DocumentAccess;
  previewText?: string;
}

export interface DocumentPatch {
  name?: string;
  folder?: string;
  access?: DocumentAccess;
  pinned?: boolean;
  version?: string;
}

const EXTENSION_TYPES: Array<[RegExp, DocumentFileType]> = [
  [/\.pdf$/, "pdf"],
  [/\.(docx?|odt)$/, "docx"],
  [/\.(xlsx?|csv)$/, "xlsx"],
  [/\.(png|jpe?g|gif|webp|svg)$/, "image"],
  [/\.(ya?ml|json|env|toml|ini|conf)$/, "config"],
  [/\.(md|txt|log)$/, "text"],
];

export function inferType(name: string): DocumentFileType {
  const lower = name.toLowerCase();
  for (const [pattern, type] of EXTENSION_TYPES) {
    if (pattern.test(lower)) return type;
  }
  return "other";
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function listByProject(
  projectId: string,
): Promise<ProjectDocument[]> {
  return findAll<ProjectDocument>(COLLECTIONS.documents, { projectId });
}

/**
 * Organization-level documents.
 *
 * Includes documents that belong to no project plus those explicitly shared
 * with the whole organization.
 */
export async function listOrganization(): Promise<ProjectDocument[]> {
  return findAll<ProjectDocument>(COLLECTIONS.documents, {
    $or: [{ projectId: null }, { access: "organization" }],
  });
}

export async function listRecent(limit: number): Promise<ProjectDocument[]> {
  const docs = await findAll<ProjectDocument>(COLLECTIONS.documents);
  return docs
    .sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    )
    .slice(0, limit);
}

export async function getById(documentId: string): Promise<ProjectDocument> {
  return findDocument(documentId);
}

export async function upload(
  actor: User,
  input: DocumentUploadInput,
): Promise<ProjectDocument> {
  if (input.projectId) await findProject(input.projectId);

  const name = input.name.trim();
  if (!name) throw badRequest("Document name is required.");

  const sizeBytes = input.sizeBytes ?? 12_000;
  const doc: ProjectDocument = {
    id: newId("doc"),
    projectId: input.projectId,
    name,
    type: inferType(name),
    sizeBytes,
    sizeLabel: formatBytes(sizeBytes),
    ownerId: actor.id,
    updatedAt: nowIso(),
    version: "v1.0",
    access: input.access ?? "project",
    folder: input.folder ?? "Uploads",
    pinned: false,
    previewText:
      input.previewText ?? `Registered "${name}". Binary storage is not enabled yet.`,
  };

  await insertRecord(
    COLLECTIONS.documents,
    doc as unknown as Record<string, unknown>,
  );

  await audit.record({
    userId: actor.id,
    action: "document.uploaded",
    summary: `${actor.name} uploaded ${name}`,
    resourceType: "document",
    resourceId: doc.id,
    resourceLabel: name,
    projectId: doc.projectId ?? undefined,
    metadata: { type: doc.type, size: doc.sizeLabel },
  });

  // Everyone on the project should learn a new reference document landed.
  if (doc.projectId) {
    const project = await findProject(doc.projectId);
    await notifyMany(
      project.memberIds.filter((memberId) => memberId !== actor.id),
      {
        title: `New document in ${project.name}`,
        description: name,
        type: "document_uploaded",
        href: `/projects/${project.id}/documents`,
        projectId: project.id,
      },
    );
  }

  return doc;
}

export async function update(
  actor: User,
  documentId: string,
  patch: DocumentPatch,
): Promise<ProjectDocument> {
  const doc = await findDocument(documentId);

  const changes: Record<string, unknown> = {};
  if (patch.name !== undefined) changes.name = patch.name;
  if (patch.folder !== undefined) changes.folder = patch.folder;
  if (patch.access !== undefined) changes.access = patch.access;
  if (patch.pinned !== undefined) changes.pinned = patch.pinned;
  if (patch.version !== undefined) changes.version = patch.version;
  changes.updatedAt = nowIso();

  await updateRecord(COLLECTIONS.documents, documentId, changes);

  await audit.record({
    userId: actor.id,
    action: "document.uploaded",
    summary: `${actor.name} updated ${doc.name}`,
    resourceType: "document",
    resourceId: doc.id,
    resourceLabel: doc.name,
    projectId: doc.projectId ?? undefined,
    metadata: { fields: Object.keys(patch).join(", ") },
  });

  return { ...doc, ...changes } as ProjectDocument;
}

export async function remove(
  actor: User,
  documentId: string,
): Promise<void> {
  const doc = await findDocument(documentId);

  await deleteRecord(COLLECTIONS.documents, documentId);

  await audit.record({
    userId: actor.id,
    action: "document.deleted",
    summary: `${actor.name} deleted ${doc.name}`,
    resourceType: "document",
    resourceId: doc.id,
    resourceLabel: doc.name,
    projectId: doc.projectId ?? undefined,
  });
}
