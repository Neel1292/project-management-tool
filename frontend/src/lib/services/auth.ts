import {
  api,
  attempt,
  completeMfa,
  ensureSession,
  resendVerification,
  signIn,
  signOut,
  signUp,
  verifyEmail,
  type LoginResult,
  type SessionInfo,
  type SignUpInput,
  type SignUpResult,
} from "@/lib/api/http";
import type { PermissionAction, User } from "@/lib/types";

/**
 * Session and identity.
 *
 * `can()` mirrors the map the API returns on login. It is cached for the life of
 * the page because it only changes when the caller's role does, and every
 * affordance in the UI asks for it on render.
 *
 * Since Phase 22 sign-in is two-step. `signIn` returns a discriminated result:
 * either a finished session, or a challenge the caller passes to `completeMfa`.
 */

let permissionCache: Record<PermissionAction, boolean> | null = null;

export async function currentUser(): Promise<User> {
  await ensureSession();
  const { user } = await api.get<{ user: User }>("/auth/me");
  return user;
}

/** Organization-level permission check. Backend is the enforcement point. */
export async function can(action: PermissionAction): Promise<boolean> {
  if (!permissionCache) {
    await ensureSession();
    permissionCache = await api.get<Record<PermissionAction, boolean>>("/auth/permissions");
  }
  return permissionCache[action] ?? false;
}

/**
 * Invalidates the cached permission map.
 *
 * Call after anything that can change the caller's own permissions (a role
 * change, or signing in as someone else) so affordances re-render against the new
 * truth instead of a stale snapshot.
 */
export function forgetPermissions(): void {
  permissionCache = null;
}

/** Seeds the cache from a login response, avoiding an extra round trip. */
function rememberPermissions(permissions: Record<string, boolean>): void {
  permissionCache = permissions as Record<PermissionAction, boolean>;
}

export const authService = {
  getCurrentUser: currentUser,
  can,
  forgetPermissions,

  /**
   * Step 1. Returns either a signed-in session or `{ mfaRequired: true }` with a
   * challenge token.
   */
  async signIn(email: string, password: string): Promise<LoginResult> {
    const result = await signIn(email, password);
    if (!result.mfaRequired) rememberPermissions(result.permissions);
    return result;
  },

  /** Step 2. Turns a challenge into a real session. */
  async completeMfa(challengeToken: string, code: string) {
    const result = await completeMfa(challengeToken, code);
    rememberPermissions(result.permissions);
    return result;
  },

  /**
   * Creates an account. Returns `verification_pending` and issues **no**
   * session — the transport clears any existing token so the new account
   * cannot act before verifying and signing in.
   */
  signUp: (input: SignUpInput): Promise<SignUpResult> => signUp(input),

  /**
   * Opens an activation link. Also issues no session: the account becomes
   * verified server-side, then the member signs in normally.
   */
  verifyEmail: (token: string) => verifyEmail(token),

  /**
   * Requests a new activation link. The server answers identically whether
   * or not the address exists — UI copy must never promise otherwise.
   */
  resendVerification: (email: string) => resendVerification(email),

  async signOut(): Promise<void> {
    await signOut();
    forgetPermissions();
  },

  /**
   * Self-service profile edit (name, sign-in email, department).
   *
   * Returns the updated user so the caller can re-render the card — including
   * recomputed avatar initials — without a second fetch. The API answers with
   * the real reason on failure (409 for an owned address, 400 for a malformed
   * one), which the caller shows as an error toast.
   */
  updateProfile: (patch: {
    name?: string;
    email?: string;
    department?: string;
    avatarUrl?: string;
  }) => attempt(() => api.patch<User>("/auth/me", patch)),
};

export type { LoginResult, SessionInfo };