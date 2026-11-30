"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import type { User, VaultItemMeta } from "@/lib/types";
import { VAULT_ENV_LABELS, VAULT_TYPE_LABELS } from "@/lib/types";
import { formatRelative } from "@/lib/utils";
import {
  Copy,
  Eye,
  EyeOff,
  MoreVertical,
  RefreshCw,
} from "lucide-react";
import type { ReactNode } from "react";

const MASK = "••••••••••••••••";

const TYPE_SHORT: Record<VaultItemMeta["type"], string> = {
  api_key: "API Key",
  token: "Token",
  password: "Password",
  env_var: "Env Var",
  ssh_key: "SSH Key",
  certificate: "Certificate",
  credential: "Credential",
  other: "Other",
};

export function VaultSecretsTable({
  items,
  users,
  revealed,
  busy,
  canReveal,
  canEdit,
  onReveal,
  onHide,
  onCopy,
  onRotate,
  onEdit,
  emptyAction,
  emptyDescription,
}: {
  /** Shared between the project vault and the Common Vault. */
  items: VaultItemMeta[];
  users: Record<string, User>;
  revealed: Record<string, string>;
  busy: boolean;
  canReveal: boolean;
  canEdit: boolean;
  onReveal: (id: string) => void;
  onHide: (id: string) => void;
  onCopy: (id: string) => void;
  onRotate: (id: string) => void;
  onEdit: (item: VaultItemMeta) => void;
  emptyAction?: ReactNode;
  /** Defaults to project wording; the Common Vault passes its own. */
  emptyDescription?: string;
}) {
  if (items.length === 0) {
    return (
      <EmptyState
        title="No secrets yet"
        description={
          emptyDescription ?? "Add API keys, tokens, and credentials for this project."
        }
        action={emptyAction}
      />
    );
  }

  return (
    <Card padding={false} className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[960px] text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-surface-subtle/80 text-[11px] uppercase tracking-wide text-text-muted">
              <th className="px-3 py-2.5 font-medium">
                Secret Identifier & Metadata
              </th>
              <th className="px-3 py-2.5 font-medium">Category</th>
              <th className="px-3 py-2.5 font-medium">Environment</th>
              <th className="px-3 py-2.5 font-medium">
                Encrypted Secret Payload
              </th>
              <th className="px-3 py-2.5 font-medium">Owner & Updated</th>
              <th className="px-3 py-2.5 font-medium">Last Accessed</th>
              <th className="px-3 py-2.5 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map((item) => {
              const isOpen = Boolean(revealed[item.id]);
              const owner = users[item.ownerId];
              return (
                <tr key={item.id} className="hover:bg-canvas/60">
                  <td className="px-3 py-3 align-top">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-medium text-text">
                        {item.name}
                      </span>
                      {item.pinned ? <Badge tone="vault">Pinned</Badge> : null}
                    </div>
                    {item.description ? (
                      <p className="mt-1 max-w-xs text-xs text-text-muted">
                        {item.description}
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-text-muted">
                        {VAULT_TYPE_LABELS[item.type]}
                      </p>
                    )}
                  </td>
                  <td className="px-3 py-3 align-top">
                    <Badge tone="neutral">{TYPE_SHORT[item.type]}</Badge>
                  </td>
                  <td className="px-3 py-3 align-top">
                    <Badge
                      tone={
                        item.environment === "production"
                          ? "danger"
                          : item.environment === "staging"
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {VAULT_ENV_LABELS[item.environment]}
                    </Badge>
                  </td>
                  <td className="px-3 py-3 align-top">
                    <div className="flex items-center gap-1.5">
                      <span className="max-w-[180px] truncate font-mono text-xs tracking-wider text-text-secondary">
                        {isOpen ? revealed[item.id] : MASK}
                      </span>
                      <button
                        type="button"
                        className="inline-flex size-7 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle hover:text-text disabled:opacity-50"
                        disabled={!canReveal || busy}
                        aria-label={isOpen ? "Hide value" : "Reveal value"}
                        onClick={() =>
                          isOpen ? onHide(item.id) : onReveal(item.id)
                        }
                      >
                        {isOpen ? (
                          <EyeOff className="size-3.5" strokeWidth={1.75} />
                        ) : (
                          <Eye className="size-3.5" strokeWidth={1.75} />
                        )}
                      </button>
                      <button
                        type="button"
                        className="inline-flex size-7 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle hover:text-text disabled:opacity-50"
                        disabled={!canReveal || busy}
                        aria-label="Copy value"
                        onClick={() => onCopy(item.id)}
                      >
                        <Copy className="size-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </td>
                  <td className="px-3 py-3 align-top text-xs text-text-secondary">
                    <div className="font-medium text-text">
                      {owner?.name ?? "Unknown"}
                    </div>
                    <div className="mt-0.5 text-text-muted">
                      Updated {formatRelative(item.updatedAt)}
                    </div>
                  </td>
                  <td className="px-3 py-3 align-top text-xs text-text-muted">
                    {item.lastAccessedAt
                      ? formatRelative(item.lastAccessedAt)
                      : "Never"}
                  </td>
                  <td className="px-3 py-3 align-top">
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="secondary"
                        leftIcon={
                          <RefreshCw className="size-3.5" strokeWidth={1.75} />
                        }
                        disabled={!canEdit || busy}
                        onClick={() => onRotate(item.id)}
                      >
                        Rotate
                      </Button>
                      <button
                        type="button"
                        className="inline-flex size-8 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle"
                        aria-label="Edit secret"
                        disabled={!canEdit}
                        onClick={() => onEdit(item)}
                      >
                        <MoreVertical className="size-4" strokeWidth={1.75} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
