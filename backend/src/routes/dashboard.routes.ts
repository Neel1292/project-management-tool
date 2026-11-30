import { Router } from "express";

import { userOf } from "../http/context";
import { asyncHandler, requireAuth } from "../http/middleware";
import * as dashboard from "../services/dashboard";

/** Global dashboard. One request, one consistent snapshot. */
export const dashboardRouter = Router();

dashboardRouter.use(requireAuth);

dashboardRouter.get(
  "/",
  asyncHandler((req, res) => {
    res.json(dashboard.get(userOf(req)));
  }),
);