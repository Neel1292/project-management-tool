import { WorkSphereLockup } from "@/components/brand/WorkSphereLogo";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms & conditions",
  description:
    "The terms that apply when you use WorkSphere, including acceptable use and account responsibilities.",
};

/** Static legal page — see privacy/page.tsx for scope and rationale. */
export default function TermsPage() {
  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-6">
          <Link href="/dashboard">
            <WorkSphereLockup className="h-7" />
          </Link>
          <Link href="/privacy" className="text-sm text-primary">
            Privacy policy
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-12">
        <h1 className="text-2xl font-semibold text-text">
          Terms &amp; conditions
        </h1>
        <p className="mt-1 text-sm text-text-muted">Last updated October 27, 2026</p>

        <div className="mt-8 space-y-8 text-sm leading-relaxed text-text-secondary">
          <section>
            <h2 className="text-base font-semibold text-text">
              Acceptance of terms
            </h2>
            <p className="mt-2">
              By signing in to or using WorkSphere you agree to these terms. If
              you use WorkSphere on behalf of an organization, you confirm you
              have authority to bind that organization.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">
              Your account
            </h2>
            <p className="mt-2">
              You are responsible for the accuracy of your account details and
              for keeping your password and multi-factor authentication secure.
              Notify your workspace administrator promptly if you suspect
              unauthorized access.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">
              Acceptable use
            </h2>
            <p className="mt-2">
              Use WorkSphere only for lawful work-related purposes. Do not
              attempt to bypass access controls, probe the service, store
              material you lack rights to share, or interfere with other
              workspaces.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">
              Your content
            </h2>
            <p className="mt-2">
              You keep ownership of the projects, documents, and secrets you
              create. You grant your workspace members the access needed to
              collaborate on that content within the product.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">
              Availability
            </h2>
            <p className="mt-2">
              The product is provided as available. Features may change, and we
              may suspend access for maintenance or to address security issues.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">
              Limitation of liability
            </h2>
            <p className="mt-2">
              To the extent permitted by law, WorkSphere is provided without
              warranties of any kind, and we are not liable for indirect or
              consequential damages arising from your use of the service.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">Contact</h2>
            <p className="mt-2">
              Questions about these terms go to your workspace administrator.
              See also our{" "}
              <Link href="/privacy" className="text-primary hover:underline">
                privacy policy
              </Link>
              .
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
