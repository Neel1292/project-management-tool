import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { Project, Task, VaultItem } from "@/lib/types";
import { VAULT_ENV_LABELS } from "@/lib/types";
import {
  FileText,
  KeyRound,
  Lock,
  Paperclip,
  Shield,
  Zap,
} from "lucide-react";
import Link from "next/link";

export function TaskAttributesPanel({
  task,
  project,
  vaultItems,
  canDelete,
  onDelete,
}: {
  task: Task;
  project?: Project;
  vaultItems: VaultItem[];
  canDelete?: boolean;
  onDelete?: () => void;
}) {
  const storyPoints = Math.max(1, Math.min(8, task.checklist.length || 3));

  return (
    <aside className="space-y-4">
      <section className="rounded-[8px] border border-border bg-surface-subtle/50 p-3">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
          <FileText className="size-3.5" strokeWidth={1.75} />
          Task Attributes
        </h3>
        <dl className="mt-3 space-y-2.5 text-sm">
          <div>
            <dt className="text-[11px] text-text-muted">Project</dt>
            <dd className="mt-0.5 font-medium text-text">
              {project ? (
                <Link
                  href={`/projects/${project.id}/overview`}
                  className="hover:text-primary"
                >
                  {project.name}
                </Link>
              ) : (
                "Unknown"
              )}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-text-muted">Story Points</dt>
            <dd className="mt-0.5 tabular-nums text-text">{storyPoints} pts</dd>
          </div>
          <div>
            <dt className="text-[11px] text-text-muted">Labels</dt>
            <dd className="mt-1 flex flex-wrap gap-1">
              {task.labels.length === 0 ? (
                <span className="text-text-muted">None</span>
              ) : (
                task.labels.map((label) => (
                  <Badge key={label} tone="neutral">
                    {label}
                  </Badge>
                ))
              )}
            </dd>
          </div>
        </dl>
      </section>

      <section className="rounded-[8px] border border-border bg-surface-subtle/50 p-3">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
          <Lock className="size-3.5" strokeWidth={1.75} />
          Linked Vault Credentials
        </h3>
        {vaultItems.length === 0 ? (
          <p className="mt-2 text-xs text-text-muted">No vault links.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {vaultItems.slice(0, 4).map((item) => (
              <li
                key={item.id}
                className="flex items-start gap-2 rounded-[6px] border border-border bg-surface px-2 py-1.5"
              >
                <KeyRound
                  className="mt-0.5 size-3.5 shrink-0 text-vault"
                  strokeWidth={1.75}
                />
                <div className="min-w-0">
                  <div className="truncate font-mono text-xs font-medium text-text">
                    {item.name}
                  </div>
                  <div className="text-[11px] text-text-muted">
                    {VAULT_ENV_LABELS[item.environment]}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 flex gap-1.5 text-[11px] leading-snug text-text-muted">
          <Shield className="mt-0.5 size-3 shrink-0" strokeWidth={1.75} />
          Access is audited. Open the project vault to reveal values.
        </p>
        {project ? (
          <Link
            href={`/projects/${project.id}/vault`}
            className="mt-2 inline-block text-xs font-medium text-primary hover:underline"
          >
            Open vault
          </Link>
        ) : null}
      </section>

      <section className="rounded-[8px] border border-border bg-surface-subtle/50 p-3">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
          <Paperclip className="size-3.5" strokeWidth={1.75} />
          Attachments ({task.attachments.length})
        </h3>
        {task.attachments.length === 0 ? (
          <p className="mt-2 text-xs text-text-muted">No attachments.</p>
        ) : (
          <ul className="mt-2 space-y-1.5 text-xs">
            {task.attachments.map((file) => (
              <li
                key={file.id}
                className="flex justify-between gap-2 rounded-[6px] border border-border bg-surface px-2 py-1.5"
              >
                <span className="truncate text-text">{file.name}</span>
                <span className="shrink-0 text-text-muted">{file.sizeLabel}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-[8px] border border-border bg-surface-subtle/50 p-3">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
          <Zap className="size-3.5" strokeWidth={1.75} />
          Quick Actions
        </h3>
        <div className="mt-2 flex flex-col gap-1.5">
          {project ? (
            <Link href={`/projects/${project.id}/board`}>
              <Button size="sm" variant="secondary" className="w-full">
                Open board
              </Button>
            </Link>
          ) : null}
          {task.pullRequest ? (
            <Button size="sm" variant="ghost" className="w-full" disabled>
              Inspect PR #{task.pullRequest.number}
            </Button>
          ) : null}
          {canDelete ? (
            <Button
              size="sm"
              variant="danger"
              className="w-full"
              onClick={onDelete}
            >
              Delete task
            </Button>
          ) : null}
        </div>
      </section>
    </aside>
  );
}
