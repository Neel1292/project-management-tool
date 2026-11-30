import { WorkSphereLockup } from "@/components/brand/WorkSphereLogo";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy policy",
  description:
    "How WorkSphere collects, uses, and protects the information you store in your workspace.",
};

/**
 * Static legal page.
 *
 * Kept in `(auth)`-free root scope so it is publicly reachable signed-out and
 * shares the root layout's metadata template. Content mirrors what the product
 * actually does (see docs/ARCHITECTURE.md): data lives in the workspace store,
 * secrets are encrypted at rest, and no analytics or advertising trackers run.
 */
export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-canvas">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-6">
          <Link href="/dashboard">
            <WorkSphereLockup className="h-7" />
          </Link>
          <Link href="/terms" className="text-sm text-primary">
            Terms &amp; conditions
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-12">
        <h1 className="text-2xl font-semibold text-text">Privacy policy</h1>
        <p className="mt-1 text-sm text-text-muted">Last updated October 27, 2026</p>

        <div className="mt-8 space-y-8 text-sm leading-relaxed text-text-secondary">
          <section>
            <h2 className="text-base font-semibold text-text">
              Information we store
            </h2>
            <p className="mt-2">
              WorkSphere stores the account details you provide (name and work
              email), the projects, tasks, documents, and announcements your
              workspace creates, and the secrets you choose to save in the
              vault. We store authentication metadata such as login times and
              multi-factor settings to keep your account secure.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">
              How we use it
            </h2>
            <p className="mt-2">
              Your information runs the product: it shows your dashboard,
              enforces who can see which project, and records an audit trail of
              security-relevant changes. We do not sell your data, do not use it
              for advertising, and do not run third-party analytics or tracking
              pixels on this site.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">
              Secrets and encryption
            </h2>
            <p className="mt-2">
              Vault entries are encrypted at rest and access to them is
              permission-checked on every request; revealing a secret is
              recorded in the audit log. Avoid storing secrets you are not
              authorized to share with your workspace administrators.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">
              Sharing and access
            </h2>
            <p className="mt-2">
              Your data is visible to members of your workspace according to
              their role. Workspace administrators can manage membership and
              roles. We disclose information only when required by law.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">
              Retention and deletion
            </h2>
            <p className="mt-2">
              Workspace data is retained while your workspace is active.
              Contact your workspace administrator to delete projects, files,
              or your account.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-text">Contact</h2>
            <p className="mt-2">
              Questions about this policy go to your workspace administrator.
              See also our{" "}
              <Link href="/terms" className="text-primary hover:underline">
                terms and conditions
              </Link>
              .
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
