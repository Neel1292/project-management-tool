"use client";

import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  XCircle,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from "react";

export type ToastType = "success" | "error" | "info" | "warn";

export type ToastProps = {
  message: string;
  type: ToastType;
  /** Duration in ms. Defaults: error 3000, others 1500. */
  duration?: number;
  open?: boolean;
  onClose?: () => void;
  className?: string;
};

const DEFAULT_DURATION_MS: Record<ToastType, number> = {
  success: 1500,
  error: 3000,
  info: 1500,
  warn: 1500,
};

const typeStyles: Record<
  ToastType,
  { panel: string; icon: ReactNode }
> = {
  success: {
    panel:
      "bg-success-bg text-success border-[#A7F3D0]",
    icon: <CheckCircle2 className="size-4 shrink-0" strokeWidth={1.75} />,
  },
  error: {
    panel: "bg-danger-bg text-danger border-[#FECACA]",
    icon: <XCircle className="size-4 shrink-0" strokeWidth={1.75} />,
  },
  info: {
    panel: "bg-info-bg text-info border-[#BAE6FD]",
    icon: <Info className="size-4 shrink-0" strokeWidth={1.75} />,
  },
  warn: {
    panel: "bg-warning-bg text-warning border-[#FDE68A]",
    icon: <AlertTriangle className="size-4 shrink-0" strokeWidth={1.75} />,
  },
};

export function toastDuration(type: ToastType, duration?: number) {
  return duration ?? DEFAULT_DURATION_MS[type];
}

/**
 * Top-center toast. Pass `message` + `type`; optional `duration` overrides defaults.
 */
export function Toast({
  message,
  type,
  duration,
  open = true,
  onClose,
  className,
}: ToastProps) {
  useEffect(() => {
    if (!open || !onClose) return;
    const ms = toastDuration(type, duration);
    const id = window.setTimeout(onClose, ms);
    return () => window.clearTimeout(id);
  }, [open, message, type, duration, onClose]);

  if (!open || !message) return null;

  const style = typeStyles[type];

  return (
    <div
      role="status"
      aria-live={type === "error" ? "assertive" : "polite"}
      className={cn(
        "pointer-events-none fixed left-1/2 top-5 z-[60] flex max-w-[min(92vw,28rem)] -translate-x-1/2 items-center gap-2 rounded-[8px] border px-4 py-2.5 text-sm font-medium shadow-[0_4px_16px_rgba(15,23,42,0.12)]",
        style.panel,
        className,
      )}
    >
      {style.icon}
      <span>{message}</span>
    </div>
  );
}

export type ShowToastInput = {
  message: string;
  type: ToastType;
  duration?: number;
};

/**
 * Imperative helper: `showToast({ message, type })` — optional `duration` in ms.
 * `flash(message, type?)` is a shorthand (defaults to `info`).
 */
export function useToast() {
  const [state, setState] = useState<ShowToastInput | null>(null);

  const hideToast = useCallback(() => setState(null), []);

  const showToast = useCallback((input: ShowToastInput) => {
    setState(input);
  }, []);

  const flash = useCallback(
    (message: string, type: ToastType = "info", duration?: number) => {
      setState({ message, type, duration });
    },
    [],
  );

  const toastNode =
    state !== null ? (
      <Toast
        key={`${state.type}:${state.message}`}
        message={state.message}
        type={state.type}
        duration={state.duration}
        open
        onClose={hideToast}
      />
    ) : null;

  return { showToast, hideToast, flash, toast: toastNode };
}
