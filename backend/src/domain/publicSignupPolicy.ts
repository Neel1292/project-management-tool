import { forbidden } from "../http/errors";

/**
 * The current permission matrix and project repositories are not yet scoped
 * by organization. Any publicly registered user (even with the "member" role)
 * could be evaluated against global permissions and existing projects.
 *
 * Disable self-service signup only in production until complete tenant
 * isolation and approved organization onboarding are in place.
 */
export function assertPublicSignupAllowed(nodeEnv: string): void {
  if (nodeEnv === "production") {
    throw forbidden(
      "Public registration is temporarily unavailable. " +
      "Contact an administrator for onboarding.",
    );
  }
}
