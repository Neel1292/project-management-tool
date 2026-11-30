import { ProgressBar } from "@/components/ui/Card";
import type { TaskChecklistItem } from "@/lib/types";
import { CheckSquare, Circle } from "lucide-react";

export function TaskDefinitionOfDone({
  items,
}: {
  items: TaskChecklistItem[];
}) {
  const done = items.filter((i) => i.done).length;
  const total = items.length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <section>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
          <CheckSquare className="size-4 text-text-muted" strokeWidth={1.75} />
          Definition of Done
        </h3>
        {total > 0 ? (
          <span className="text-xs tabular-nums text-text-muted">
            {done} of {total} completed · {pct}%
          </span>
        ) : null}
      </div>
      {total > 0 ? (
        <div className="mt-2">
          <ProgressBar value={pct} tone="primary" />
        </div>
      ) : null}
      {total === 0 ? (
        <p className="mt-2 text-sm text-text-muted">No checklist items.</p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-start gap-2 rounded-[6px] border border-border px-2.5 py-2 text-sm"
            >
              {item.done ? (
                <CheckSquare
                  className="mt-0.5 size-4 shrink-0 text-success"
                  strokeWidth={1.75}
                />
              ) : (
                <Circle
                  className="mt-0.5 size-4 shrink-0 text-text-muted"
                  strokeWidth={1.75}
                />
              )}
              <span
                className={
                  item.done ? "text-text-muted line-through" : "text-text"
                }
              >
                {item.label}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
