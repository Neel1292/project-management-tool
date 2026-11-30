import { cn } from "@/lib/utils";

export function Avatar({
  initials,
  size = "md",
  className,
  title,
}: {
  initials: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  title?: string;
}) {
  const sizes = {
    sm: "size-6 text-[10px]",
    md: "size-8 text-xs",
    lg: "size-10 text-sm",
  };
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center justify-center rounded-full bg-primary-soft text-primary font-semibold border border-border",
        sizes[size],
        className,
      )}
    >
      {initials}
    </span>
  );
}

export function AvatarGroup({
  people,
  max = 4,
}: {
  people: { initials: string; name: string }[];
  max?: number;
}) {
  const visible = people.slice(0, max);
  const remaining = people.length - visible.length;
  return (
    <div className="flex -space-x-2">
      {visible.map((p) => (
        <Avatar
          key={p.name + p.initials}
          initials={p.initials}
          size="sm"
          title={p.name}
          className="ring-2 ring-surface"
        />
      ))}
      {remaining > 0 ? (
        <span className="inline-flex size-6 items-center justify-center rounded-full bg-surface-subtle text-[10px] font-semibold text-text-muted ring-2 ring-surface border border-border">
          +{remaining}
        </span>
      ) : null}
    </div>
  );
}
