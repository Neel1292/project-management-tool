import { VerifyEmailPanel } from "@/components/auth/VerifyEmailPanel";
import { WorkSphereLockup } from "@/components/brand/WorkSphereLogo";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Verify your email",
  description:
    "Confirm your email address to activate your WorkSphere account.",
};

/**
 * Activation-link landing page (`/verify-email?token=…`, plan §9 row 2).
 *
 * The token is read here, on the server, and handed to the client panel as a
 * plain prop — same reason as the signup-verify page: no `useSearchParams`,
 * no Suspense boundary. The token is never echoed into `metadata` or any other
 * server-rendered output; it exists only in the URL the mailer produced and
 * the request the panel makes.
 */
export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : undefined;

  return (
    <div className="flex min-h-screen items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-[12px] border border-border bg-surface p-8 shadow-[var(--shadow-sm)]">
        <WorkSphereLockup className="mb-6 h-8" />

        {/* No shell-level "Back to sign in" here: the panel offers one in
            every terminal state, and two identically named links would be a
            duplicate accessible name. */}
        <VerifyEmailPanel token={token} />
      </div>
    </div>
  );
}
