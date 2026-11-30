import { cn } from "@/lib/utils";
import Image from "next/image";

/**
 * Brand assets derived from the WorkSphere ribbon logo.
 *
 * Three surfaces need different crops of the same file:
 *
 * - `WorkSphereMark` — the W glyph alone (`/mark-128.png`), square, used where
 *   a full lockup would be too wide: sidebar rail (collapsed), auth card headers.
 * - `WorkSphereWordmark` — mark plus typeset text. Text rather than the image's
 *   baked-in wordmark so it truncates, scales with the design system, and stays
 *   selectable; the image's tagline would also be illegible at sidebar sizes.
 * - `WorkSphereLockup` — the full PNG (mark + wordmark + tagline) for surfaces
 *   with room: the login panel. On dark backgrounds the lockup's dark "Work"
 *   text is unreadable, so those surfaces use the wordmark with white text
 *   instead — hence `tone`.
 *
 * All crops were generated from `Downloads/WorkSphere Blue Ribbon Logo.png`
 * (1536x1024, transparent background); the mark bounds are x 110..525,
 * y 373..602 of the source.
 */

/** The W ribbon glyph. Decorative by default — pair with visible text. */
export function WorkSphereMark({ className }: { className?: string }) {
  return (
    <Image
      src="/mark-128.png"
      alt=""
      aria-hidden
      width={128}
      height={128}
      className={cn("size-8 object-contain", className)}
      priority={false}
    />
  );
}

/**
 * Mark + "WorkSphere" text.
 *
 * `tone="dark"` renders the text white for dark panels (the login screen),
 * where the light-surface `text-text` would vanish.
 */
export function WorkSphereWordmark({
  compact = false,
  tone = "light",
  className,
}: {
  compact?: boolean;
  tone?: "light" | "dark";
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-2.5 min-w-0", className)}>
      <WorkSphereMark className="size-8" />
      {!compact ? (
        <div className="min-w-0 leading-tight">
          <div
            className={cn(
              "truncate text-sm font-semibold tracking-tight",
              tone === "dark" ? "text-white" : "text-text",
            )}
          >
            WorkSphere
          </div>
          <div
            className={cn(
              "truncate text-[11px]",
              tone === "dark" ? "text-white/70" : "text-text-muted",
            )}
          >
            One Workspace
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Full image lockup (mark + wordmark + tagline) on transparent background.
 *
 * Light surfaces only: the baked-in "Work" is near-black and disappears on
 * the login panel's dark half — use `WorkSphereWordmark tone="dark"` there.
 */
export function WorkSphereLockup({ className }: { className?: string }) {
  return (
    <Image
      src="/worksphere-logo.png"
      alt="WorkSphere. Your Projects. Your Team. One Workspace."
      width={1200}
      height={236}
      className={cn("h-auto w-auto", className)}
      priority
    />
  );
}
