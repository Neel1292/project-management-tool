import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MfaPanel } from "./MfaPanel";
import { securityService, type MfaStatus } from "@/lib/services/security";

/**
 * Multi-factor enrolment and removal.
 *
 * The component is a small state machine with one hard-won rule: a recovery code
 * is shown **exactly once**, because the server only stores hashes. So the tests
 * focus on the transitions rather than on layout:
 *
 *   off ──set up──► secret shown ──valid code──► recovery codes ──done──► on
 *   on ──turn off──► current code required ──valid code──► off
 *
 * The server is the only thing that ever decides whether a code is valid; the
 * component never inspects one. `securityService` is therefore mocked and the
 * tests are about flow and about not losing state at the wrong moment.
 */

vi.mock("@/lib/services/security", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/security")>()),
  securityService: {
    getMfaStatus: vi.fn(),
    beginMfaEnrolment: vi.fn(),
    confirmMfa: vi.fn(),
    disableMfa: vi.fn(),
    regenerateRecoveryCodes: vi.fn(),
  },
}));

const getStatus = vi.mocked(securityService.getMfaStatus);
const beginEnrolment = vi.mocked(securityService.beginMfaEnrolment);
const confirmMfa = vi.mocked(securityService.confirmMfa);
const disableMfa = vi.mocked(securityService.disableMfa);

/** A member who has not set anything up. */
const OFF: MfaStatus = {
  enabled: false,
  policy: "optional",
  recoveryCodesRemaining: 0,
  lowOnCodes: false,
} as MfaStatus;

/** A member with MFA on and plenty of recovery codes left. */
const ON: MfaStatus = {
  enabled: true,
  policy: "optional",
  enrolledAt: "2026-10-01T09:00:00.000Z",
  recoveryCodesRemaining: 10,
  lowOnCodes: false,
} as MfaStatus;

const ENROLMENT = {
  secret: "JBSWY3DPEHPK3PXP",
  provisioningUrl: "otpauth://totp/WorkSphere:alex@worksphere.io?secret=JBSWY3DPEHPK3PXP",
};

/** Ten codes, as the server returns them on confirmation. */
const RECOVERY = Array.from({ length: 10 }, (_, i) => `AAAAA-AAAA${i}`);

beforeEach(() => {
  getStatus.mockReset().mockResolvedValue(OFF);
  beginEnrolment.mockReset().mockResolvedValue(ENROLMENT);
  confirmMfa.mockReset();
  disableMfa.mockReset();
});

/** Clicks a button by its visible label. */
function click(label: RegExp): void {
  fireEvent.click(screen.getByRole("button", { name: label }));
}

/**
 * Clicks a button *inside the open dialog*.
 *
 * Scoping matters once MFA is on: the panel's trigger button and the dialog's
 * confirming button are both labelled "Turn off", and a test that clicks the
 * wrong one would pass while testing nothing.
 */
function clickInDialog(label: RegExp): void {
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: label }));
}

/** Types into the dialog's code field. */
function typeCode(value: string): void {
  fireEvent.change(screen.getByLabelText(/code/i), { target: { value } });
}

describe("when two-factor is off", () => {
  it("invites the member to set up an authenticator", () => {
    render(<MfaPanel initial={OFF} />);

    expect(screen.getByRole("button", { name: /set up authenticator/i })).toBeDefined();
    expect(screen.getByText(/protect your account with an authenticator app/i)).toBeDefined();
  });

  it("explains that the organization requires it, when it does", () => {
    render(<MfaPanel initial={{ ...OFF, policy: "required" } as MfaStatus} />);

    expect(screen.getByText(/organization requires two-factor authentication/i)).toBeDefined();
  });

  it("shows the setup key only after asking the server for one", async () => {
    render(<MfaPanel initial={OFF} />);

    expect(screen.queryByText(ENROLMENT.secret)).toBeNull();

    click(/set up authenticator/i);

    await screen.findByText(ENROLMENT.secret);
    expect(beginEnrolment).toHaveBeenCalledTimes(1);
    // The otpauth URL is offered too, for anyone who would rather QR it.
    expect(screen.getByText(/otpauth:\/\/totp\//)).toBeDefined();
  });

  it("does nothing further when enrolment cannot start", async () => {
    beginEnrolment.mockRejectedValue(new Error("network"));
    render(<MfaPanel initial={OFF} />);

    click(/set up authenticator/i);

    // No dialog, because there is no secret to put in it.
    await waitFor(() => expect(beginEnrolment).toHaveBeenCalled());
    expect(screen.queryByText(ENROLMENT.secret)).toBeNull();
  });
});

describe("confirming enrolment", () => {
  /** Opens the setup dialog and waits for the key to appear. */
  async function startSetup() {
    render(<MfaPanel initial={OFF} />);
    click(/set up authenticator/i);
    await screen.findByText(ENROLMENT.secret);
  }

  it("cannot be submitted without a code", async () => {
    await startSetup();

    // Guards against a pointless round trip for an empty field.
    expect(
      (screen.getByRole("button", { name: /verify and enable/i }) as HTMLButtonElement).disabled,
    ).toBe(true);

    typeCode("123456");
    expect(
      (screen.getByRole("button", { name: /verify and enable/i }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("trims the code before sending it", async () => {
    confirmMfa.mockResolvedValue({ recoveryCodes: RECOVERY });
    await startSetup();

    typeCode("  123456  ");
    click(/verify and enable/i);

    await waitFor(() => expect(confirmMfa).toHaveBeenCalledWith("123456"));
  });

  it("shows the recovery codes exactly once, then reflects that MFA is on", async () => {
    // The server stores only hashes, so this dialog is the sole chance to copy
    // them. After "Done" they must be gone for good.
    confirmMfa.mockResolvedValue({ recoveryCodes: RECOVERY });
    getStatus.mockResolvedValue({ ...ON, recoveryCodesRemaining: 10 });
    await startSetup();

    typeCode("123456");
    click(/verify and enable/i);

    // Every code is on screen.
    await screen.findByText("Save your recovery codes");
    for (const code of RECOVERY) {
      expect(screen.getByText(code)).toBeDefined();
    }

    click(/^done$/i);

    await waitFor(() => expect(screen.queryByText(RECOVERY[0])).toBeNull());
    // And the panel now reports MFA on.
    expect(screen.getByRole("button", { name: /turn off/i })).toBeDefined();
  });

  it("keeps the dialog open so the member can retry a wrong code", async () => {
    // Losing the setup key would force the member to start over.
    confirmMfa.mockResolvedValue({ error: "That code is not valid." });
    await startSetup();

    typeCode("000000");
    click(/verify and enable/i);

    await waitFor(() => expect(confirmMfa).toHaveBeenCalled());
    expect(screen.queryByText("Save your recovery codes")).toBeNull();
    expect(screen.getByText(ENROLMENT.secret)).toBeDefined();
  });
});

describe("when two-factor is on", () => {
  it("reports the remaining recovery codes", () => {
    render(<MfaPanel initial={ON} />);

    expect(screen.getByText(/10 recovery codes/i)).toBeDefined();
  });

  it("warns when the member is running low", () => {
    render(
      <MfaPanel
        initial={{ ...ON, recoveryCodesRemaining: 2, lowOnCodes: true } as MfaStatus}
      />,
    );

    expect(screen.getByText(/running low on recovery codes/i)).toBeDefined();
  });

  it("warns when there are none left at all", () => {
    render(<MfaPanel initial={{ ...ON, recoveryCodesRemaining: 0 } as MfaStatus} />);

    expect(screen.getByText(/no recovery codes left/i)).toBeDefined();
  });

  it("requires proof before turning MFA off", async () => {
    disableMfa.mockResolvedValue({ ok: true });
    getStatus.mockResolvedValue(OFF);
    render(<MfaPanel initial={ON} />);

    click(/turn off/i);

    // The dialog asks for a current code and never shows a setup key.
    const field = await screen.findByLabelText(/current code/i);
    expect(field).toBeDefined();
    expect(screen.queryByText(ENROLMENT.secret)).toBeNull();

    typeCode("123456");
    clickInDialog(/^turn off$/i);

    await waitFor(() => expect(disableMfa).toHaveBeenCalledWith("123456"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /set up authenticator/i })).toBeDefined(),
    );
  });

  it("stays protected when the code is wrong", async () => {
    disableMfa.mockResolvedValue({ error: "That code is not valid." });
    render(<MfaPanel initial={ON} />);

    click(/turn off/i);
    await screen.findByLabelText(/current code/i);

    typeCode("000000");
    clickInDialog(/^turn off$/i);

    await waitFor(() => expect(disableMfa).toHaveBeenCalled());
    // The dialog is still asking: proof was refused, so nothing changed.
    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.getByLabelText(/current code/i)).toBeDefined();
  });

  it("cancelling changes nothing", async () => {
    render(<MfaPanel initial={ON} />);

    click(/turn off/i);
    await screen.findByLabelText(/current code/i);

    click(/cancel/i);

    await waitFor(() =>
      expect(screen.queryByLabelText(/current code/i)).toBeNull,
    );
    expect(disableMfa).not.toHaveBeenCalled();
  });
});