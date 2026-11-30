import { cn } from "@/lib/utils";
import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "outline";
type Size = "sm" | "md" | "lg";

const variants: Record<Variant, string> = {
  primary:
    "bg-primary text-white hover:bg-primary-hover active:bg-primary-active shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]",
  secondary:
    "bg-surface text-text border border-border-strong hover:bg-surface-subtle",
  outline:
    "bg-transparent text-text border border-border-strong hover:bg-surface-subtle",
  ghost: "bg-transparent text-text-secondary hover:bg-surface-subtle hover:text-text",
  danger:
    "bg-danger-bg text-danger border border-[#FECACA] hover:bg-danger hover:text-white",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-2.5 text-xs gap-1.5",
  md: "h-9 px-3 text-sm gap-2",
  lg: "h-10 px-4 text-sm gap-2",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

export function Button({
  className,
  variant = "primary",
  size = "md",
  leftIcon,
  rightIcon,
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      className={cn(
        /*
         * `whitespace-nowrap` is what keeps a label on one line *inside a flex
         * row*. A button with no wrap restriction has a min-content width of its
         * longest word, so a squeezed row ("Add Secret") compresses to the width
         * of "Secret" and drops the rest onto a second line — which then overflows
         * the fixed height. Forcing nowrap raises that floor to the full label, so
         * the neighbouring element yields instead. Harmless outside flex, where
         * the property simply does nothing.
         */
        "inline-flex items-center justify-center whitespace-nowrap rounded-[6px] font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none",
        variants[variant],
        sizes[size],
        className,
      )}
      disabled={disabled}
      {...props}
    >
      {leftIcon}
      {children}
      {rightIcon}
    </button>
  );
}
