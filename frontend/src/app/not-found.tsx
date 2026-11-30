import { WorkSphereLockup } from "@/components/brand/WorkSphereLogo";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Page not found",
  description: "The page you requested does not exist on WorkSphere.",
  robots: { index: false },
};

/**
 * 404 for the whole app.
 *
 * Sits at the root (not inside `(auth)` or `(dashboard)`) so it applies to
 * unknown auth URLs and unknown workspace URLs alike, and renders without a
 * sidebar because none of those layouts wrap it.
 */
export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-6 py-12 text-center">
      <WorkSphereLockup className="mb-8 h-9" />

      <p className="text-sm font-medium text-primary">404</p>
      <h1 className="mt-2 text-2xl font-semibold text-text">
        This page could not be found
      </h1>
      <p className="mt-2 max-w-md text-sm text-text-muted">
        The address may be wrong, or the page may have moved. Check the link,
        or head back to your dashboard.
      </p>

      {/*
        Links, not <Button> inside <Link>: a button nested in an anchor is
        invalid HTML (interactive content inside interactive content) and some
        browsers drop the click. These mirror Button's primary/secondary
        appearance while staying ordinary anchors.
      */}
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/dashboard"
          className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-[6px] bg-primary px-4 text-sm font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] transition-colors hover:bg-primary-hover active:bg-primary-active"
        >
          Go to dashboard
        </Link>
        <Link
          href="/projects"
          className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-text transition-colors hover:bg-surface-subtle"
        >
          Browse projects
        </Link>
      </div>
    </div>
  );
}
