"use client";

import { cn } from "@/lib/utils";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A keyboard-accessible dropdown menu.
 *
 * Built once because several surfaces need one and re-implementing it per screen
 * is how menus end up with three different close-on-Escape behaviours and no
 * arrow-key support.
 *
 * Behaviour, deliberately not a browser `<details>`:
 * - `Escape` closes and returns focus to the trigger
 * - an outside click closes
 * - `ArrowDown` / `ArrowUp` move between items, `Home` / `End` jump to the ends
 * - `Tab` closes, because tabbing out of an open menu should not leave it floating
 *
 * The panel is absolutely positioned by the caller through `className`, so the
 * same primitive serves a card's corner kebab and a topbar account menu.
 */

export interface MenuProps {
  /** Renders the trigger. Receives the props it must spread onto a button. */
  trigger: (props: {
    ref: React.Ref<HTMLButtonElement>;
    onClick: () => void;
    "aria-haspopup": "menu";
    "aria-expanded": boolean;
    /** Only set while the panel is open, so the attribute is absent when closed. */
    "aria-controls"?: string;
  }) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  className?: string;
  /** Accessible name for the trigger when it has no visible text. */
  label?: string;
  align?: "start" | "end";
}

export function Menu({
  trigger,
  children,
  className,
  label,
  align = "end",
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const menuId = useId();

  // Focus restoration lives in an effect rather than in a `close` callback:
  // handing `close` to `children` during render would let a consumer invoke a
  // ref read mid-render, which React explicitly forbids.
  useEffect(() => {
    if (wasOpen.current && !open) triggerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  function close() {
    setOpen(false);
  }

  // Close on outside click and on Escape.
  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (
        !panelRef.current?.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Roving focus between menu items.
  function onPanelKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not([disabled])',
      ) ?? [],
    );
    if (items.length === 0) return;

    const current = items.indexOf(document.activeElement as HTMLElement);

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        items[(current + 1 + items.length) % items.length].focus();
        break;
      case "ArrowUp":
        event.preventDefault();
        items[(current - 1 + items.length) % items.length].focus();
        break;
      case "Home":
        event.preventDefault();
        items[0].focus();
        break;
      case "End":
        event.preventDefault();
        items[items.length - 1].focus();
        break;
      case "Tab":
        // Tabbing away should dismiss, not leave the panel stranded.
        setOpen(false);
        break;
    }
  }

  return (
    <div className="relative">
      {trigger({
        ref: triggerRef,
        onClick: () => setOpen((v) => !v),
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": open ? menuId : undefined,
      })}

      {open ? (
        <div
          id={menuId}
          ref={panelRef}
          role="menu"
          aria-label={label}
          onKeyDown={onPanelKeyDown}
          className={cn(
            "absolute top-full z-50 mt-1 min-w-[12rem] overflow-hidden rounded-[8px] border border-border bg-surface shadow-[var(--shadow-md)]",
            align === "end" ? "right-0" : "left-0",
            className,
          )}
        >
          {typeof children === "function" ? children(() => close()) : children}
        </div>
      ) : null}
    </div>
  );
}

/** A single row in a `Menu`. Use `tone="danger"` for destructive actions. */
export function MenuItem({
  children,
  onSelect,
  tone = "default",
  disabled,
  icon,
}: {
  children: ReactNode;
  onSelect: () => void;
  tone?: "default" | "danger";
  disabled?: boolean;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition-colors disabled:pointer-events-none disabled:opacity-50",
        tone === "danger"
          ? "text-danger hover:bg-danger-bg"
          : "text-text-secondary hover:bg-surface-subtle hover:text-text",
      )}
    >
      {icon}
      {children}
    </button>
  );
}

/** A non-interactive heading or separator inside a `Menu`. */
export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div className="border-b border-border px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-text-muted">
      {children}
    </div>
  );
}