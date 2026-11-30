"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ScrollText, Shield } from "lucide-react";
import Link from "next/link";

/**
 * Organization settings hub.
 *
 * The API exposes no organization profile (no org name or domain to edit), so
 * this page is an honest index of the workspace-level surfaces that do exist —
 * roles, audit, and security — rather than a form whose Save button goes
 * nowhere.
 */
export function OrgSettingsView() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-text">
          Organization settings
        </h1>
        <p className="mt-1 text-sm text-text-muted">
          Roles, security policy, and audit history for this workspace.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link href="/settings/roles">
          <Badge tone="neutral">Roles &amp; permissions</Badge>
        </Link>
        <Link href="/team">
          <Badge tone="neutral">Users</Badge>
        </Link>
        <Link href="/settings/audit">
          <Badge tone="neutral">Audit logs</Badge>
        </Link>
        <Link href="/settings/security">
          <Badge tone="neutral">Security</Badge>
        </Link>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Card className="flex flex-col justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="inline-flex size-10 items-center justify-center rounded-[8px] border border-border bg-surface-subtle">
              <Shield className="size-5 text-text" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-text">
                Roles &amp; permissions
              </h2>
              <p className="mt-0.5 text-sm text-text-muted">
                Edit role templates and grants.
              </p>
            </div>
          </div>
          <Link href="/settings/roles">
            <Button variant="secondary" className="w-full">
              Open matrix
            </Button>
          </Link>
        </Card>

        <Card className="flex flex-col justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="inline-flex size-10 items-center justify-center rounded-[8px] border border-border bg-surface-subtle">
              <ScrollText className="size-5 text-text" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-text">Audit logs</h2>
              <p className="mt-0.5 text-sm text-text-muted">
                Review vault and permission activity.
              </p>
            </div>
          </div>
          <Link href="/settings/audit">
            <Button variant="secondary" className="w-full">
              Open logs
            </Button>
          </Link>
        </Card>

        <Card className="flex flex-col justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="inline-flex size-10 items-center justify-center rounded-[8px] border border-border bg-surface-subtle">
              <Shield className="size-5 text-vault" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-text">Security</h2>
              <p className="mt-0.5 text-sm text-text-muted">
                MFA, sessions, SSO, and vault safeguards.
              </p>
            </div>
          </div>
          <Link href="/settings/security">
            <Button variant="secondary" className="w-full">
              Open security
            </Button>
          </Link>
        </Card>
      </div>
    </div>
  );
}
