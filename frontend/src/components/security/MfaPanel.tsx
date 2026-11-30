"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { securityService, type MfaStatus } from "@/lib/services/security";
import { formatRelative } from "@/lib/utils";
import { ShieldCheck, ShieldOff } from "lucide-react";

/**
 * Multi-factor enrolment and removal.
 *
 * ## The flow this component walks through
 *
 * ```
 *   [not enrolled]
 *        │  POST /security/mfa/enroll
 *        ▼
 *   show secret  ──► member adds it to their authenticator app
 *        │  POST /security/mfa/confirm  { code }
 *        ▼
 *   show recovery codes (shown exactly once)  ──► MFA on
 * ```
 *
 * ## Why the secret is typed rather than scanned
 * Rendering a QR code needs an encoder dependency and an external image service
 * (which would leak the secret to a third party). Every authenticator app accepts
 * manual entry, so we show the secret and the `otpauth://` URL for a QR of the
 * member's choosing. Adding a QR renderer is a self-contained change here.
 *
 * All verification happens on the server — this component never computes or
 * compares a code.
 */

type Stage = "idle" | "enrolling" | "recovery";

export function MfaPanel({ initial }: { initial: MfaStatus }) {
  const [status, setStatus] = useState(initial);
  const [stage, setStage] = useState<Stage>("idle");
  const [secret, setSecret] = useState("");
  const [provisioningUrl, setProvisioningUrl] = useState("");
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { flash } = useToast();

  async function refresh() {
    setStatus(await securityService.getMfaStatus());
  }

  async function startEnrolment() {
    setBusy(true);
    try {
      const started = await securityService.beginMfaEnrolment();
      setSecret(started.secret);
      setProvisioningUrl(started.provisioningUrl);
      setCode("");
      setStage("enrolling");
    } catch {
      flash("Could not start authenticator setup.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    const result = await securityService.confirmMfa(code.trim());
    setBusy(false);

    if ("error" in result) {
      flash(result.error, "error");
      return;
    }

    // These are shown once and never retrievable again — the API stores hashes.
    setCodes(result.recoveryCodes);
    setStage("recovery");
    await refresh();
  }

  async function turnOff() {
    setBusy(true);
    const result = await securityService.disableMfa(code.trim());
    setBusy(false);

    if ("error" in result) {
      flash(result.error, "error");
      return;
    }

    setCode("");
    setStage("idle");
    await refresh();
    flash("Two-factor authentication turned off.", "success");
  }

  function closeDialog() {
    setStage("idle");
    setSecret("");
    setProvisioningUrl("");
    setCode("");
  }

  function closeRecovery() {
    setCodes([]);
    setCode("");
    setStage("idle");
  }

  return (
    <div className="rounded-[8px] border border-border px-3 py-3">
      <div className="flex items-center gap-2">
        <ShieldCheck className="size-4 text-text-muted" />
        <span className="text-sm font-medium text-text">
          Two-factor authentication
        </span>
        <Badge tone={status.enabled ? "success" : "warning"} dot>
          {status.enabled ? "On" : "Off"}
        </Badge>
      </div>

      <p className="mt-1 text-xs text-text-muted">
        {status.enabled ? (
          <>
            Authenticator app
            {status.enrolledAt ? ` · enrolled ${formatRelative(status.enrolledAt)}` : ""}
            {status.recoveryCodesRemaining === 0
              ? " · no recovery codes left"
              : ` · ${status.recoveryCodesRemaining} recovery codes`}
          </>
        ) : status.policy === "required" ? (
          "Your organization requires two-factor authentication. Set up an authenticator app to sign in."
        ) : (
          "Protect your account with an authenticator app."
        )}
      </p>

      {status.enabled && status.lowOnCodes ? (
        <p className="mt-2 rounded-[6px] bg-warning/10 px-2 py-1 text-xs text-warning">
          Running low on recovery codes. Generate a new set before you run out.
        </p>
      ) : null}

      <div className="mt-3 flex gap-2">
        {status.enabled ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setCode("");
              setStage("enrolling");
            }}
          >
            <ShieldOff className="size-4" />
            Turn off
          </Button>
        ) : (
          <Button size="sm" variant="secondary" disabled={busy} onClick={startEnrolment}>
            Set up authenticator
          </Button>
        )}
      </div>

      {/* ---------------------------------------------- set up / turn off -- */}

      <Dialog
        open={stage === "enrolling"}
        onClose={closeDialog}
        title={status.enabled ? "Turn off two-factor" : "Set up an authenticator"}
        description={
          status.enabled
            ? "Enter a current code to confirm it is you."
            : "Add this secret to your authenticator app, then enter the code it shows."
        }
      >
        {!status.enabled ? (
          <div className="space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-text-muted">
              <li>Open any authenticator app (1Password, Google Authenticator…).</li>
              <li>Choose &ldquo;Add account&rdquo; and enter the key below.</li>
              <li>Enter the 6-digit code it generates.</li>
            </ol>

            <div>
              <p className="text-xs font-medium text-text-secondary">Setup key</p>
              <code className="mt-1 block break-all rounded-[6px] bg-surface-subtle px-3 py-2 font-mono text-sm tracking-widest text-text">
                {secret}
              </code>
              <button
                type="button"
                className="mt-1 text-xs font-medium text-primary hover:text-primary-hover"
                onClick={() => {
                  void navigator.clipboard?.writeText(secret);
                  flash("Setup key copied.", "info");
                }}
              >
                Copy setup key
              </button>
            </div>

            <p className="break-all text-[11px] text-text-subtle">
              {provisioningUrl}
            </p>
          </div>
        ) : null}

        <div className="mt-4">
          <Input
            label={status.enabled ? "Current code" : "Code from your app"}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="123456"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
          />
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={closeDialog}>
            Cancel
          </Button>
          <Button
            disabled={busy || !code.trim()}
            onClick={status.enabled ? turnOff : confirm}
          >
            {status.enabled ? "Turn off" : "Verify and enable"}
          </Button>
        </div>
      </Dialog>

      {/* ------------------------------------------------ recovery codes -- */}

      <Dialog
        open={stage === "recovery"}
        onClose={closeRecovery}
        title="Save your recovery codes"
        description="Each code works once. This is the only time they are shown."
      >
        <ul className="grid grid-cols-2 gap-2 rounded-[6px] bg-surface-subtle p-3 font-mono text-sm text-text">
          {codes.map((value) => (
            <li key={value}>{value}</li>
          ))}
        </ul>

        <div className="mt-4 flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              void navigator.clipboard?.writeText(codes.join("\n"));
              flash("Recovery codes copied.", "info");
            }}
          >
            Copy all
          </Button>
          <Button onClick={closeRecovery}>Done</Button>
        </div>
      </Dialog>
    </div>
  );
}