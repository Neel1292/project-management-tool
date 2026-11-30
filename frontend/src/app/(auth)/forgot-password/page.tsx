import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { WorkSphereLockup } from "@/components/brand/WorkSphereLogo";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Reset your password",
  description:
    "Request reset instructions for your WorkSphere account password.",
};

export default function ForgotPasswordPage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-[12px] border border-border bg-surface p-8 shadow-[var(--shadow-sm)]">
        <WorkSphereLockup className="mb-6 h-8" />
        <h1 className="text-xl font-semibold text-text">Reset your password</h1>
        <p className="mt-1 text-sm text-text-muted">
          Enter your work email and we&apos;ll prepare reset instructions.
        </p>

        <ForgotPasswordForm />

        <Link href="/login" className="mt-4 inline-block text-sm text-primary">
          Back to sign in
        </Link>
      </div>
    </div>
  );
}
