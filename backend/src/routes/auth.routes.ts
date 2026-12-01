import { Router } from "express";

import type { User } from "@frontend/lib/types";
import { config } from "../config";
import { ACCOUNT_TYPES, SENIOR_ORG_ROLES } from "../domain/enums";
import { badRequest, forbidden, notFound } from "../http/errors";
import { actorOf, userOf } from "../http/context";
import { asyncHandler, requireAuth } from "../http/middleware";
import { keyBy, rateLimit, RULES } from "../http/rateLimit";
import {
  body,
  LIMITS,
  optionalBoolean,
  optionalEmail,
  optionalEnum,
  optionalString,
  requireEmail,
  requireEnum,
  requireString,
} from "../http/validate";
import { COLLECTIONS } from "../database/collections";
import { findAll } from "../database/repositories/repo";
import * as usersRepo from "../database/repositories/users";
import * as auth from "../services/auth";
import * as mfa from "../services/mfa";
import * as users from "../services/users";
import { listSelectableOrganizations, selectActiveOrganization } from "../services/organizationSelection";

/**
 * Authentication.
 *
 * Tokens are opaque bearer strings; only their SHA-256 digest is stored, so a
 * dump of the datastore cannot be replayed as a live session. Login responses
 * also carry the caller's permission map so the client can render affordances
 * without a second round trip.
 *
 * ## Why the limiters come first in each chain
 *
 * Every route that guesses at a secret is rate limited *before* it reads the
 * request body, so a rejected attempt costs almost nothing. `countRejected`
 * means a **failed** attempt still consumes budget — which is the entire point:
 * an attacker who keeps guessing wrong is exactly the case being defended
 * against.
 *
 * Handlers are `async` and `await` their service calls — every service
 * function is async since Phase 6 (the datastore is MongoDB). They already run
 * inside `asyncHandler`, so a rejection still reaches the error pipeline.
 */

export const authRouter = Router();

/**
 * Sign-in, step 1.
 *
 * Two possible answers:
 * - `{ token, ... }`   you are signed in
 * - `{ mfaRequired: true, challengeToken }`  a second factor is needed
 *
 * Limited to 5 attempts per 2 minutes, keyed on IP **and** the account being
 * attempted. Either key alone is insufficient — see `keyBy.ipAndAccount`.
 */
authRouter.post(
  "/login",
  rateLimit("login", RULES.login, keyBy.ipAndAccount("email")),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const result = await auth.login({
      email: requireString(payload, "email", { max: LIMITS.short }),
      password: requireString(payload, "password", { max: LIMITS.short }),
      userAgent: req.get("user-agent") ?? undefined,
      ip: req.ip,
    });

    if (result.mfaRequired) {
      res.json({
        mfaRequired: true,
        challengeToken: result.challengeToken,
        expiresAt: result.expiresAt,
        ...(result.policyBlock ? { policyBlock: result.policyBlock } : {}),
      });
      return;
    }

    res.json({
      mfaRequired: false,
      user: result.user,
      token: result.token,
      expiresAt: result.expiresAt,
      permissions: await auth.permissionsFor(result.user),
    });
  }),
);

/**
 * Create an account (signup plan §5.5).
 *
 * Limited to 3 attempts per 5 minutes, keyed on IP. Unlike login there is no
 * account to key on yet, and slowing mass account creation is the entire
 * point. The limiter runs *before* the body is read, exactly like `/login`
 * above: a rejected attempt must cost the caller as little as possible.
 *
 * The answer is `{ status: "verification_pending" }` and **never** a token —
 * signup completion is separate from session issuance (plan §8), so creating
 * an account cannot be used to obtain a session.
 *
 * The route reads explicit keys only (`validate.ts` discipline): an injected
 * `orgRole` or `isSuperAdmin` is never parsed, and the security decisions —
 * role derivation, senior allowlist, password policy — live in `auth.signup`.
 */
authRouter.post(
  "/signup",
  rateLimit("signup", RULES.signup, keyBy.ip),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);

    await auth.signup({
      accountType: requireEnum(payload, "accountType", ACCOUNT_TYPES),
      name: requireString(payload, "name", { max: LIMITS.short }),
      email: requireEmail(payload, "email"),
      password: requireString(payload, "password", { max: LIMITS.short }),
      confirmPassword: requireString(payload, "confirmPassword", {
        max: LIMITS.short,
      }),
      acceptTerms: optionalBoolean(payload, "acceptTerms") === true,
      organizationName: optionalString(payload, "organizationName", {
        max: LIMITS.short,
      }),
      role: optionalEnum(payload, "role", SENIOR_ORG_ROLES),
    });

    res.status(201).json({ status: "verification_pending" });
  }),
);

/**
 * Consume an activation link — `POST /auth/verify-email` (plan §5.5/§7).
 *
 * Rate limited on IP before the body is read: this endpoint guesses at a
 * secret, so a rejected attempt must cost the caller as little as possible.
 * The answer on failure is the service's single generic message — unknown,
 * expired and already-spent are indistinguishable, so the endpoint cannot be
 * probed for which addresses exist. Success returns `{ status: "verified" }`
 * and **no session**: activation flips one field, then the user signs in
 * through `/auth/login` like everybody else (plan §8).
 */
authRouter.post(
  "/verify-email",
  rateLimit("verify", RULES.verify, keyBy.ip),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const token = requireString(payload, "token", { max: LIMITS.short });
    res.json(await auth.verifyEmail(token));
  }),
);

/**
 * Ask for a fresh activation link — `POST /auth/resend-verification`.
 *
 * Keyed on IP **and** the requested email (login's composite key): repeated
 * resends for one address from one origin are bounded at 3 per 15 minutes,
 * while an attacker's attempts count against the attacker's own IP bucket.
 *
 * The response body is `{ status: "accepted" }` **whether or not the account
 * exists** — the anti-enumeration rule from plan §5.5, so this endpoint can
 * never be used to test which addresses are registered.
 */
authRouter.post(
  "/resend-verification",
  rateLimit("resend", RULES.resend, keyBy.ipAndAccount("email")),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const email = requireEmail(payload, "email");
    res.json(await auth.resendVerification(email));
  }),
);

/**
 * Sign-in, step 2: exchange a challenge token for a session.
 *
 * The code may be a 6-digit authenticator code or a recovery code — one field on
 * the form covers both.
 *
 * This carries the tightest limit in the app (5 per 5 minutes). A TOTP code has
 * a million possibilities, so an unbounded guess loop reaches a valid code
 * quickly.
 */
authRouter.post(
  "/mfa/verify",
  rateLimit("mfa-verify", RULES.mfaVerify, keyBy.ip),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const { user, method } = await mfa.verifyChallenge(
      requireString(payload, "challengeToken", { max: LIMITS.short }),
      requireString(payload, "code", { max: LIMITS.short }),
    );

    const issued = await auth.completeMfaLogin(user, {
      userAgent: req.get("user-agent") ?? undefined,
      ip: req.ip,
    });

    res.json({
      method,
      user: issued.user,
      token: issued.token,
      expiresAt: issued.expiresAt,
      permissions: await auth.permissionsFor(issued.user),
    });
  }),
);

/**
 * Dev-only bootstrap so the Phase 1–20 UI can talk to the API before a real
 * identity provider exists. Refuses to run in production regardless of env.
 */
authRouter.post(
  "/dev-session",
  asyncHandler(async (req, res) => {
    if (!config.allowDevLogin) {
      throw forbidden("Development sign-in is disabled.");
    }

    const requested = body(req.body).userId;
    const explicitUserId =
      typeof requested === "string" && requested.trim() !== ""
        ? requested.trim()
        : undefined;
    const userId = explicitUserId ?? config.devLoginUserId;
    let user = await usersRepo.getUserById(userId);

    // A configured seeded account may no longer exist after replacing demo
    // data with real accounts. Keep the preferred account when present; for
    // the implicit dev bootstrap only, fall back to an active admin.
    if (!user && explicitUserId === undefined) {
      // Unsorted on purpose: the old store scanned its array in seed order,
      // and `listUsers()` (name-sorted) could pick a different admin.
      const all = await findAll<User>(COLLECTIONS.users);
      user =
        all.find(
          (entry) => entry.status !== "disabled" && entry.orgRole === "admin",
        ) ??
        all.find((entry) => entry.status !== "disabled") ??
        null;
    }

    if (!user) throw notFound("User not found.");

    const issued = await auth.issueSession(user, {
      userAgent: req.get("user-agent") ?? undefined,
      ip: req.ip,
      dev: true,
    });
    await users.touchActive(user);

    res.json({
      user,
      token: issued.token,
      expiresAt: issued.expiresAt,
      permissions: await auth.permissionsFor(user),
      dev: true,
    });
  }),
);

/**
 * Explicit server-bound organization selection. A user can select only an
 * ACTIVE membership; disabled migration-stage rows never grant tenant access.
 * Only the authenticated session is updated; legacy routes stay unscoped.
 */
authRouter.get(
  "/organizations",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await listSelectableOrganizations(actorOf(req).user.id));
  }),
);

authRouter.post(
  "/active-organization",
  requireAuth,
  asyncHandler(async (req, res) => {
    const organizationId = requireString(body(req.body), "organizationId", {
      max: LIMITS.short,
    });
    res.json(await selectActiveOrganization(
      actorOf(req).session, actorOf(req).user.id, organizationId,
    ));
  }),
);

authRouter.post(
  "/logout",
  requireAuth,
  asyncHandler(async (req, res) => {
    // Only the digest is ever persisted, so logout is a delete-by-digest.
    await auth.revokeSessionById(
      req.auth!.user.id,
      req.auth!.session.id,
    );
    res.status(204).end();
  }),
);

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = userOf(req);
    await users.touchActive(user);
    res.json({ user, permissions: await auth.permissionsFor(user) });
  }),
);

/** Org-level permission map — the backend half of what `/settings/roles` shows. */
authRouter.get(
  "/permissions",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await auth.permissionsFor(userOf(req)));
  }),
);

/**
 * Self-service profile edit: name, sign-in email, department, avatar.
 *
 * Every field is optional and validated with the same helpers signup uses —
 * an email accepted here is one login would accept — and an address owned by
 * another member returns 409 from the service.
 */
authRouter.patch(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const user = await users.updateProfile(userOf(req), {
      name: optionalString(payload, "name", { max: LIMITS.short }),
      email: optionalEmail(payload, "email"),
      department: optionalString(payload, "department", { max: LIMITS.short }),
      avatarUrl: optionalString(payload, "avatarUrl", { max: LIMITS.long }),
    });
    res.json(user);
  }),
);

/**
 * Password change. Revokes every other session on success, which is the whole
 * point of the operation after a suspected compromise.
 *
 * Limited to 3 per 10 minutes so that a hijacked session cannot be used to
 * re-lock the real owner out of their own account.
 */
authRouter.post(
  "/change-password",
  requireAuth,
  rateLimit("change-password", RULES.changePassword, keyBy.userOrIp),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const newPassword = requireString(payload, "newPassword", { max: LIMITS.short });
    const currentPassword = requireString(payload, "currentPassword", {
      max: LIMITS.short,
    });

    await auth.changePassword(
      actorOf(req).user,
      { currentPassword, newPassword },
      actorOf(req).session.id,
    );

    res.json({ ok: true });
  }),
);

/** Seeded accounts, for the dev sign-in helper in the UI. */
authRouter.get(
  "/dev-accounts",
  asyncHandler(async (_req, res) => {
    if (!config.allowDevLogin) {
      throw badRequest("Development sign-in is disabled.");
    }
    // Unsorted, matching the seed order the old `getDb().users` scan returned.
    const all = await findAll(COLLECTIONS.users);
    res.json(
      all.map((user) => ({
        id: user.id,
        name: user.name,
        email: user.email,
        orgRole: user.orgRole,
      })),
    );
  }),
);
