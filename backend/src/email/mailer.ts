/**
 * Email delivery (signup plan §7).
 *
 * The verification *flow* is complete — tokens, expiry, single use, the login
 * refusal — but **no email is sent yet**: this application ships with no SMTP
 * credentials and inventing one would be a lie dressed as a feature. So
 * delivery sits behind a one-method interface, and the default implementation
 * prints the activation link to the backend console. In development that is
 * genuinely useful (open the link from the terminal); in production it is a
 * visible reminder that a real provider must be wired before
 * `REQUIRE_EMAIL_VERIFICATION=1` can be honored end to end.
 *
 * Swapping implementations is a call to `setMailer()` at startup — the seam an
 * SMTP/Nodemailer implementation drops into later, without touching signup.
 */
export interface Mailer {
  /**
   * Deliver an activation link. `link` already contains the raw token — this
   * is the one place outside the recipient's inbox that it ever exists, which
   * is exactly why the default implementation prints it where an operator can
   * see it and nobody else can.
   */
  sendVerification(email: string, link: string): void;
}

/** The default "provider": write the link to the backend console. */
export const consoleMailer: Mailer = {
  sendVerification(email, link) {
    console.info(
      `[mailer] Email verification for ${email}\n` +
        `         open: ${link}\n` +
        `         (no SMTP configured — link printed to console only)`,
    );
  },
};

/**
 * The active mailer behind the exported `mailer` façade.
 *
 * Services import `mailer`, never this variable, so a test or a future boot
 * hook can call `setMailer()` and every caller switches at once.
 */
let active: Mailer = consoleMailer;

export function setMailer(next: Mailer): void {
  active = next;
}

/** Restore the console default — for tests and for a deliberate rollback. */
export function resetMailer(): void {
  active = consoleMailer;
}

/** What services use. Forwards to whichever mailer is currently active. */
export const mailer: Mailer = {
  sendVerification(email, link) {
    active.sendVerification(email, link);
  },
};
