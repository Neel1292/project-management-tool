import { Router } from "express";

import { DOCUMENT_ACCESS_VALUES } from "../domain/enums";
import { userOf } from "../http/context";
import {
  asyncHandler,
  requireAuth,
  requirePermission,
} from "../http/middleware";
import { listOptions } from "../http/pagination";
import {
  body,
  LIMITS,
  nullableString,
  optionalBoolean,
  optionalEnum,
  optionalNumber,
  optionalString,
  pathParam,
  queryString,
  requireString,
} from "../http/validate";
import * as documents from "../services/documents";

/**
 * Documents.
 *
 * One router serves both the global library (`/documents`) and the per-project
 * view, selected by `?projectId=` rather than by a second route tree. Documents
 * are guarded by organization-level permissions because the library spans
 * projects by design.
 */

export const documentsRouter = Router();

documentsRouter.use(requireAuth);

documentsRouter.get(
  "/",
  requirePermission("document.view"),
  asyncHandler(async (req, res) => {
    const { limit } = listOptions(req);
    const projectId = queryString(req.query.projectId);
    const scope = queryString(req.query.scope);

    if (projectId) {
      res.json(await documents.listByProject(projectId));
      return;
    }
    if (scope === "organization") {
      res.json(await documents.listOrganization());
      return;
    }
    res.json(await documents.listRecent(limit === 0 ? 8 : limit));
  }),
);

documentsRouter.get(
  "/:documentId",
  requirePermission("document.view"),
  asyncHandler(async (req, res) => {
    res.json(await documents.getById(pathParam(req.params.documentId, "documentId")));
  }),
);

documentsRouter.post(
  "/",
  requirePermission("document.upload"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const document = await documents.upload(userOf(req), {
      projectId: nullableString(payload, "projectId") ?? null,
      name: requireString(payload, "name", { max: LIMITS.short }),
      sizeBytes: optionalNumber(payload, "sizeBytes", { min: 0 }),
      folder: optionalString(payload, "folder"),
      access: optionalEnum(payload, "access", DOCUMENT_ACCESS_VALUES),
      previewText: optionalString(payload, "previewText", { max: LIMITS.long }),
    });
    res.status(201).json(document);
  }),
);

documentsRouter.patch(
  "/:documentId",
  requirePermission("document.edit"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.json(
      await documents.update(
        userOf(req),
        pathParam(req.params.documentId, "documentId"),
        {
          name: optionalString(payload, "name", { max: LIMITS.short }),
          folder: optionalString(payload, "folder"),
          access: optionalEnum(payload, "access", DOCUMENT_ACCESS_VALUES),
          pinned: optionalBoolean(payload, "pinned"),
          version: optionalString(payload, "version"),
        },
      ),
    );
  }),
);

documentsRouter.delete(
  "/:documentId",
  requirePermission("document.delete"),
  asyncHandler(async (req, res) => {
    await documents.remove(userOf(req), pathParam(req.params.documentId, "documentId"));
    res.status(204).end();
  }),
);