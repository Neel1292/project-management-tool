import { LoginForm } from "@/components/auth/LoginForm";
import { WorkSphereLockup, WorkSphereMark } from "@/components/brand/WorkSphereLogo";
import { Button } from "@/components/ui/Button";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sign in",
  description:
    "Sign in to WorkSphere to manage projects, tasks, documents, and team collaboration in one workspace.",
};

/**
 * Sign-in shell.
 *
 * Reads `?verified=1` (set by the activation redirect, plan §9 row 2) as a
 * promise per the app-router contract and passes a plain boolean down — the
 * client form never touches `useSearchParams`, which would require wrapping
 * the whole page in a Suspense boundary.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const verified = params.verified === "1";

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
            Run every project from one professional workspace.
          </h1>
          <p className="text-sm leading-relaxed text-white/70">
            WorkSphere brings dashboards, boards, vault, documents, and team
            collaboration together for Project Managers, Team Leads, and delivery
            teams.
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

          <LoginForm verified={verified} />

          <div className="my-6 flex items-center gap-3 text-xs text-text-muted">
            <div className="h-px flex-1 bg-border" />
            Or continue with
            <div className="h-px flex-1 bg-border" />
          </div>

          <Button type="button" variant="secondary" className="w-full" disabled>
            Continue with Okta SSO
          </Button>
          <p className="mt-2 text-center text-[11px] text-text-muted">
            SSO is not available yet. Sign in with your email and password.
          </p>
        </div>
      </section>
    </div>
  );
}
