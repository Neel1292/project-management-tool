import { Router } from "express";

import { userOf } from "../http/context";
import { badRequest } from "../http/errors";
import { asyncHandler, requireAuth } from "../http/middleware";
import { body, LIMITS, optionalNumber, requireString } from "../http/validate";
import * as dailySummary from "../services/dailySummary";

/**
 * Daily work / end-of-day report for the acting member.
 *
 * Always the caller's own report — no `:userId`, no way to read a colleague's
 * notes or time breakdown.
 *
 * Handlers `await` the service because every service function is async since
 * Phase 6; they already run inside `asyncHandler`, so a rejection still
 * reaches the error pipeline.
 */

export const dailySummaryRouter = Router();

dailySummaryRouter.use(requireAuth);

dailySummaryRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json(await dailySummary.getToday(userOf(req)));
  }),
);

dailySummaryRouter.put(
  "/notes",
  asyncHandler(async (req, res) => {
    const notes = requireString(body(req.body), "notes", { max: LIMITS.text });
    res.json(await dailySummary.saveNotes(userOf(req), notes));
  }),
);

/** Replaces the AI draft with the member's own wording. */
dailySummaryRouter.put(
  "/summary",
  asyncHandler(async (req, res) => {
    const text = requireString(body(req.body), "aiSummary", { max: LIMITS.text });
    res.json(await dailySummary.updateSummaryText(userOf(req), text));
  }),
);

dailySummaryRouter.put(
  "/activity",
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    const entries = payload.activity;
    if (!Array.isArray(entries)) {
      throw badRequest('"activity" must be an array of activity entries.');
    }

    const parsed = entries.map((entry, index) => {
      const item = (entry ?? {}) as Record<string, unknown>;
      const label = typeof item.label === "string" ? item.label.trim() : "";
      if (!label) {
        throw badRequest(`activity[${index}].label is required.`);
      }
      return {
        id:
          typeof item.id === "string" && item.id.trim() !== ""
            ? item.id.trim()
            : `act-${index + 1}`,
        label,
        detail:
          typeof item.detail === "string" ? item.detail.trim() : "",
        minutes: optionalNumber({ minutes: item.minutes }, "minutes", { min: 0 }) ?? 0,
      };
    });

    res.json(await dailySummary.updateActivity(userOf(req), parsed));
  }),
);

/**
 * Template-based draft. Deliberately not a live model call — the response keeps
 * `aiIsMock: true` so the UI labels it honestly.
 */
dailySummaryRouter.post(
  "/generate",
  asyncHandler(async (req, res) => {
    res.json(await dailySummary.generateSummary(userOf(req)));
  }),
);
