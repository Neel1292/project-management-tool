import { cn } from "@/lib/utils";
import { useId } from "react";
import type { InputHTMLAttributes, ReactNode, Ref } from "react";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  /**
   * Rendered inside the field's box, pinned to the right edge.
   *
   * Kept as a slot rather than a bespoke `Input type="password"` variant so that
   * a search glyph, a currency suffix or a reveal toggle all have one
   * implementation to share. The input reserves room for it automatically.
   */
  trailing?: ReactNode;
  /**
   * React 19 passes `ref` as an ordinary prop, so it can be threaded through
   * here and still land on the underlying `<input>`. Without it a composite
   * such as `PasswordInput` could not hand back focus to the field it wraps.
   */
  ref?: Ref<HTMLInputElement>;
}

export function Input({
  className,
  label,
  hint,
  error,
  id,
  trailing,
  ref,
  ...props
}: InputProps) {
  /*
   * `useId` is the floor, not a nicety. Falling back to `props.name` alone left
   * the association empty for any field rendered without a `name` — the vault
   * and MFA editors both are — which silently detached the label from its
   * control. A generated id is always present, so `htmlFor` always resolves.
   */
  const generatedId = useId();
  const inputId = id ?? props.name ?? generatedId;

  /*
   * The field is wrapped by a plain `<div>`, not a `<label>`.
   *
   * A `<label>` may not contain interactive descendants other than the control
   * it labels, so a "reveal password" button inside one is invalid HTML — and
   * the browser would forward its click to the input as well. An explicit
   * `htmlFor` keeps the same accessible association without that collision.
   */
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      {label ? (
        <label
          htmlFor={inputId}
          className="font-medium text-text-secondary"
        >
          {label}
        </label>
      ) : null}

      <div className="relative">
        <input
          id={inputId}
          ref={ref}
          className={cn(
            /*
             * `w-full` is load-bearing, not cosmetic. As a direct flex child the
             * input stretched on its own; inside the `relative` wrapper it is an
             * intrinsic-width inline-block, so without this it renders at the
             * browser default — narrower than its neighbours — while the
             * absolutely positioned adornment pins to the wrapper's right edge
             * and lands outside the field entirely.
             */
            "w-full",
            "h-9 rounded-[6px] border border-border-strong bg-surface px-3 text-text placeholder:text-text-subtle",
            "focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15",
            // Reserves the gutter the adornment sits in, so it never lands on
            // top of a typed value.
            trailing && "pr-10",
            error && "border-danger",
            className,
          )}
          {...props}
        />
        {trailing ? (
          <div className="absolute inset-y-0 right-0 flex items-center pr-1.5">
            {trailing}
          </div>
        ) : null}
      </div>

      {/* `role="alert"` so assistive technology announces the message the moment
          it appears. Without it a validation error is invisible to anyone not
          looking at exactly that field — the failure surfaces only on submit. */}
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
      {!error && hint ? (
        <span className="text-xs text-text-muted">{hint}</span>
      ) : null}
    </div>
  );
}
