import { Card } from "@/components/ui/Card";
import { NotebookPen } from "lucide-react";

export function MyWorkEodScratchpad({
  notes,
  onChange,
}: {
  notes: string;
  onChange: (value: string) => void;
}) {
  return (
    <Card>
      <div className="flex items-center gap-2">
        <NotebookPen className="size-4 text-text-muted" strokeWidth={1.75} />
        <h3 className="text-sm font-semibold text-text">Daily EOD Scratchpad</h3>
      </div>
      <p className="mt-1 text-xs text-text-muted">
        Log ongoing blockers and notes. Compiles automatically into team standup
        feed.
      </p>
      <textarea
        className="mt-3 min-h-28 w-full rounded-[6px] border border-border-strong bg-surface px-3 py-2 text-sm text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
        placeholder="What are you focusing on?"
        value={notes}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="mt-2 text-[11px] text-text-muted">
        Next automated sprint digest: Today, 18:00 UTC
      </p>
    </Card>
  );
}
