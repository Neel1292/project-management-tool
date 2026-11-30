import { Router } from "express";

import { VAULT_ENVIRONMENTS, VAULT_SECRET_TYPES } from "../domain/enums";
import { userOf } from "../http/context";
import { asyncHandler, requireAuth, requirePermission } from "../http/middleware";
import {
  body,
  LIMITS,
  optionalBoolean,
  optionalString,
  pathParam,
  requireEnum,
  requireString,
} from "../http/validate";
import * as commonVault from "../services/commonVault";

/**
 * Common Secret Vault — credentials shared by the whole workspace.
 *
 * Structured exactly like the project vault, with two deliberate differences:
 *
 * 1. **It is organization-scoped.** A plain router mounted at `/common-vault`,
 *    guarded by `requirePermission("vault.*")` rather than
 *    `requireProjectAccess`. The same five action names are reused, resolved
 *    against the caller's *organization* role, so the permission catalog and
 *    role templates needed no new entries and the rule stays simple: project
 *    vault = project role, common vault = org role.
 * 2. **No project appears anywhere** — not in the URL, not in the response,
 *    not in the audit entry.
 *
 * The rest is identical on purpose: metadata-only reads, plaintext on exactly
 * one route (`POST /reveal`) with `Cache-Control: no-store`, and `reveal` /
 * `rotate` taking the item id in the body so a secret's identifier does not
 * ride along in access logs or browser history.
 *
 * Handlers `await` the service because every service function is async since
 * Phase 6 (the datastore is MongoDB). They already run inside `asyncHandler`,
 * so a rejection still reaches the error pipeline.
 */

export const commonVaultRouter = Router();

commonVaultRouter.use(requireAuth);

commonVaultRouter.get(
  "/",
  requirePermission("vault.view"),
  asyncHandler(async (_req, res) => {
    res.json(await commonVault.list());
  }),
);

commonVaultRouter.post(
  "/",
  requirePermission("vault.create"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const item = await commonVault.create(userOf(req), {
      name: requireString(payload, "name", { max: LIMITS.short }),
      type: requireEnum(payload, "type", VAULT_SECRET_TYPES),
      environment: requireEnum(payload, "environment", VAULT_ENVIRONMENTS),
      value: requireString(payload, "value", { max: LIMITS.blob }),
      description: optionalString(payload, "description", { max: LIMITS.long }),
    });
    res.status(201).json(item);
  }),
);

commonVaultRouter.get(
  "/:vaultId",
  requirePermission("vault.view"),
  asyncHandler(async (req, res) => {
    res.json(await commonVault.getById(pathParam(req.params.vaultId, "vaultId")));
  }),
);

commonVaultRouter.patch(
  "/:vaultId",
  requirePermission("vault.edit"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.json(
      await commonVault.update(userOf(req), pathParam(req.params.vaultId, "vaultId"), {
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
        value: optionalString(payload, "value", { max: LIMITS.blob }),
      }),
    );
  }),
);

commonVaultRouter.delete(
  "/:vaultId",
  requirePermission("vault.delete"),
  asyncHandler(async (req, res) => {
    await commonVault.remove(userOf(req), pathParam(req.params.vaultId, "vaultId"));
    res.status(204).end();
  }),
);

/** Ephemeral plaintext for the reveal dialog. Never cache. */
commonVaultRouter.post(
  "/reveal",
  requirePermission("vault.reveal"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.setHeader("Cache-Control", "no-store");
    res.json(
      await commonVault.reveal(userOf(req), requireString(payload, "vaultId")),
    );
  }),
);

commonVaultRouter.post(
  "/rotate",
  requirePermission("vault.edit"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.json(
      await commonVault.rotate(userOf(req), requireString(payload, "vaultId")),
    );
  }),
);
