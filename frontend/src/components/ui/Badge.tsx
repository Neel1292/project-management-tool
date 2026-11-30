import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

const tones = {
  neutral: "bg-surface-subtle text-text-secondary border-border",
  primary: "bg-primary-soft text-primary border-transparent",
  success: "bg-success-bg text-success border-[#A7F3D0]",
  warning: "bg-warning-bg text-warning border-[#FDE68A]",
  danger: "bg-danger-bg text-danger border-[#FECACA]",
  vault: "bg-vault-bg text-vault border-[#DDD6FE]",
} as const;

export function Badge({
  children,
  tone = "neutral",
  className,
  dot,
}: {
  children: ReactNode;
  tone?: keyof typeof tones;
  className?: string;
  dot?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[4px] border px-1.5 h-5 text-[11px] font-semibold tracking-wide",
        tones[tone],
        className,
      )}
    >
      {dot ? (
        <span className="size-1.5 rounded-full bg-current opacity-80" />
      ) : null}
      {children}
    </span>
  );
}
