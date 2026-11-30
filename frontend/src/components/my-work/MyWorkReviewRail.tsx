import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import type { Task } from "@/lib/types";
import { Eye, GitPullRequest } from "lucide-react";

export function MyWorkReviewRail({
  tasks,
  onOpen,
}: {
  tasks: Task[];
  onOpen: (taskId: string) => void;
}) {
  return (
    <Card>
      <div className="flex items-center gap-2">
        <GitPullRequest className="size-4 text-text-muted" strokeWidth={1.75} />
        <h3 className="text-sm font-semibold text-text">Awaiting Your Review</h3>
        <span className="ml-auto rounded-[4px] bg-surface-subtle px-1.5 text-[11px] font-medium tabular-nums text-text-muted">
          {tasks.length} PR{tasks.length === 1 ? "" : "s"}
        </span>
      </div>
      {tasks.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted">No pull requests waiting.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {tasks.map((task) => (
            <li
              key={task.id}
              className="rounded-[8px] border border-border bg-surface-subtle/60 px-3 py-2.5"
            >
              <div className="text-sm font-medium text-text">
                #{task.pullRequest!.number}: {task.pullRequest!.title}
              </div>
              <p className="mt-1 text-xs text-text-muted">
                {task.key} · {task.pullRequest!.status}
              </p>
              <Button
                className="mt-2"
                size="sm"
                variant="secondary"
                leftIcon={<Eye className="size-3.5" strokeWidth={1.75} />}
                onClick={() => onOpen(task.id)}
              >
                Review Diff
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
