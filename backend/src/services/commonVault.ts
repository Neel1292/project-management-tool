import type {
  CommonVaultItem,
  User,
  VaultEnvironment,
  VaultSecretType,
} from "@frontend/lib/types";
import { newId, nowIso } from "../domain/ids";
import { badRequest, notFound } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import {
  deleteRecord,
  findAll,
  findOneWhere,
  insertRecord,
  updateWhere,
} from "../database/repositories/repo";
import {
  COMMON_VAULT_SCOPE,
  deleteVaultPayload,
  getVaultPayload,
  setVaultPayload,
} from "../database/payloads";
import * as audit from "./audit";

/**
 * Common Secret Vault — credentials shared by the whole workspace.
 *
 * ## Why this exists next to the project vault
 *
 * Some secrets belong to no single project: a cloud root account, the status
 * page admin login, a shared admin token. Forcing them into an arbitrary
 * project would either hide them from the members who need them or grant a
 * whole project access to something far broader than the project.
 *
 * ## The same two halves as the project vault
 *
 * `CommonVaultItem` is public metadata in the `common_vault_items` collection;
 * the secret itself lives only in `vault_payloads`, encrypted, reachable only
 * through `reveal`. That split — and therefore the reviewable surface — is
 * identical to `services/vault.ts`.
 *
 * ## The scope trick
 *
 * These items have no project, but the encrypted payload pipeline is keyed by
 * `(scope, id)` and bound to that pair as authenticated data. Passing the
 * constant `COMMON_VAULT_SCOPE` reuses the whole pipeline unchanged and gives
 * common secrets their own AAD namespace (`vault:common:<id>`), so a common
 * secret cannot be copied into a project vault and decrypted there.
 *
 * ## Why the guard lives in the route, not here
 *
 * The Common Vault is gated by the caller's **organization** role
 * (`requirePermission("vault.*")`), because access must not depend on
 * membership of any project. As in the project vault, this layer only proves
 * that an item exists and returns it; it never re-checks permissions.
 */

export interface CommonVaultCreateInput {
  name: string;
  type: VaultSecretType;
  environment: VaultEnvironment;
  value: string;
  description?: string;
}

export interface CommonVaultPatch {
  name?: string;
  type?: VaultSecretType;
  environment?: VaultEnvironment;
  description?: string;
  pinned?: boolean;
  value?: string;
}

/** Metadata only — never includes a secret value. */
export async function list(): Promise<CommonVaultItem[]> {
  const items = await findAll<CommonVaultItem>(COLLECTIONS.commonVaultItems);
  return items.map((item) => ({ ...item }));
}

export async function getById(vaultId: string): Promise<CommonVaultItem> {
  return find(vaultId);
}

/**
 * Resolves a common vault item.
 *
 * A missing item is a 404 — the same reasoning as the project vault: the
 * response must never confirm that an id exists somewhere the caller cannot
 * see.
 */
async function find(vaultId: string): Promise<CommonVaultItem> {
  const item = await findOneWhere<CommonVaultItem>(
    COLLECTIONS.commonVaultItems,
    { _id: vaultId },
  );
  if (!item) throw notFound("Common vault item not found.");
  return item;
}

/**
 * The only path that returns plaintext.
 *
 * Records an audit entry noting *that* a reveal happened — never the value —
 * and stamps `lastAccessedAt` so stale secrets stand out in the table. The
 * entry carries no `projectId`: these items belong to the workspace, not to a
 * project, so they correctly appear only in the unfiltered audit view.
 */
export async function reveal(
  actor: User,
  vaultId: string,
): Promise<{ value: string }> {
  const item = await find(vaultId);
  const value = await getVaultPayload(COMMON_VAULT_SCOPE, vaultId);
  if (value === undefined) {
    throw notFound("Secret payload unavailable.");
  }

  await updateWhere(
    COLLECTIONS.commonVaultItems,
    { _id: vaultId },
    { lastAccessedAt: nowIso() },
  );

  await audit.record({
    userId: actor.id,
    action: "vault.revealed",
    summary: `${actor.name} revealed common secret ${item.name}`,
    resourceType: "vault",
    resourceId: item.id,
    resourceLabel: item.name,
  });

  return { value };
}

export async function create(
  actor: User,
  input: CommonVaultCreateInput,
): Promise<CommonVaultItem> {
  const value = input.value.trim();
  if (!value) throw badRequest("Secret value is required.");

  const item: CommonVaultItem = {
    id: newId("cvault"),
    name: input.name.trim(),
    type: input.type,
    environment: input.environment,
    ownerId: actor.id,
    updatedById: actor.id,
    updatedAt: nowIso(),
    pinned: false,
    description: input.description,
  };

  await insertRecord(
    COLLECTIONS.commonVaultItems,
    item as unknown as Record<string, unknown>,
  );
  await setVaultPayload(COMMON_VAULT_SCOPE, item.id, value);

  await audit.record({
    userId: actor.id,
    action: "vault.updated",
    summary: `${actor.name} created common secret ${item.name}`,
    resourceType: "vault",
    resourceId: item.id,
    resourceLabel: item.name,
    metadata: { environment: item.environment },
  });

  return item;
}

export async function update(
  actor: User,
  vaultId: string,
  patch: CommonVaultPatch,
): Promise<CommonVaultItem> {
  const item = await find(vaultId);
  const { value, ...meta } = patch;

  const changes: Record<string, unknown> = {};
  if (meta.name !== undefined) changes.name = meta.name;
  if (meta.type !== undefined) changes.type = meta.type;
  if (meta.environment !== undefined) changes.environment = meta.environment;
  if (meta.description !== undefined) changes.description = meta.description;
  if (meta.pinned !== undefined) changes.pinned = meta.pinned;
  changes.updatedAt = nowIso();
  changes.updatedById = actor.id;

  await updateWhere(COLLECTIONS.commonVaultItems, { _id: vaultId }, changes);

  if (typeof value === "string" && value.trim() !== "") {
    await setVaultPayload(COMMON_VAULT_SCOPE, vaultId, value.trim());
  }

  await audit.record({
    userId: actor.id,
    action: "vault.updated",
    summary: `${actor.name} updated common secret ${item.name}`,
    resourceType: "vault",
    resourceId: item.id,
    resourceLabel: item.name,
    metadata: { fields: Object.keys(patch).join(", ") },
  });

  return { ...item, ...changes } as CommonVaultItem;
}

/**
 * Issues a fresh value for an existing item.
 *
 * Same placeholder-generator caveat as the project vault: what matters is that
 * rotation replaces the stored payload, invalidates the old value, and stamps
 * the audit trail.
 */
export async function rotate(
  actor: User,
  vaultId: string,
): Promise<CommonVaultItem> {
  const item = await find(vaultId);

  await setVaultPayload(COMMON_VAULT_SCOPE, vaultId, generateRotatedValue(item));

  const changes = {
    updatedAt: nowIso(),
    updatedById: actor.id,
    lastAccessedAt: nowIso(),
  };
  await updateWhere(COLLECTIONS.commonVaultItems, { _id: vaultId }, changes);

  await audit.record({
    userId: actor.id,
    action: "vault.updated",
    summary: `${actor.name} rotated common secret ${item.name}`,
    resourceType: "vault",
    resourceId: item.id,
    resourceLabel: item.name,
    metadata: { rotated: "true" },
  });

  return { ...item, ...changes } as CommonVaultItem;
}

function generateRotatedValue(item: CommonVaultItem): string {
  const label = item.name.replace(/\s+/g, "_").toUpperCase();
  const stamp = newId("rot").replace(/-/g, "").slice(0, 12);
  switch (item.type) {
    case "password":
      return `ws_${label}_${stamp}!A9`;
    case "env_var":
      return `https://demo-${label.toLowerCase()}-${stamp}.worksphere.invalid`;
    case "token":
    case "api_key":
    case "credential":
    default:
      return `ws_demo_${label}_${stamp}`;
  }
}

export async function remove(actor: User, vaultId: string): Promise<void> {
  const item = await find(vaultId);

  await deleteRecord(COLLECTIONS.commonVaultItems, vaultId);
  await deleteVaultPayload(COMMON_VAULT_SCOPE, vaultId);

  await audit.record({
    userId: actor.id,
    action: "vault.updated",
    summary: `${actor.name} deleted common secret ${item.name}`,
    resourceType: "vault",
    resourceId: item.id,
    resourceLabel: item.name,
  });
}
