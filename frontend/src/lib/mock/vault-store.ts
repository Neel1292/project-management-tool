/**
 * In-memory vault payload store for UI development only.
 * Values are obviously fake demo placeholders — not real credentials.
 * Never import this module into React components; use vaultService only.
 * Never persist these values to localStorage.
 */
import type { VaultItem } from "@/lib/types";

/** Ephemeral plaintext map — server/mock layer only */
const payloads = new Map<string, string>();

export const vaultItems: VaultItem[] = [
  {
    id: "vault-1",
    projectId: "proj-1",
    name: "Production API Key",
    type: "api_key",
    environment: "production",
    ownerId: "user-5",
    updatedById: "user-5",
    updatedAt: new Date(Date.now() - 2 * 3600000).toISOString(),
    lastAccessedAt: new Date(Date.now() - 3600000).toISOString(),
    pinned: true,
    description: "Primary API key for production vault gateway",
  },
  {
    id: "vault-2",
    projectId: "proj-1",
    name: "GitHub Token",
    type: "token",
    environment: "development",
    ownerId: "user-1",
    updatedById: "user-1",
    updatedAt: new Date(Date.now() - 86400000).toISOString(),
    lastAccessedAt: new Date(Date.now() - 172800000).toISOString(),
    pinned: false,
  },
  {
    id: "vault-3",
    projectId: "proj-1",
    name: "Staging DB password",
    type: "password",
    environment: "staging",
    ownerId: "user-2",
    updatedById: "user-2",
    updatedAt: new Date(Date.now() - 3 * 86400000).toISOString(),
    pinned: false,
  },
  {
    id: "vault-4",
    projectId: "proj-1",
    name: "DATABASE_URL",
    type: "env_var",
    environment: "production",
    ownerId: "user-5",
    updatedById: "user-1",
    updatedAt: new Date(Date.now() - 5 * 86400000).toISOString(),
    pinned: true,
  },
  {
    id: "vault-5",
    projectId: "proj-1",
    name: "API_URL",
    type: "env_var",
    environment: "staging",
    ownerId: "user-1",
    updatedById: "user-1",
    updatedAt: new Date(Date.now() - 4 * 86400000).toISOString(),
    pinned: false,
  },
  {
    id: "vault-6",
    projectId: "proj-1",
    name: "JWT_SECRET",
    type: "env_var",
    environment: "development",
    ownerId: "user-2",
    updatedById: "user-2",
    updatedAt: new Date(Date.now() - 6 * 86400000).toISOString(),
    pinned: false,
  },
  {
    id: "vault-7",
    projectId: "proj-1",
    name: "REDIS_URL",
    type: "env_var",
    environment: "production",
    ownerId: "user-5",
    updatedById: "user-5",
    updatedAt: new Date(Date.now() - 7 * 86400000).toISOString(),
    pinned: false,
  },
  {
    id: "vault-8",
    projectId: "proj-1",
    name: "Deploy SSH Key",
    type: "ssh_key",
    environment: "production",
    ownerId: "user-5",
    updatedById: "user-5",
    updatedAt: new Date(Date.now() - 10 * 86400000).toISOString(),
    pinned: false,
  },
  {
    id: "vault-9",
    projectId: "proj-2",
    name: "Stripe webhook secret",
    type: "api_key",
    environment: "staging",
    ownerId: "user-2",
    updatedById: "user-2",
    updatedAt: new Date(Date.now() - 86400000).toISOString(),
    pinned: false,
  },
];

function seedDemoPayload(id: string, label: string) {
  // Clearly fake demo strings for UI reveal/copy only
  payloads.set(id, `DEMO_NOT_REAL_${label}_${id.replace("vault-", "")}`);
}

seedDemoPayload("vault-1", "API_KEY_PROD");
seedDemoPayload("vault-2", "GH_TOKEN_DEV");
seedDemoPayload("vault-3", "DB_PASSWORD_STAGING");
seedDemoPayload("vault-4", "postgres://demo:demo@db.internal:5432/worksphere");
seedDemoPayload("vault-5", "https://staging-api.worksphere.demo");
seedDemoPayload("vault-6", "jwt_demo_signing_material");
seedDemoPayload("vault-7", "redis://demo-cache:6379/0");
seedDemoPayload("vault-8", "ssh-ed25519 AAAAC3DEMO_NOT_A_REAL_KEY worksphere");
seedDemoPayload("vault-9", "whsec_demo_not_real");

export function getVaultPayload(id: string): string | undefined {
  return payloads.get(id);
}

/** Seed copy for the Phase 21 API, which owns its own encrypted-at-rest store. */
export function allVaultPayloads(): Record<string, string> {
  return Object.fromEntries(payloads);
}

export function setVaultPayload(id: string, value: string) {
  payloads.set(id, value);
}

export function deleteVaultPayload(id: string) {
  payloads.delete(id);
}

export function rotateVaultPayload(id: string, label: string) {
  const next = `DEMO_ROTATED_${label}_${Date.now().toString(36)}`;
  payloads.set(id, next);
  return next;
}
