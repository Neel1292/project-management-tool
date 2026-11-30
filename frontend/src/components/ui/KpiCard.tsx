import { Card } from "@/components/ui/Card";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function KpiCard({
  label,
  icon: Icon,
  iconClassName,
  children,
  footer,
}: {
  label: string;
  icon: LucideIcon;
  iconClassName?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Card className="!p-4 flex flex-col justify-between">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
          {label}
        </span>
        <Icon
          className={iconClassName ?? "size-[18px] text-text-muted"}
          strokeWidth={1.75}
          aria-hidden
        />
      </div>
      <div className="mt-2">{children}</div>
      {footer ? <div className="mt-1.5 text-xs text-text-muted">{footer}</div> : null}
    </Card>
  );
}
