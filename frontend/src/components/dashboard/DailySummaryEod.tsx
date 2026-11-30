"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import type { DailySummaryPreview } from "@/lib/types";
import {
  BadgeCheck,
  Brain,
  Check,
  Copy,
  RefreshCw,
  Send,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

export function DailySummaryEod({
  dailySummary,
}: {
  dailySummary: DailySummaryPreview;
}) {
  const { showToast, toast } = useToast();
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(dailySummary.draftSummary);
      setCopied(true);
      showToast({ message: "Summary copied", type: "success" });
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast({ message: "Could not copy", type: "error" });
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <Brain
            className="size-5 shrink-0 text-vault"
            strokeWidth={1.75}
            aria-hidden
          />
          <h2 className="text-lg font-semibold text-text truncate">
            Daily Summary &amp; AI EOD
          </h2>
        </div>
        <Badge tone="vault" className="gap-1 shrink-0">
          <Brain className="size-3" strokeWidth={1.75} />
          AI EOD
        </Badge>
      </div>

      <Card className="flex h-full flex-col">
        <div className="flex items-center gap-2 text-sm text-text-secondary">
          <BadgeCheck
            className="size-[18px] shrink-0 text-primary"
            strokeWidth={1.75}
            aria-hidden
          />
          <p>
            Today&apos;s completed milestones:{" "}
            <span className="font-semibold text-primary tabular-nums">
              {dailySummary.completed} tasks
            </span>
          </p>
        </div>

        <div className="mt-4 rounded-[8px] border border-border bg-surface-subtle p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Generated end-of-day briefing
            </div>
            {dailySummary.syncedLabel ? (
              <span className="text-[11px] text-text-subtle">
                {dailySummary.syncedLabel}
              </span>
            ) : null}
          </div>

          {dailySummary.items.length === 0 ? (
            <p className="mt-3 text-sm text-text-muted">
              No project activity to summarize yet.
            </p>
          ) : (
            <ol className="mt-3 space-y-3">
              {dailySummary.items.map((item, index) => (
                <li key={item.projectId ?? item.projectName} className="text-sm">
                  <div className="font-semibold text-text">
                    <span className="tabular-nums text-text-muted mr-1.5">
                      {index + 1}.
                    </span>
                    {item.projectId ? (
                      <Link
                        href={`/projects/${item.projectId}/overview`}
                        className="hover:text-primary"
                      >
                        {item.projectName}
                      </Link>
                    ) : (
                      item.projectName
                    )}
                  </div>
                  <ul className="mt-1.5 space-y-1 pl-5">
                    {item.tasks.map((task) => (
                      <li
                        key={task.key}
                        className="flex gap-2 text-text-secondary leading-snug"
                      >
                        <span
                          className="shrink-0 text-primary font-medium"
                          aria-hidden
                        >
                          →
                        </span>
                        <span>
                          <span className="font-mono text-[11px] text-text-muted">
                            {task.key}
                          </span>
                          <span className="mx-1.5 text-text-subtle">·</span>
                          {task.title}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted hover:text-text"
            onClick={() =>
              showToast({
                message: "Regenerate is available on Reports",
                type: "info",
              })
            }
          >
            <RefreshCw className="size-4" strokeWidth={1.75} />
            Regenerate
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted hover:text-text"
            onClick={handleCopy}
          >
            {copied ? (
              <Check className="size-4" strokeWidth={1.75} />
            ) : (
              <Copy className="size-4" strokeWidth={1.75} />
            )}
            {copied ? "Copied" : "Copy"}
          </button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Link href="/reports">
              <Button variant="secondary" size="sm">
                Open Reports
              </Button>
            </Link>
            <Button
              size="sm"
              leftIcon={<Send className="size-3.5" strokeWidth={1.75} />}
              onClick={() =>
                showToast({
                  message: "Slack share is not connected yet",
                  type: "warn",
                })
              }
            >
              Share to Slack
            </Button>
          </div>
        </div>
      </Card>

      {toast}
    </section>
  );
}
