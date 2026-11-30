/** Validate browser origins before opening a production HTTP listener. */
export function validateProductionOrigins(
  nodeEnv: string,
  appUrl: string,
  corsOrigins: readonly string[],
): void {
  if (nodeEnv !== "production") return;

  function httpsOrigin(value: string, key: string): string {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error(`${key} must be a valid HTTPS origin in production.`);
    }
    if (
      parsed.protocol !== "https:" ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash ||
      parsed.origin !== value ||
      parsed.hostname === "localhost" ||
      parsed.hostname.endsWith(".localhost") ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "0.0.0.0" ||
      parsed.hostname === "::1"
    ) {
      throw new Error(`${key} must be a public HTTPS origin without a path or credentials.`);
    }
    return parsed.origin;
  }

  const origin = httpsOrigin(appUrl, "APP_URL");
  if (corsOrigins.length === 0) {
    throw new Error("CORS_ORIGINS must include APP_URL in production.");
  }
  const allowed = new Set(corsOrigins.map((value, index) =>
    httpsOrigin(value, `CORS_ORIGINS[${index}]`),
  ));
  if (!allowed.has(origin)) {
    throw new Error("CORS_ORIGINS must include the APP_URL origin in production.");
  }
}
