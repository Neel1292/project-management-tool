"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { integrationService } from "@/lib/services";
import type {
  GlobalIntegrationConnection,
  IntegrationCatalogItem,
  IntegrationCategory,
  IntegrationProvider,
} from "@/lib/types";
import { cn, formatRelative } from "@/lib/utils";
import {
  Boxes,
  FolderGit2,
  GitMerge,
  HardDrive,
  MessageSquare,
  Palette,
  Ticket,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

type Permissions = {
  canView: boolean;
  canConfigure: boolean;
  canManage: boolean;
};

const CATEGORIES: Array<IntegrationCategory | "all"> = [
  "all",
  "development",
  "project_management",
  "design",
  "communication",
  "storage",
];

const CATEGORY_LABELS: Record<IntegrationCategory | "all", string> = {
  all: "All",
  development: "Development",
  project_management: "Project Management",
  design: "Design",
  communication: "Communication",
  storage: "Storage",
};

function ProviderIcon({
  provider,
  className,
}: {
  provider: IntegrationProvider;
  className?: string;
}) {
  const props = { className: cn("size-5", className) };
  switch (provider) {
    case "github":
      return <FolderGit2 {...props} />;
    case "gitlab":
      return <GitMerge {...props} />;
    case "jira":
      return <Ticket {...props} />;
    case "miro":
      return <Palette {...props} />;
    case "slack":
      return <MessageSquare {...props} />;
    case "google_drive":
      return <HardDrive {...props} />;
    default:
      return <Boxes {...props} />;
  }
}

export function GlobalIntegrationsView({
  catalog,
  initialConnections,
  permissions,
}: {
  catalog: IntegrationCatalogItem[];
  initialConnections: GlobalIntegrationConnection[];
  permissions: Permissions;
}) {
  const [connections, setConnections] = useState(initialConnections);
  const [category, setCategory] = useState<IntegrationCategory | "all">("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "connected" | "available"
  >("all");
  const { flash, toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [connectProvider, setConnectProvider] =
    useState<IntegrationProvider | null>(null);
  const [accountLabel, setAccountLabel] = useState("");

  const connectionMap = useMemo(
    () => Object.fromEntries(connections.map((c) => [c.provider, c])),
    [connections],
  );

  const visible = catalog.filter((item) => {
    if (category !== "all" && item.category !== category) return false;
    const conn = connectionMap[item.provider];
    const status = conn?.status ?? "available";
    if (statusFilter === "connected" && status !== "connected") return false;
    if (statusFilter === "available" && status === "connected") return false;
    return true;
  });

  async function confirmConnect() {
    if (!connectProvider) return;
    setBusy(true);
    const result = await integrationService.connectGlobal(
      connectProvider,
      accountLabel,
    );
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setConnections((list) =>
      list.map((c) => (c.provider === result.provider ? result : c)),
    );
    setConnectProvider(null);
    setAccountLabel("");
    flash(
      `${
        result.provider === "github"
          ? "GitHub"
          : result.provider === "gitlab"
            ? "GitLab"
            : result.provider === "jira"
              ? "Jira"
              : result.provider === "miro"
                ? "Miro"
                : result.provider
      } connected.`,
      "success",
    );
  }

  async function disconnect(provider: IntegrationProvider) {
    setBusy(true);
    const result = await integrationService.disconnectGlobal(provider);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setConnections((list) =>
      list.map((c) => (c.provider === result.provider ? result : c)),
    );
    flash("Integration disconnected.", "info");
  }

  if (!permissions.canView) {
    return (
      <EmptyState
        title="Integrations unavailable"
        description="You do not have permission to view organization integrations."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-text">
          Integrations
        </h1>
        <p className="mt-1 text-sm text-text-muted">
          Connect development and collaboration tools across WorkSphere.
        </p>
      </div>

      <div className="rounded-[8px] border border-warning/30 bg-warning-bg px-3 py-2 text-xs text-warning">
        Connections are recorded in WorkSphere only. No live OAuth flow or
        remote API call is made.
      </div>

      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setCategory(key)}
            className={cn(
              "rounded-[6px] border px-2.5 py-1.5 text-xs font-medium",
              category === key
                ? "border-primary bg-primary-soft text-primary"
                : "border-border bg-surface text-text-muted hover:text-text",
            )}
          >
            {CATEGORY_LABELS[key]}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ["all", "All statuses"],
            ["connected", "Connected"],
            ["available", "Available"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatusFilter(key)}
            className={cn(
              "rounded-[6px] border px-2.5 py-1.5 text-xs font-medium",
              statusFilter === key
                ? "border-border-strong bg-surface-subtle text-text"
                : "border-border bg-surface text-text-muted",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title="No integrations"
          description="No integrations match the current filters."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((item) => {
            const conn = connectionMap[item.provider];
            const connected = conn?.status === "connected";
            return (
              <Card key={item.provider} className="flex flex-col">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className="inline-flex size-10 items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-text">
                      <ProviderIcon provider={item.provider} />
                    </span>
                    <div>
                      <h2 className="text-sm font-semibold text-text">
                        {item.name}
                      </h2>
                      <p className="mt-0.5 text-xs text-text-muted">
                        {CATEGORY_LABELS[item.category]}
                      </p>
                    </div>
                  </div>
                  <Badge tone={connected ? "success" : "neutral"} dot>
                    {connected ? "Connected" : "Available"}
                  </Badge>
                </div>

                <p className="mt-3 flex-1 text-sm text-text-secondary">
                  {item.description}
                </p>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {item.supportsGlobal ? (
                    <Badge tone="primary">Global</Badge>
                  ) : null}
                  {item.supportsProject ? (
                    <Badge tone="neutral">Project-specific</Badge>
                  ) : null}
                  {!item.phaseReady ? (
                    <Badge tone="warning">Later phase</Badge>
                  ) : (
                    <Badge tone="neutral">Demo</Badge>
                  )}
                </div>

                {connected && conn?.accountLabel ? (
                  <p className="mt-3 text-xs text-text-muted">
                    Account:{" "}
                    <span className="font-medium text-text-secondary">
                      {conn.accountLabel}
                    </span>
                    {conn.lastSyncAt
                      ? ` · Synced ${formatRelative(conn.lastSyncAt)}`
                      : null}
                  </p>
                ) : null}

                <div className="mt-4 flex flex-wrap gap-2">
                  {connected ? (
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={!permissions.canManage || busy}
                      onClick={() => disconnect(item.provider)}
                    >
                      Disconnect
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={
                        !item.phaseReady || !permissions.canConfigure || busy
                      }
                      onClick={() => {
                        setConnectProvider(item.provider);
                        setAccountLabel(
                          item.provider === "github"
                            ? "worksphere-org"
                            : item.provider === "gitlab"
                              ? "worksphere-gitlab"
                              : item.provider === "jira"
                                ? "worksphere.atlassian.net"
                                : item.provider === "miro"
                                  ? "worksphere-team"
                                  : "",
                        );
                      }}
                    >
                      Connect
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog
        open={Boolean(connectProvider)}
        onClose={() => {
          if (busy) return;
          setConnectProvider(null);
        }}
        title={`Connect ${
          connectProvider === "github"
            ? "GitHub"
            : connectProvider === "gitlab"
              ? "GitLab"
              : connectProvider === "jira"
                ? "Jira"
                : connectProvider === "miro"
                  ? "Miro"
                  : "integration"
        }`}
        description="Records a demo connection in WorkSphere. No OAuth or remote credentials are exchanged."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setConnectProvider(null)}
            >
              Cancel
            </Button>
            <Button disabled={busy || !accountLabel.trim()} onClick={confirmConnect}>
              {busy ? "Connecting…" : "Connect"}
            </Button>
          </>
        }
      >
        <label className="block text-xs font-medium text-text-secondary">
          {connectProvider === "jira"
            ? "Jira site"
            : connectProvider === "miro"
              ? "Miro team"
              : "Organization / account"}
          <Input
            className="mt-1.5"
            value={accountLabel}
            onChange={(e) => setAccountLabel(e.target.value)}
            placeholder={
              connectProvider === "jira"
                ? "worksphere.atlassian.net"
                : connectProvider === "miro"
                  ? "worksphere-team"
                  : "worksphere-org"
            }
          />
        </label>
      </Dialog>

      {toast}
    </div>
  );
}

export function IntegrationScopeHint({ children }: { children: ReactNode }) {
  return (
    <p className="text-xs text-text-muted">{children}</p>
  );
}
