"use client";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import type {
  VaultEnvironment,
  VaultItemMeta,
  VaultSecretType,
} from "@/lib/types";
import { VAULT_ENV_LABELS, VAULT_TYPE_LABELS } from "@/lib/types";
import { useState } from "react";

/**
 * Create/edit form for a vault secret.
 *
 * Shared by the project vault and the Common Secret Vault. The only thing that
 * differs between them is *where a save goes*, so the transport is a callback
 * (`onSubmit`) rather than an imported service: this dialog knows how to collect
 * a name, a type and a value, and nothing about URLs or project ids.
 *
 * A secret value is never carried in or out of this form — it starts empty on
 * every open and is only ever sent to the API, never read back into it.
 */

const SECRET_TYPES: VaultSecretType[] = [
  "api_key",
  "token",
  "password",
  "ssh_key",
  "certificate",
  "credential",
  "other",
];

const ENV_OPTIONS: VaultEnvironment[] = [
  "development",
  "staging",
  "production",
];

/** What the dialog hands to `onSubmit`, regardless of which vault it is in. */
export interface VaultEditorSubmit {
  mode: "create" | "edit";
  /** Present only in edit mode. */
  itemId?: string;
  name: string;
  type: VaultSecretType;
  environment: VaultEnvironment;
  /** Always the freshly typed value; blank means "keep the existing payload". */
  value: string;
  description?: string;
}

/** Either a saved row, or an error message for the dialog to surface. */
export type VaultEditorResult = VaultItemMeta | { error: string };

export function VaultEditorDialog({
  open,
  mode,
  item,
  onSubmit,
  onClose,
  onSaved,
  onError,
  onRequestDelete,
  title,
  description,
}: {
  open: boolean;
  mode: "create" | "edit";
  item: VaultItemMeta | null;
  onSubmit: (input: VaultEditorSubmit) => Promise<VaultEditorResult>;
  onClose: () => void;
  onSaved: (item: VaultItemMeta) => void;
  onError: (message: string) => void;
  onRequestDelete?: (id: string) => void;
  /** Defaults suit the project vault; the Common Vault passes its own. */
  title?: string;
  description?: string;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<VaultSecretType>("api_key");
  const [environment, setEnvironment] =
    useState<VaultEnvironment>("development");
  const [value, setValue] = useState("");
  const [descriptionText, setDescriptionText] = useState("");
  const [saving, setSaving] = useState(false);

  /**
   * Fill or clear the form whenever the dialog opens, or opens for a different
   * secret.
   *
   * `dialogKey` identifies "which form is this?" — create mode, or editing one
   * particular secret. Comparing it during render (rather than reacting to the
   * props inside an effect) means the fields are already correct on the first
   * painted frame, instead of briefly showing the previous secret's values.
   *
   * @see https://react.dev/reference/react/useState#storing-information-from-previous-renders
   */
  const dialogKey = open ? `${mode}:${item?.id ?? "new"}` : null;
  const [formKey, setFormKey] = useState<string | null>(null);
  if (dialogKey !== formKey) {
    setFormKey(dialogKey);
    const editing = mode === "edit" ? (item ?? null) : null;
    setName(editing?.name ?? "");
    setType(editing?.type ?? "api_key");
    setEnvironment(editing?.environment ?? "development");
    setDescriptionText(editing?.description ?? "");
    // A secret value is never carried in or out of this form: it is always
    // fetched on demand and typed fresh, so it starts empty every time.
    setValue("");
  }

  async function save() {
    setSaving(true);
    const result = await onSubmit({
      mode,
      itemId: item?.id,
      name,
      type,
      environment,
      value,
      description: descriptionText || undefined,
    });
    setSaving(false);
    if ("error" in result) {
      onError(result.error);
      return;
    }
    onSaved(result);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title ?? (mode === "create" ? "Add secret" : "Edit secret")}
      description={
        description ??
        (mode === "create"
          ? "Values are stored encrypted and can only be revealed by members with permission."
          : "Leave the value blank to keep the existing payload.")
      }
      footer={
        <>
          {mode === "edit" && item && onRequestDelete ? (
            <Button
              variant="danger"
              className="mr-auto"
              onClick={() => onRequestDelete(item.id)}
            >
              Delete
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={
              saving || !name.trim() || (mode === "create" && !value.trim())
            }
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Production API Key"
        />
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium text-text-secondary">Type</span>
          <select
            className="h-9 rounded-[6px] border border-border-strong bg-surface px-2"
            value={type}
            onChange={(e) => setType(e.target.value as VaultSecretType)}
          >
            {[...SECRET_TYPES, "env_var" as VaultSecretType].map((t) => (
              <option key={t} value={t}>
                {VAULT_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium text-text-secondary">Environment</span>
          <select
            className="h-9 rounded-[6px] border border-border-strong bg-surface px-2"
            value={environment}
            onChange={(e) =>
              setEnvironment(e.target.value as VaultEnvironment)
            }
          >
            {ENV_OPTIONS.map((env) => (
              <option key={env} value={env}>
                {VAULT_ENV_LABELS[env]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium text-text-secondary">
            {mode === "create" ? "Value" : "New value (optional)"}
          </span>
          <textarea
            className="min-h-20 rounded-[6px] border border-border-strong bg-surface px-3 py-2 font-mono text-xs focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Paste value. Never commit real secrets."
            autoComplete="off"
          />
        </label>
        <Input
          label="Description"
          value={descriptionText}
          onChange={(e) => setDescriptionText(e.target.value)}
          placeholder="Optional context"
        />
      </div>
    </Dialog>
  );
}
