import { Router } from "express";

import { VAULT_ENVIRONMENTS, VAULT_SECRET_TYPES } from "../domain/enums";
import { projectOf, userOf } from "../http/context";
import {
  asyncHandler,
  requireAuth,
  requireProjectAccess,
} from "../http/middleware";
import {
  body,
  LIMITS,
  optionalBoolean,
  optionalString,
  pathParam,
  requireEnum,
  requireString,
} from "../http/validate";
import * as vault from "../services/vault";

/**
 * Project vault.
 *
 * Every read returns metadata only. Plaintext exists on exactly one route
 * (`POST /reveal`), it is never cached by the API, and it is never written to
 * the audit log — only the fact of the reveal is recorded.
 *
 * `reveal` and `rotate` deliberately take the vault item id in the request body
 * rather than in the URL. A secret's identifier should not ride along in access
 * logs or browser history, and keeping these two actions at a fixed path depth
 * avoids deeply nested dynamic segments on the most security-sensitive surface
 * in the product.
 */

export const vaultRouter = Router({ mergeParams: true });

vaultRouter.use(requireAuth);

vaultRouter.get(
  "/",
  requireProjectAccess("vault.view"),
  asyncHandler(async (req, res) => {
    res.json(await vault.listByProject(projectOf(req).project.id));
  }),
);

vaultRouter.post(
  "/",
  requireProjectAccess("vault.create"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const item = await vault.create(userOf(req), {
      projectId: projectOf(req).project.id,
      name: requireString(payload, "name", { max: LIMITS.short }),
      type: requireEnum(payload, "type", VAULT_SECRET_TYPES),
      environment: requireEnum(payload, "environment", VAULT_ENVIRONMENTS),
      value: requireString(payload, "value", { max: LIMITS.blob }),
      description: optionalString(payload, "description", { max: LIMITS.long }),
    });
    res.status(201).json(item);
  }),
);

vaultRouter.get(
  "/:vaultId",
  requireProjectAccess("vault.view"),
  asyncHandler(async (req, res) => {
    const projectId = projectOf(req).project.id;
    res.json(await vault.getById(projectId, pathParam(req.params.vaultId, "vaultId")));
  }),
);

vaultRouter.patch(
  "/:vaultId",
  requireProjectAccess("vault.edit"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const projectId = projectOf(req).project.id;
    res.json(
      await vault.update(userOf(req), projectId, pathParam(req.params.vaultId, "vaultId"), {
        name: optionalString(payload, "name", { max: LIMITS.short }),
        type:
          payload.type === undefined
            ? undefined
            : requireEnum(payload, "type", VAULT_SECRET_TYPES),
        environment:
          payload.environment === undefined
            ? undefined
            : requireEnum(payload, "environment", VAULT_ENVIRONMENTS),
        description: optionalString(payload, "description", { max: LIMITS.long }),
        pinned: optionalBoolean(payload, "pinned"),
        value: optionalString(payload, "value"),
      }),
    );
  }),
);

vaultRouter.delete(
  "/:vaultId",
  requireProjectAccess("vault.delete"),
  asyncHandler(async (req, res) => {
    const projectId = projectOf(req).project.id;
    await vault.remove(userOf(req), projectId, pathParam(req.params.vaultId, "vaultId"));
    res.status(204).end();
  }),
);

/** Ephemeral plaintext for the reveal dialog. Never cache. */
vaultRouter.post(
  "/reveal",
  requireProjectAccess("vault.reveal"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const projectId = projectOf(req).project.id;
    res.setHeader("Cache-Control", "no-store");
    res.json(
      await vault.reveal(
        userOf(req),
        projectId,
        requireString(payload, "vaultId"),
      ),
    );
  }),
);

vaultRouter.post(
  "/rotate",
  requireProjectAccess("vault.edit"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.json(
      await vault.rotate(
        userOf(req),
        projectOf(req).project.id,
        requireString(payload, "vaultId"),
      ),
    );
  }),
);