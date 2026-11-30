"use client";

import { Eye, EyeOff } from "lucide-react";
import { useRef, useState } from "react";

import { Input, type InputProps } from "@/components/ui/Input";

/**
 * A password field with a show/hide toggle.
 *
 * ## Why this exists
 * Six password fields across the app (sign-in, reset, change password) would
 * each grow their own eye icon, and the field a user types a new password into
 * is the one place a typo is genuinely costly — so it belongs to the primitive
 * layer, not to any one screen.
 *
 * ## Behaviour
 * The field starts **masked**. Revealing is opt-in per field, and each instance
 * keeps its own state, so "New password" can be shown while "Confirm" stays
 * hidden — which is usually the point of revealing the first one.
 *
 * Focus returns to the input after toggling, because otherwise the keyboard
 * caret is stranded on the eye and the next keystroke is swallowed.
 *
 * The accessible name of the toggle changes with state rather than using
 * `aria-pressed`: a screen reader user hears "Hide password" when the password
 * is visible, which tells them what the button will *do*.
 */
export type PasswordInputProps = Omit<InputProps, "type" | "trailing">;

export function PasswordInput({ className, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function toggle() {
    setVisible((wasVisible) => {
      const next = !wasVisible;

      // Reading the password is only useful if you can go straight back to
      // correcting it.
      if (next) {
        requestAnimationFrame(() => inputRef.current?.focus());
      }

      return next;
    });
  }

  return (
    <Input
      {...props}
      ref={inputRef}
      type={visible ? "text" : "password"}
      className={className}
      trailing={
        <button
          type="button"
          onClick={toggle}
          aria-label={visible ? "Hide password" : "Show password"}
          className="rounded-[4px] p-1 text-text-muted transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          {visible ? (
            <EyeOff className="size-4" strokeWidth={1.75} />
          ) : (
            <Eye className="size-4" strokeWidth={1.75} />
          )}
        </button>
      }
    />
  );
}
