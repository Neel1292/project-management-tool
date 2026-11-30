import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export function Card({
  children,
  className,
  padding = true,
}: {
  children: ReactNode;
  className?: string;
  padding?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-[8px] border border-border bg-surface shadow-[var(--shadow-sm)]",
        padding && "p-4",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  secondary,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  secondary?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[8px] border border-dashed border-border-strong bg-surface px-6 py-12 text-center">
      <h3 className="text-base font-semibold text-text">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-text-muted">{description}</p>
      {(action || secondary) && (
        <div className="mt-4 flex items-center gap-2">
          {action}
          {secondary}
        </div>
      )}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "animate-pulse rounded-[6px] bg-surface-subtle",
        className,
      )}
    />
  );
}

export function ProgressBar({
  value,
  tone = "primary",
}: {
  value: number;
  tone?: "primary" | "success" | "warning" | "danger";
}) {
  const clamped = Math.max(0, Math.min(100, value));
  const barTone = {
    primary: "bg-primary",
    success: "bg-success",
    warning: "bg-warning",
    danger: "bg-danger",
  }[tone];
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
      <div
        className={`h-full rounded-full transition-[width] duration-300 ${barTone}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
