import { Card } from "@/components/ui/Card";
import { KeyRound } from "lucide-react";
import Link from "next/link";

/**
 * Dashboard entry point into the Common Secret Vault.
 *
 * Presentational only: it is handed a count and a link, so the dashboard page
 * can decide — once, server-side — whether the caller may see the vault at all
 * and fetch the count without ever rendering a card that leads to a 403.
 */
export function CommonVaultCard({ count }: { count: number }) {
  return (
    <Link
      href="/vault"
      className="block rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      <Card className="transition-colors hover:border-primary/40">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-9 items-center justify-center rounded-[6px] bg-surface-subtle">
            <KeyRound className="size-[18px] text-vault" strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-text">Common Vault</h3>
            <p className="mt-0.5 text-sm text-text-muted">
              {count === 0
                ? "No shared secrets yet."
                : `${count} shared ${count === 1 ? "secret" : "secrets"} for the whole workspace.`}
            </p>
            <p className="mt-2 text-xs font-medium text-primary">
              Open the vault →
            </p>
          </div>
        </div>
      </Card>
    </Link>
  );
}
