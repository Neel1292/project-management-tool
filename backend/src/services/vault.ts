import type {
  User,
  VaultEnvironment,
  VaultItem,
  VaultSecretType,
} from "@frontend/lib/types";
import { newId, nowIso } from "../domain/ids";
import { findProject } from "../domain/scope";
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
  deleteVaultPayload,
  getVaultPayload,
  setVaultPayload,
} from "../database/payloads";
import * as audit from "./audit";

/**
 * Project vault.
 *
 * ## The two halves
 *
 * `VaultItem` is public metadata — name, type, environment, dates. It lives in
 * the `vault_items` collection and is what every list and get returns.
 *
 * The secret itself lives only in `vault_payloads`, encrypted, and is
 * reachable through exactly one function: `reveal`. That split is what makes the
 * sensitive surface reviewable by reading this file.
 *
 * Phase 22 also moved the ciphertext behind AES-256-GCM envelope encryption —
 * see `domain/crypto.ts` for how the key hierarchy works. Nothing in this module
 * needed to change for that; only the payload accessors did (they moved to
 * `database/payloads.ts` and became `async`, because they now read and write
 * documents rather than an in-memory map).
 *
 * ## Every function takes a projectId
 *
 * Not ceremony: the route guard proves the caller may act on the project in the
 * URL, and this layer proves the item actually belongs to it. Dropping the
 * project argument would let a member with reveal rights on one project read
 * another project's secrets by passing the id here.
 */

export interface VaultCreateInput {
  projectId: string;
  name: string;
  type: VaultSecretType;
  environment: VaultEnvironment;
  value: string;
  description?: string;
}

export interface VaultPatch {
  name?: string;
  type?: VaultSecretType;
  environment?: VaultEnvironment;
  description?: string;
  pinned?: boolean;
  value?: string;
}

/** Metadata only — never includes a secret value. */
export async function listByProject(projectId: string): Promise<VaultItem[]> {
  const items = await findAll<VaultItem>(COLLECTIONS.vaultItems, { projectId });
  return items.map((item) => ({ ...item }));
}

export async function getById(
  projectId: string,
  vaultId: string,
): Promise<VaultItem> {
  return find(projectId, vaultId);
}

/**
 * Resolves a vault item within a project.
 *
 * A mismatch is a 404 rather than a 403, so the response never confirms that the
 * id exists somewhere else.
 */
async function find(projectId: string, vaultId: string): Promise<VaultItem> {
  const item = await findOneWhere<VaultItem>(COLLECTIONS.vaultItems, {
    _id: vaultId,
    projectId,
  });
  if (!item) throw notFound("Vault item not found.");
  return item;
}

/**
 * The only path that returns plaintext.
 *
 * Records an audit entry noting *that* a reveal happened — never the value — and
 * stamps `lastAccessedAt` so stale secrets stand out in the table.
 */
export async function reveal(
  actor: User,
  projectId: string,
  vaultId: string,
): Promise<{ value: string }> {
  const item = await find(projectId, vaultId);
  const value = await getVaultPayload(projectId, vaultId);
  if (value === undefined) {
    throw notFound("Secret payload unavailable.");
  }

  const lastAccessedAt = nowIso();
  await updateWhere(
    COLLECTIONS.vaultItems,
    { _id: vaultId, projectId },
    { lastAccessedAt },
  );

  await audit.record({
    userId: actor.id,
    action: "vault.revealed",
    summary: `${actor.name} revealed ${item.name}`,
    resourceType: "vault",
    resourceId: item.id,
    resourceLabel: item.name,
    projectId,
  });

  return { value };
}

export async function create(
  actor: User,
  input: VaultCreateInput,
): Promise<VaultItem> {
  await findProject(input.projectId);

  const value = input.value.trim();
  if (!value) throw badRequest("Secret value is required.");

  const item: VaultItem = {
    id: newId("vault"),
    projectId: input.projectId,
    name: input.name.trim(),
    type: input.type,
    environment: input.environment,
    ownerId: actor.id,
    updatedById: actor.id,
    updatedAt: nowIso(),
    pinned: false,
    description: input.description,
  };

  await insertRecord(COLLECTIONS.vaultItems, item as unknown as Record<string, unknown>);
  await setVaultPayload(input.projectId, item.id, value);

  await audit.record({
    userId: actor.id,
    action: "vault.updated",
    summary: `${actor.name} created vault item ${item.name}`,
    resourceType: "vault",
    resourceId: item.id,
    resourceLabel: item.name,
    projectId: item.projectId,
    metadata: { environment: item.environment },
  });

  return item;
}

export async function update(
  actor: User,
  projectId: string,
  vaultId: string,
  patch: VaultPatch,
): Promise<VaultItem> {
  const item = await find(projectId, vaultId);
  const { value, ...meta } = patch;

  const changes: Record<string, unknown> = {};
  if (meta.name !== undefined) changes.name = meta.name;
  if (meta.type !== undefined) changes.type = meta.type;
  if (meta.environment !== undefined) changes.environment = meta.environment;
  if (meta.description !== undefined) changes.description = meta.description;
  if (meta.pinned !== undefined) changes.pinned = meta.pinned;
  changes.updatedAt = nowIso();
  changes.updatedById = actor.id;

  await updateWhere(
    COLLECTIONS.vaultItems,
    { _id: vaultId, projectId },
    changes,
  );

  if (typeof value === "string" && value.trim() !== "") {
    await setVaultPayload(projectId, vaultId, value.trim());
  }

  await audit.record({
    userId: actor.id,
    action: "vault.updated",
    summary: `${actor.name} updated vault item ${item.name}`,
    resourceType: "vault",
    resourceId: item.id,
    resourceLabel: item.name,
    projectId,
    metadata: { fields: Object.keys(patch).join(", ") },
  });

  // The stored object is gone (reads are queries now), so hand back the same
  // shape the old in-place mutation produced.
  return { ...item, ...changes } as VaultItem;
}

/**
 * Issues a fresh value for an existing item.
 *
 * The generated value is a placeholder until a real provider or generation
 * policy is wired in; what matters now is that rotation replaces the stored
 * payload, stamps the audit trail, and invalidates the old value.
 */
export async function rotate(
  actor: User,
  projectId: string,
  vaultId: string,
): Promise<VaultItem> {
  const item = await find(projectId, vaultId);

  await setVaultPayload(projectId, vaultId, generateRotatedValue(item));

  const changes = {
    updatedAt: nowIso(),
    updatedById: actor.id,
    lastAccessedAt: nowIso(),
  };
  await updateWhere(
    COLLECTIONS.vaultItems,
    { _id: vaultId, projectId },
    changes,
  );

  await audit.record({
    userId: actor.id,
    action: "vault.updated",
    summary: `${actor.name} rotated vault item ${item.name}`,
    resourceType: "vault",
    resourceId: item.id,
    resourceLabel: item.name,
    projectId,
    metadata: { rotated: "true" },
  });

  return { ...item, ...changes } as VaultItem;
}

function generateRotatedValue(item: VaultItem): string {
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

export async function remove(
  actor: User,
  projectId: string,
  vaultId: string,
): Promise<void> {
  const item = await find(projectId, vaultId);

  await deleteRecord(COLLECTIONS.vaultItems, vaultId);
  await deleteVaultPayload(projectId, vaultId);

  await audit.record({
    userId: actor.id,
    action: "vault.updated",
    summary: `${actor.name} deleted vault item ${item.name}`,
    resourceType: "vault",
    resourceId: item.id,
    resourceLabel: item.name,
    projectId,
  });
}
