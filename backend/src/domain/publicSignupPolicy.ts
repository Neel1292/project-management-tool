import type { AccountType } from "@frontend/lib/types";
import { forbidden } from "../http/errors";

/**
 * Public organization signup cannot assign tenant-unscoped administrator roles
 * in production. Until organization-level isolation is implemented across
 * every repository and permission check, fail closed at the signup boundary.
 */
export function assertPublicSignupAllowed(nodeEnv: string, accountType: AccountType): void {
  if (nodeEnv === "production" && accountType === "organization") {
    throw forbidden(
      "Public organization registration is temporarily unavailable. " +
      "Contact an administrator for onboarding.",
    );
  }
}
