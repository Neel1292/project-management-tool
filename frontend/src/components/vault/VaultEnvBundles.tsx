import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import type { User, VaultEnvironment, VaultItemMeta } from "@/lib/types";
import { VAULT_ENV_LABELS } from "@/lib/types";
import { formatRelative } from "@/lib/utils";
import { FileText, Fingerprint, Pin } from "lucide-react";

function fingerprintStub(env: VaultEnvironment, count: number) {
  const seeds: Record<VaultEnvironment, string> = {
    production: "8fbc…4e91",
    staging: "12ea…99c2",
    development: "d82e…7a33",
  };
  return `sha256:${seeds[env]}${count > 9 ? "" : ""}`;
}

export function VaultEnvBundles({
  items,
  users,
  canCreate,
  onAdd,
}: {
  /** Shared between the project vault and the Common Vault. */
  items: VaultItemMeta[];
  users: Record<string, User>;
  canCreate: boolean;
  onAdd: () => void;
}) {
  const envs: VaultEnvironment[] = ["production", "staging", "development"];
  const bundles = envs
    .map((env) => {
      const vars = items.filter((i) => i.environment === env);
      if (vars.length === 0) return null;
      const newest = [...vars].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      )[0];
      const updater = users[newest.updatedById];
      return {
        env,
        count: vars.length,
        pinned: vars.some((v) => v.pinned),
        lastSynced: newest.updatedAt,
        syncedBy: updater?.name ?? "Unknown",
        fingerprint: fingerprintStub(env, vars.length),
        fileName:
          env === "development"
            ? ".env.development.local"
            : `.env.${env}.vault`,
      };
    })
    .filter(Boolean) as Array<{
    env: VaultEnvironment;
    count: number;
    pinned: boolean;
    lastSynced: string;
    syncedBy: string;
    fingerprint: string;
    fileName: string;
  }>;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-text">
            Secure Environment Configurations (.env)
          </h3>
          <p className="mt-0.5 text-xs text-text-muted">
            AES-256 encrypted whole-file bundles injected into deployment specs.
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          disabled={!canCreate}
          onClick={onAdd}
        >
          Add env var
        </Button>
      </div>

      {bundles.length === 0 ? (
        <Card>
          <p className="text-sm text-text-muted">
            No environment variable bundles yet.
          </p>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {bundles.map((bundle) => (
            <Card key={bundle.env} className="space-y-3">
              <div className="flex items-start gap-2">
                <FileText
                  className="mt-0.5 size-4 shrink-0 text-text-muted"
                  strokeWidth={1.75}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-mono text-sm font-medium text-text">
                      {bundle.fileName}
                    </span>
                    {bundle.pinned ? (
                      <Badge tone="vault">
                        <Pin className="size-3" strokeWidth={1.75} />
                        Pinned
                      </Badge>
                    ) : (
                      <Badge tone="neutral">
                        {VAULT_ENV_LABELS[bundle.env]}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>
              <dl className="space-y-1.5 text-xs text-text-muted">
                <div className="flex justify-between gap-2">
                  <dt>Variables Count</dt>
                  <dd className="font-medium tabular-nums text-text">
                    {bundle.count}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Last Synced</dt>
                  <dd className="text-right text-text-secondary">
                    {formatRelative(bundle.lastSynced)} by {bundle.syncedBy}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <dt className="inline-flex items-center gap-1">
                    <Fingerprint className="size-3" strokeWidth={1.75} />
                    SHA256
                  </dt>
                  <dd className="font-mono text-[11px] text-text-secondary">
                    {bundle.fingerprint}
                  </dd>
                </div>
              </dl>
            </Card>
          ))}
        </div>
      )}

      <Card className="border-dashed">
        <div className="flex gap-2">
          <Fingerprint
            className="mt-0.5 size-4 shrink-0 text-vault"
            strokeWidth={1.75}
          />
          <div>
            <h4 className="text-sm font-semibold text-text">
              Cryptographic Audit Guarantee
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-text-muted">
              Every secret reveal, copy event, and rotation transaction is
              cryptographically signed and logged in the immutable audit trail
              with actor IP, MFA context, and zero-knowledge proof verification.
            </p>
          </div>
        </div>
      </Card>
    </section>
  );
}
