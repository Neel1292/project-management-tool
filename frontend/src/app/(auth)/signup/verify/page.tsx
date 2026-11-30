import { CheckEmailPanel } from "@/components/auth/CheckEmailPanel";
import { WorkSphereLockup } from "@/components/brand/WorkSphereLogo";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Check your email",
  description:
    "Open the activation link we emailed you to activate your WorkSphere account.",
};

/**
 * Post-signup holding screen (`/signup/verify?email=…`, plan §9 row 1).
 *
 * Server component: it reads `searchParams` as a promise (app-router contract)
 * and passes the plain value down, so the client panel never needs
 * `useSearchParams` — which would force a Suspense boundary around the page.
 * The address arrives only to prefill and name the resend target; nothing
 * sensitive is derived from it here.
 */
export default async function SignupVerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const email = typeof params.email === "string" ? params.email : undefined;

  return (
    <div className="flex min-h-screen items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-[12px] border border-border bg-surface p-8 shadow-[var(--shadow-sm)]">
        <WorkSphereLockup className="mb-6 h-8" />

        <CheckEmailPanel email={email} />

        <Link
          href="/login"
          className="mt-6 inline-block text-sm font-medium text-primary hover:text-primary-hover"
        >
          Back to sign in
        </Link>
      </div>
    </div>
  );
}
