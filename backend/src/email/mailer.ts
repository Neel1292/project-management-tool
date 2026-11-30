/**
 * Verification mail delivery. The development console adapter intentionally
 * prints activation URLs, so it must never be selected in production.
 *
 * Production uses Resend's transactional Email API with Node's native fetch.
 * No third-party SDK or new runtime dependency is required.
 */
export interface Mailer {
  sendVerification(email: string, link: string): Promise<void> | void;
}

export const consoleMailer: Mailer = {
  sendVerification(email, link) {
    console.info(
      `[mailer] Development verification for ${email}\n` +
      `         open: ${link}\n` +
      "         (development-only console delivery)",
    );
  },
};

export interface ResendSettings {
  apiKey: string;
  from: string;
  fetchImpl?: typeof fetch;
}

export function createResendMailer(settings: ResendSettings): Mailer {
  const { apiKey, from, fetchImpl = fetch } = settings;
  if (!apiKey.trim() || !from.trim()) {
    throw new Error("Resend email delivery requires RESEND_API_KEY and RESEND_FROM_EMAIL.");
  }
  return {
    async sendVerification(email, link) {
      // Email and URLs are untrusted strings; JSON encoding and HTML escaping
      // ensure they are not interpreted as markup by the email recipient.
      const safeLink = link.replace(/&/g, "&amp;").replace(/"/g, "&quot;")
        .replace(/</g, "&lt;").replace(/>/g, "&gt;");
      let response: Response;
      try {
        response = await fetchImpl("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: [email],
            subject: "Verify your WorkSphere email address",
            html: `<p>Confirm your WorkSphere email address to activate your account.</p><p><a href="${safeLink}">Verify email address</a></p><p>This link expires in 24 hours. If you did not request it, ignore this message.</p>`,
          }),
          signal: AbortSignal.timeout(8_000),
        });
      } catch {
        // Never print API keys or activation links into production logs.
        throw new Error("Verification email service is temporarily unavailable.");
      }
      if (!response.ok) {
        throw new Error(`Verification email service rejected the delivery (HTTP ${response.status}).`);
      }
    },
  };
}

let active: Mailer = consoleMailer;

export function setMailer(next: Mailer): void {
  active = next;
}

export function resetMailer(): void {
  active = consoleMailer;
}

/**
 * Called at process startup, before accepting requests. Production fails
 * closed rather than logging working activation links or trapping new users
 * in a permanently unverified state.
 */
export function configureMailerForEnvironment(
  nodeEnv: string,
  settings: Pick<ResendSettings, "apiKey" | "from">,
): void {
  const apiKey = settings.apiKey.trim();
  const from = settings.from.trim();
  if (apiKey && from) {
    setMailer(createResendMailer({ apiKey, from }));
    return;
  }
  if (nodeEnv === "production") {
    throw new Error(
      "Production email delivery is not configured. Set RESEND_API_KEY and RESEND_FROM_EMAIL.",
    );
  }
  setMailer(consoleMailer);
}

/** Services use one façade; tests may install a synchronous spy. */
export const mailer: Mailer = {
  async sendVerification(email, link) {
    await active.sendVerification(email, link);
  },
};
