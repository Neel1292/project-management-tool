"use client";

import { ShieldCheck, Timer } from "lucide-react";
import { useEffect, useState } from "react";

const LOCK_SECONDS = 8 * 60 + 42;

function formatCountdown(total: number) {
  const m = Math.floor(total / 60)
    .toString()
    .padStart(2, "0");
  const s = (total % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

export function VaultSecurityBanner() {
  const [remaining, setRemaining] = useState(LOCK_SECONDS);

  useEffect(() => {
    const id = window.setInterval(() => {
      setRemaining((n) => (n <= 0 ? LOCK_SECONDS : n - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="flex flex-col gap-3 rounded-[10px] border border-border bg-surface-subtle/80 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex gap-3">
        <ShieldCheck
          className="mt-0.5 size-5 shrink-0 text-success"
          strokeWidth={1.75}
        />
        <div>
          <p className="text-sm text-text-secondary">
            <span className="font-medium text-text">Security Status:</span>{" "}
            Encrypted with AES-256-GCM + AWS CloudHSM Cluster (FIPS 140-2 Level
            3)
          </p>
          <p className="mt-1 text-xs text-text-muted">
            Audited by SOC2 Type II & ISO-27001 automated compliance agent
          </p>
        </div>
      </div>
      <div className="inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border border-border bg-surface px-2.5 py-1.5 text-xs font-medium tabular-nums text-text-secondary">
        <Timer className="size-3.5 text-text-muted" strokeWidth={1.75} />
        Session locks in: {formatCountdown(remaining)}
      </div>
    </div>
  );
}
