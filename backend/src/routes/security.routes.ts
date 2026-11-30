import { Router } from "express";

import { MFA_POLICIES, SSO_STATUSES } from "../domain/enums";
import { actorOf, userOf } from "../http/context";
import {
  asyncHandler,
  requireAuth,
  requirePermission,
} from "../http/middleware";
import {
  body,
  LIMITS,
  nullableNumber,
  optionalBoolean,
  optionalEnum,
  optionalNumber,
  optionalString,
  optionalStringArray,
  pathParam,
  requireString,
} from "../http/validate";
import { badRequest } from "../http/errors";
import { keyBy, rateLimit, RULES } from "../http/rateLimit";
import * as mfa from "../services/mfa";
import * as security from "../services/security";

/**
 * Security surfaces.
 *
 * Split by audience rather than by permission, matching the two screens:
 * organization policy needs `security.manage`, while a member's own sessions,
 * connected accounts and MFA flag need only a session.
 */

export const securityRouter = Router();

securityRouter.use(requireAuth);

/* ------------------------------------------------- organization policy -- */

securityRouter.get(
  "/settings",
  asyncHandler(async (_req, res) => {
    res.json(await security.getOrgSettings());
  }),
);

securityRouter.get(
  "/posture",
  asyncHandler(async (_req, res) => {
    res.json(await security.getPosture());
  }),
);

securityRouter.patch(
  "/settings",
  requirePermission("security.manage"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.json(
      await security.updateOrgSettings(userOf(req), {
        passwordMinLength: optionalNumber(payload, "passwordMinLength", {
          min: 8,
          max: 128,
        }),
        passwordRequireUppercase: optionalBoolean(
          payload,
          "passwordRequireUppercase",
        ),
        passwordRequireNumber: optionalBoolean(payload, "passwordRequireNumber"),
        passwordRequireSymbol: optionalBoolean(payload, "passwordRequireSymbol"),
        passwordExpiryDays: nullableNumber(payload, "passwordExpiryDays", {
          min: 1,
        }),
        mfaPolicy: optionalEnum(payload, "mfaPolicy", MFA_POLICIES),
        sessionTimeoutMinutes: optionalNumber(payload, "sessionTimeoutMinutes", {
          min: 5,
        }),
        idleLockMinutes: optionalNumber(payload, "idleLockMinutes", { min: 0 }),
        maxSessionsPerUser: optionalNumber(payload, "maxSessionsPerUser", {
          min: 1,
        }),
        ssoProvider: optionalString(payload, "ssoProvider", { max: LIMITS.short }),
        ssoStatus: optionalEnum(payload, "ssoStatus", SSO_STATUSES),
        ipAllowlistEnabled: optionalBoolean(payload, "ipAllowlistEnabled"),
        ipAllowlist: optionalStringArray(payload, "ipAllowlist"),
        vaultRevealRequiresConfirm: optionalBoolean(
          payload,
          "vaultRevealRequiresConfirm",
        ),
        vaultRevealAutoHideSeconds: optionalNumber(
          payload,
          "vaultRevealAutoHideSeconds",
          { min: 1, max: 300 },
        ),
        loginAlertEmail: optionalBoolean(payload, "loginAlertEmail"),
      }),
    );
  }),
);

/* ---------------------------------------------------- personal security -- */

securityRouter.get(
  "/sessions",
  asyncHandler(async (req, res) => {
    res.json(
      await security.listSessions(actorOf(req).user.id, actorOf(req).session.id),
    );
  }),
);

securityRouter.delete(
  "/sessions/:sessionId",
  asyncHandler(async (req, res) => {
    const actor = actorOf(req);
    const sessionId = pathParam(req.params.sessionId, "sessionId");

    if (sessionId === actor.session.id) {
      // Revoking the token you are currently using is `POST /api/auth/logout`.
      throw badRequest("Use sign out to end the session you are currently using.");
    }

    await security.revokeSession(actor.user.id, sessionId);
    res.status(204).end();
  }),
);

securityRouter.post(
  "/sessions/revoke-others",
  asyncHandler(async (req, res) => {
    const actor = actorOf(req);
    res.json(await security.revokeOtherSessions(actor.user.id, actor.session.id));
  }),
);

securityRouter.get(
  "/accounts",
  asyncHandler(async (req, res) => {
    res.json(await security.listConnectedAccounts(actorOf(req).user.id));
  }),
);

securityRouter.delete(
  "/accounts/:accountId",
  asyncHandler(async (req, res) => {
    await security.disconnectAccount(userOf(req), pathParam(req.params.accountId, "accountId"));
    res.status(204).end();
  }),
);

securityRouter.get(
  "/profile",
  asyncHandler(async (req, res) => {
    res.json(await security.getUserSecurity(userOf(req)));
  }),
);

/* ------------------------------------------------------- MFA enrolment -- */

/**
 * The real multi-factor flow.
 *
 * ```
 *   POST /security/mfa/enroll    → secret + provisioning URL (app scan/typing)
 *   POST /security/mfa/confirm   → prove the app works, get recovery codes
 *   POST /security/mfa/disable   → turn it off (needs a current code)
 *   GET  /security/mfa           → current status
 * ```
 *
 * Every step except the read requires a signed-in session, and the two steps that
 * change state additionally require a valid code.
 */

securityRouter.get(
  "/mfa",
  asyncHandler(async (req, res) => {
    res.json(await security.mfaStatus(userOf(req)));
  }),
);

securityRouter.post(
  "/mfa/enroll",
  asyncHandler(async (req, res) => {
    res.json(await mfa.beginEnrollment(userOf(req)));
  }),
);

securityRouter.post(
  "/mfa/confirm",
  rateLimit("mfa-confirm", RULES.mfaConfirm, keyBy.userOrIp),
  asyncHandler(async (req, res) => {
    const code = requireString(body(req.body), "code", { max: LIMITS.short });
    res.json(await mfa.confirmEnrollment(userOf(req), code));
  }),
);

securityRouter.post(
  "/mfa/disable",
  rateLimit("mfa-disable", RULES.mfaConfirm, keyBy.userOrIp),
  asyncHandler(async (req, res) => {
    await mfa.disable(userOf(req), requireString(body(req.body), "code", { max: LIMITS.short }));
    res.json({ ok: true });
  }),
);

securityRouter.post(
  "/mfa/recovery-codes",
  asyncHandler(async (req, res) => {
    const code = requireString(body(req.body), "code", { max: LIMITS.short });
    res.json(await mfa.regenerateRecoveryCodes(userOf(req), code));
  }),
);