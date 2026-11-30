import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { WorkSphereLockup } from "@/components/brand/WorkSphereLogo";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Choose a new password",
  description: "Set a new password for your WorkSphere account.",
};

export default function ResetPasswordPage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-[12px] border border-border bg-surface p-8 shadow-[var(--shadow-sm)]">
        <WorkSphereLockup className="mb-6 h-8" />
        <h1 className="text-xl font-semibold text-text">Choose a new password</h1>
        <p className="mt-1 text-sm text-text-muted">
          Use at least 12 characters with a mix of letters and numbers.
        </p>

        <ResetPasswordForm />

        <Link href="/login" className="mt-4 inline-block text-sm text-primary">
          Back to sign in
        </Link>
      </div>
    </div>
  );
}
