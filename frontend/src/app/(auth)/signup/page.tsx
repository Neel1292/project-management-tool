import { SignupForm } from "@/components/auth/SignupForm";
import { WorkSphereLockup, WorkSphereMark } from "@/components/brand/WorkSphereLogo";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Create account",
  description:
    "Create a WorkSphere account — set up a personal workspace or invite your team to a shared one.",
};

/**
 * `/signup` — the account-creation shell.
 *
 * A server component that mirrors the login page: the brand panel does not
 * depend on anything interactive, so only `SignupForm` needs the browser. The
 * matching "Already have an account? Log in" link lives inside the form, where
 * someone who meant to sign in will actually see it.
 */
export default function SignupPage() {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <section className="relative hidden overflow-hidden bg-[#0F172A] px-12 py-16 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="relative">
          <div className="flex items-center gap-3">
            <WorkSphereMark className="size-10" />
            <div>
              <div className="text-lg font-semibold tracking-tight">WorkSphere</div>
              <div className="text-sm text-white/70">
                Your Projects. Your Team. One Workspace
              </div>
            </div>
          </div>
        </div>
        <div className="relative max-w-md space-y-4">
          <h1 className="text-3xl font-semibold tracking-tight leading-tight">
            One workspace for every project your team runs.
          </h1>
          <p className="text-sm leading-relaxed text-white/70">
            Start on your own or bring your whole organization. Dashboards,
            boards, vault, documents, and team collaboration — ready from the
            first sign-in.
          </p>
        </div>
        <p className="relative text-xs text-white/50">
          Enterprise-ready · Permission-aware · Integration-ready
        </p>
      </section>

      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md">
          <div className="mb-8 lg:hidden">
            <WorkSphereLockup className="h-10" />
          </div>

          <SignupForm />
        </div>
      </section>
    </div>
  );
}
