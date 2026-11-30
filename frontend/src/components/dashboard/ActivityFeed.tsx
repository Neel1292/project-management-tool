import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import type { ActivityItem, Project, User } from "@/lib/types";
import { formatRelative } from "@/lib/utils";
import {
  FileUp,
  GitMerge,
  History,
  KeyRound,
  Pin,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/** Closest Lucide matches to Stitch Material Symbols on the activity feed */
function activityIcon(type: ActivityItem["type"]): ReactNode {
  const className = "size-4";
  const strokeWidth = 1.75;
  switch (type) {
    case "task_completed":
      return <GitMerge className={className} strokeWidth={strokeWidth} />;
    case "pr_created":
      return <GitMerge className={className} strokeWidth={strokeWidth} />;
    case "document_uploaded":
      return <FileUp className={className} strokeWidth={strokeWidth} />;
    case "announcement":
      return <Pin className={className} strokeWidth={strokeWidth} />;
    case "member_added":
      return <UserPlus className={className} strokeWidth={strokeWidth} />;
    case "vault_updated":
      return <KeyRound className={className} strokeWidth={strokeWidth} />;
  }
}

function activityTone(type: ActivityItem["type"]) {
  switch (type) {
    case "task_completed":
      return "success" as const;
    case "pr_created":
      return "primary" as const;
    case "vault_updated":
      return "vault" as const;
    case "announcement":
      return "warning" as const;
    default:
      return "neutral" as const;
  }
}

function activityBadge(type: ActivityItem["type"]): string | null {
  switch (type) {
    case "task_completed":
      return "Done";
    case "pr_created":
      return "PR";
    case "vault_updated":
      return "Vault";
    case "document_uploaded":
      return "Doc";
    case "announcement":
      return "Pinned";
    case "member_added":
      return "Team";
    default:
      return null;
  }
}

export function ActivityFeed({
  activity,
  userMap,
  projects,
}: {
  activity: ActivityItem[];
  userMap: Record<string, User>;
  projects: Project[];
}) {
  const projectMap = Object.fromEntries(projects.map((p) => [p.id, p]));

  return (
    <section className="space-y-3">
      <div className="flex items-start gap-2.5">
        <History
          className="mt-0.5 size-5 shrink-0 text-text-secondary"
          strokeWidth={1.75}
          aria-hidden
        />
        <div>
          <h2 className="text-lg font-semibold text-text">
            Operational Audit &amp; Activity Feed
          </h2>
          <p className="mt-0.5 text-sm text-text-muted">
            Recent operational events across the workspace
          </p>
        </div>
      </div>
      <Card padding={false}>
        <ul className="divide-y divide-border">
          {activity.map((item) => {
            const project = item.projectId
              ? projectMap[item.projectId]
              : undefined;
            const badge = activityBadge(item.type);
            return (
              <li key={item.id} className="flex items-start gap-3 px-4 py-3">
                <span
                  className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface-subtle text-text-secondary"
                  aria-hidden
                >
                  {activityIcon(item.type)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-text">
                      {item.title}
                    </span>
                    {badge ? (
                      <Badge tone={activityTone(item.type)}>{badge}</Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs text-text-muted">
                    {item.description}
                    {project ? (
                      <>
                        {" · "}
                        <Link
                          href={`/projects/${project.id}/overview`}
                          className="font-medium text-primary hover:underline"
                        >
                          {project.name}
                        </Link>
                      </>
                    ) : null}
                  </p>
                  <p className="mt-1 text-[11px] text-text-subtle">
                    {userMap[item.userId]?.name ?? "Unknown"}
                  </p>
                </div>
                <time
                  className="shrink-0 text-[11px] tabular-nums text-text-subtle"
                  dateTime={item.createdAt}
                >
                  {formatRelative(item.createdAt)}
                </time>
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}
