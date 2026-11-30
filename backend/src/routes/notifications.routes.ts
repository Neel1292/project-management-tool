import { Router } from "express";

import { actorOf } from "../http/context";
import { asyncHandler, requireAuth } from "../http/middleware";
import { pathParam } from "../http/validate";
import * as notifications from "../services/notifications";

/**
 * Notifications.
 *
 * Scoped entirely to the acting user — there is no `:userId` in any route, so
 * a notification id learned from elsewhere cannot be used to read another
 * member's inbox.
 *
 * Handlers `await` the service because every service function is async since
 * Phase 6 (the datastore is MongoDB). They are already inside `asyncHandler`,
 * so a rejection still reaches the error pipeline.
 */

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

notificationsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json(await notifications.listForUser(actorOf(req).user.id));
  }),
);

notificationsRouter.get(
  "/unread-count",
  asyncHandler(async (req, res) => {
    res.json({ count: await notifications.unreadCount(actorOf(req).user.id) });
  }),
);

notificationsRouter.patch(
  "/read-all",
  asyncHandler(async (req, res) => {
    res.json(await notifications.markAllRead(actorOf(req).user.id));
  }),
);

notificationsRouter.patch(
  "/:notificationId/read",
  asyncHandler(async (req, res) => {
    res.json(
      await notifications.setRead(
        actorOf(req).user.id,
        pathParam(req.params.notificationId, "notificationId"),
        true,
      ),
    );
  }),
);

notificationsRouter.patch(
  "/:notificationId/unread",
  asyncHandler(async (req, res) => {
    res.json(
      await notifications.setRead(
        actorOf(req).user.id,
        pathParam(req.params.notificationId, "notificationId"),
        false,
      ),
    );
  }),
);

notificationsRouter.delete(
  "/:notificationId",
  asyncHandler(async (req, res) => {
    await notifications.remove(
      actorOf(req).user.id,
      pathParam(req.params.notificationId, "notificationId"),
    );
    res.status(204).end();
  }),
);
