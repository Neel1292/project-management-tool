/**
 * Security invariants for production runtime configuration.
 *
 * Demo fixture passwords must not be provisioned on production servers, even
 * though automatic fixture seeding is independently blocked. This prevents
 * accidental reintroduction of known passwords in future seed paths.
 */
export function validateProductionFixtureCredentials(
  nodeEnv: string,
  seedPassword: string,
): void {
  if (nodeEnv === "production" && seedPassword.trim().length > 0) {
    throw new Error(
      "SEED_PASSWORD must be unset in production. Demo credentials are forbidden.",
    );
  }
}
