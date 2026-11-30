/**
 * Fixtures for the Common Secret Vault — organization-wide credentials that are
 * not owned by any single project (cloud root accounts, status-page logins,
 * shared admin tokens).
 *
 * Same rules as `vault-store.ts`: values are obviously fake demo placeholders,
 * never import this module into React components, and never persist the
 * plaintext anywhere the browser can read it.
 */
import type { CommonVaultItem } from "@/lib/types";

/** Ephemeral plaintext map — server/mock layer only. */
const payloads = new Map<string, string>();

export const commonVaultItems: CommonVaultItem[] = [
  {
    id: "cvault-1",
    name: "AWS Root Account",
    type: "credential",
    environment: "production",
    ownerId: "user-5",
    updatedById: "user-5",
    updatedAt: new Date(Date.now() - 2 * 3600000).toISOString(),
    lastAccessedAt: new Date(Date.now() - 3600000).toISOString(),
    pinned: true,
    description: "Organization-wide cloud root, shared across every project",
  },
  {
    id: "cvault-2",
    name: "StatusPage Admin",
    type: "password",
    environment: "production",
    ownerId: "user-5",
    updatedById: "user-1",
    updatedAt: new Date(Date.now() - 86400000).toISOString(),
    pinned: false,
    description: "Public status page administration login",
  },
  {
    id: "cvault-3",
    name: "Slack Admin Token",
    type: "token",
    environment: "staging",
    ownerId: "user-1",
    updatedById: "user-1",
    updatedAt: new Date(Date.now() - 3 * 86400000).toISOString(),
    pinned: false,
  },
];

function seedDemoPayload(id: string, label: string) {
  // Clearly fake demo strings for UI reveal/copy only.
  payloads.set(id, `DEMO_NOT_REAL_${label}_${id.replace("cvault-", "")}`);
}

seedDemoPayload("cvault-1", "AWS_ROOT");
seedDemoPayload("cvault-2", "STATUSPAGE_ADMIN");
seedDemoPayload("cvault-3", "SLACK_ADMIN_TOKEN");

/** Seed copy for the API, which owns its own encrypted-at-rest store. */
export function allCommonVaultPayloads(): Record<string, string> {
  return Object.fromEntries(payloads);
}
