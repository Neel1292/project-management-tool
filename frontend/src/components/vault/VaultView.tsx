"use client";

import { VaultEditorDialog } from "@/components/vault/VaultEditorDialog";
import type {
  VaultEditorResult,
  VaultEditorSubmit,
} from "@/components/vault/VaultEditorDialog";
import { VaultEnvBundles } from "@/components/vault/VaultEnvBundles";
import { VaultSecretsTable } from "@/components/vault/VaultSecretsTable";
import { VaultSecurityBanner } from "@/components/vault/VaultSecurityBanner";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { vaultService } from "@/lib/services";
import type {
  User,
  VaultEnvironment,
  VaultItemMeta,
} from "@/lib/types";
import { VAULT_ENV_LABELS } from "@/lib/types";
import { KeyRound, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

const REVEAL_MS = 10000;

const ENV_OPTIONS: VaultEnvironment[] = [
  "development",
  "staging",
  "production",
];

type Permissions = {
  canView: boolean;
  canReveal: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

export function VaultView({
  projectId,
  initialItems,
  users,
  permissions,
}: {
  projectId: string;
  initialItems: VaultItemMeta[];
  users: User[];
  permissions: Permissions;
}) {
  const [items, setItems] = useState(initialItems);
  const [query, setQuery] = useState("");
  const [envFilter, setEnvFilter] = useState<VaultEnvironment | "all">("all");
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [revealTimers, setRevealTimers] = useState<Record<string, number>>({});
  const [confirmRevealId, setConfirmRevealId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editor, setEditor] = useState<"create" | VaultItemMeta | null>(null);
  const { flash, toast } = useToast();
  const [busy, setBusy] = useState(false);

  const userMap = useMemo(
    () => Object.fromEntries(users.map((u) => [u.id, u])),
    [users],
  );

  useEffect(() => {
    return () => {
      Object.values(revealTimers).forEach((id) => window.clearTimeout(id));
    };
  }, [revealTimers]);

  const filtered = items.filter((item) => {
    const q = query.trim().toLowerCase();
    const matchesQuery =
      !q ||
      item.name.toLowerCase().includes(q) ||
      item.type.includes(q) ||
      item.environment.includes(q) ||
      (item.description?.toLowerCase().includes(q) ?? false);
    const matchesEnv = envFilter === "all" || item.environment === envFilter;
    return matchesQuery && matchesEnv;
  });

  const envVars = filtered.filter((i) => i.type === "env_var");
  const secrets = filtered
    .filter((i) => i.type !== "env_var")
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name),
    );

  function clearReveal(id: string) {
    setRevealed((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setRevealTimers((prev) => {
      if (prev[id]) window.clearTimeout(prev[id]);
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  async function doReveal(id: string) {
    if (!permissions.canReveal) {
      flash("Vault reveal denied for your role.", "error");
      return;
    }
    setBusy(true);
    const result = await vaultService.reveal(projectId, id);
    setBusy(false);
    setConfirmRevealId(null);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setRevealed((prev) => ({ ...prev, [id]: result.value }));
    const timer = window.setTimeout(() => clearReveal(id), REVEAL_MS);
    setRevealTimers((prev) => {
      if (prev[id]) window.clearTimeout(prev[id]);
      return { ...prev, [id]: timer };
    });
    setItems((list) =>
      list.map((item) =>
        item.id === id
          ? { ...item, lastAccessedAt: new Date().toISOString() }
          : item,
      ),
    );
    flash("Value revealed. It will auto-hide shortly.", "info");
  }

  async function copyValue(id: string) {
    if (!permissions.canReveal) {
      flash("You cannot copy vault values without reveal permission.", "error");
      return;
    }
    let value = revealed[id];
    if (!value) {
      setBusy(true);
      const result = await vaultService.reveal(projectId, id);
      setBusy(false);
      if ("error" in result) {
        flash(result.error, "error");
        return;
      }
      value = result.value;
      setItems((list) =>
        list.map((item) =>
          item.id === id
            ? { ...item, lastAccessedAt: new Date().toISOString() }
            : item,
        ),
      );
    }
    try {
      await navigator.clipboard.writeText(value);
      flash("Copied to clipboard.", "success");
    } catch {
      flash("Unable to copy. Reveal the value and copy manually.", "error");
    }
  }

  async function rotateItem(id: string) {
    if (!permissions.canEdit) return;
    setBusy(true);
    const result = await vaultService.rotate(projectId, id);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    clearReveal(id);
    setItems((list) => list.map((item) => (item.id === id ? result : item)));
    flash("Secret rotated (demo). New value is masked.", "success");
  }

  async function deleteItem(id: string) {
    if (!permissions.canDelete) return;
    setBusy(true);
    const result = await vaultService.remove(projectId, id);
    setBusy(false);
    setConfirmDeleteId(null);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    clearReveal(id);
    setItems((list) => list.filter((item) => item.id !== id));
    flash("Vault item deleted.", "success");
  }

  /**
   * The transport half of the editor dialog: the dialog collects the fields,
   * this decides where they go.
   *
   * A blank value in edit mode means "keep the existing payload", so it is
   * dropped from the patch rather than sent as an empty string.
   */
  async function saveSecret(input: VaultEditorSubmit): Promise<VaultEditorResult> {
    if (input.mode === "edit" && input.itemId) {
      return vaultService.update(projectId, input.itemId, {
        name: input.name,
        type: input.type,
        environment: input.environment,
        description: input.description,
        value: input.value || undefined,
      });
    }
    return vaultService.create({
      projectId,
      name: input.name,
      type: input.type,
      environment: input.environment,
      value: input.value,
      description: input.description,
    });
  }

  if (!permissions.canView) {
    return (
      <EmptyState
        title="Vault access denied"
        description="You do not have permission to view this project vault. Contact your Project Manager."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <KeyRound className="size-5 text-vault" strokeWidth={1.75} />
            <h2 className="text-lg font-semibold text-text">Project Vault</h2>
          </div>
          <p className="mt-1 text-sm text-text-muted">
            Secrets stay masked by default. Reveal is temporary and never stored
            in the browser.
          </p>
        </div>
        <Button
          leftIcon={<Plus className="size-3.5" />}
          disabled={!permissions.canCreate}
          onClick={() => setEditor("create")}
        >
          Add Secret
        </Button>
      </div>

      <VaultSecurityBanner />

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          className="sm:max-w-sm"
          placeholder="Search vault"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
          value={envFilter}
          onChange={(e) =>
            setEnvFilter(e.target.value as VaultEnvironment | "all")
          }
        >
          <option value="all">All environments</option>
          {ENV_OPTIONS.map((env) => (
            <option key={env} value={env}>
              {VAULT_ENV_LABELS[env]}
            </option>
          ))}
        </select>
      </div>

      {toast}

      <section className="space-y-3">
        <h3 className="text-base font-semibold text-text">Secrets</h3>
        <VaultSecretsTable
          items={secrets}
          users={userMap}
          revealed={revealed}
          busy={busy}
          canReveal={permissions.canReveal}
          canEdit={permissions.canEdit}
          onReveal={(id) => setConfirmRevealId(id)}
          onHide={clearReveal}
          onCopy={(id) => void copyValue(id)}
          onRotate={(id) => void rotateItem(id)}
          onEdit={setEditor}
          emptyAction={
            permissions.canCreate ? (
              <Button onClick={() => setEditor("create")}>Add Secret</Button>
            ) : undefined
          }
        />
      </section>

      <VaultEnvBundles
        items={envVars}
        users={userMap}
        canCreate={permissions.canCreate}
        onAdd={() => setEditor("create")}
      />

      <Dialog
        open={Boolean(confirmRevealId)}
        onClose={() => setConfirmRevealId(null)}
        title="Reveal sensitive value?"
        description="This action is audited in a real deployment. The value will auto-hide after 10 seconds and must not be stored in localStorage."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmRevealId(null)}>
              Cancel
            </Button>
            <Button
              disabled={busy || !confirmRevealId}
              onClick={() => confirmRevealId && doReveal(confirmRevealId)}
            >
              Reveal
            </Button>
          </>
        }
      />

      <Dialog
        open={Boolean(confirmDeleteId)}
        onClose={() => setConfirmDeleteId(null)}
        title="Delete vault item?"
        description="This cannot be undone. The secret is permanently deleted from the vault."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDeleteId(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={busy || !confirmDeleteId}
              onClick={() => confirmDeleteId && deleteItem(confirmDeleteId)}
            >
              Delete
            </Button>
          </>
        }
      />

      <VaultEditorDialog
        open={Boolean(editor)}
        mode={editor === "create" ? "create" : "edit"}
        item={editor && editor !== "create" ? editor : null}
        onClose={() => setEditor(null)}
        onSubmit={saveSecret}
        onSaved={(item) => {
          setItems((list) => {
            const exists = list.some((row) => row.id === item.id);
            return exists
              ? list.map((row) => (row.id === item.id ? item : row))
              : [item, ...list];
          });
          clearReveal(item.id);
          setEditor(null);
          flash(editor === "create" ? "Secret added." : "Secret updated.", "success");
        }}
        onError={(message) => flash(message, "error")}
        onRequestDelete={
          permissions.canDelete
            ? (id) => {
                setEditor(null);
                setConfirmDeleteId(id);
              }
            : undefined
        }
      />
    </div>
  );
}
