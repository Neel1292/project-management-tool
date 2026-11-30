import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { Task } from "@/lib/types";
import {
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Ticket,
  Workflow,
} from "lucide-react";

export function TaskDevPipeline({ task }: { task: Task }) {
  const hasAny = Boolean(task.gitBranch || task.pullRequest || task.jiraIssue);

  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
        <Workflow className="size-4 text-text-muted" strokeWidth={1.75} />
        Development & CI/CD Pipeline
      </h3>
      {!hasAny ? (
        <p className="text-sm text-text-muted">No linked integrations.</p>
      ) : null}
      {task.gitBranch ? (
        <div className="flex items-center gap-2 rounded-[6px] border border-border px-2.5 py-2 text-sm">
          <GitBranch className="size-3.5 text-text-muted" strokeWidth={1.75} />
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
              Git Branch
            </div>
            <span className="font-mono text-xs">{task.gitBranch}</span>
          </div>
        </div>
      ) : null}
      {task.pullRequest ? (
        <div className="flex items-start gap-2 rounded-[6px] border border-border px-2.5 py-2 text-sm">
          <GitPullRequest
            className="mt-0.5 size-3.5 text-text-muted"
            strokeWidth={1.75}
          />
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
              Pull Request
            </div>
            <div>
              PR #{task.pullRequest.number} · {task.pullRequest.title}
            </div>
            <div className="mt-0.5 text-xs text-text-muted">
              {task.pullRequest.status}
            </div>
          </div>
        </div>
      ) : null}
      {task.jiraIssue ? (
        <div className="space-y-2 rounded-[6px] border border-border px-2.5 py-2 text-sm">
          <div className="flex items-start gap-2">
            <Ticket
              className="mt-0.5 size-3.5 shrink-0 text-text-muted"
              strokeWidth={1.75}
            />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
                Synced with Jira
              </div>
              <div className="font-medium text-text">
                {task.jiraIssue.id} · {task.jiraIssue.title}
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5 text-xs text-text-muted">
                {task.jiraIssue.status ? (
                  <span>Status: {task.jiraIssue.status}</span>
                ) : null}
                {task.jiraIssue.priority ? (
                  <span>Priority: {task.jiraIssue.priority}</span>
                ) : null}
                {task.jiraIssue.assigneeName ? (
                  <span>Assignee: {task.jiraIssue.assigneeName}</span>
                ) : null}
              </div>
              {task.jiraIssue.labels && task.jiraIssue.labels.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {task.jiraIssue.labels.map((label) => (
                    <Badge key={label} tone="neutral">
                      {label}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
          {task.jiraIssue.url ? (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<ExternalLink className="size-3.5" />}
              onClick={() =>
                window.open(task.jiraIssue!.url, "_blank", "noopener")
              }
            >
              Open in Jira
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
