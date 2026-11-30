import { Router } from "express";

import { userOf } from "../http/context";
import { asyncHandler, requireAuth } from "../http/middleware";
import * as dashboard from "../services/dashboard";

/** Global dashboard. One request, one consistent snapshot. */
export const dashboardRouter = Router();

dashboardRouter.use(requireAuth);

dashboardRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json(await dashboard.get(userOf(req)));
  }),
);