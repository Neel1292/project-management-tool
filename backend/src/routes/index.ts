import { Router } from "express";

import { announcementsRouter, projectAnnouncementsRouter } from "./announcements.routes";
import { auditRouter } from "./audit.routes";
import { authRouter } from "./auth.routes";
import { commonVaultRouter } from "./commonVault.routes";
import { dailySummaryRouter } from "./dailySummary.routes";
import { dashboardRouter } from "./dashboard.routes";
import { documentsRouter } from "./documents.routes";
import { integrationsRouter, projectIntegrationsRouter } from "./integrations.routes";
import { notificationsRouter } from "./notifications.routes";
import { projectsRouter } from "./projects.routes";
import { tenantReadRouter } from "./tenantRead.routes";
import { projectTasksRouter, tasksRouter } from "./tasks.routes";
import { rolesRouter } from "./roles.routes";
import { securityRouter } from "./security.routes";
import { usersRouter } from "./users.routes";
import { vaultRouter } from "./vault.routes";

/**
 * API surface.
 *
 * Composition only — every route declares its own auth and permission
 * requirements via middleware. Mounting order matters in one place only:
 * project-scoped routers are attached under `/projects/:projectId/...` after
 * `projectsRouter` so they read `mergeParams` and share the `:projectId`
 * segment.
 */
export const apiRouter = Router();

// Organization-wide surfaces.
apiRouter.use("/auth", authRouter);
apiRouter.use("/users", usersRouter);
apiRouter.use("/dashboard", dashboardRouter);
apiRouter.use("/common-vault", commonVaultRouter);
apiRouter.use("/notifications", notificationsRouter);
apiRouter.use("/documents", documentsRouter);
apiRouter.use("/announcements", announcementsRouter);
apiRouter.use("/integrations", integrationsRouter);
apiRouter.use("/roles", rolesRouter);
apiRouter.use("/audit", auditRouter);
apiRouter.use("/security", securityRouter);
apiRouter.use("/daily-summary", dailySummaryRouter);

// Opt-in tenant-aware read endpoints, isolated from legacy service paths.
apiRouter.use("/tenant", tenantReadRouter);

// Tasks addressed by id live at the top level.
apiRouter.use("/tasks", tasksRouter);

/**
 * Project workspaces: generic project CRUD plus the feature sub-routers that
 * hang off `:projectId`. Each sub-router is created with `mergeParams` so it can
 * read `:projectId` directly.
 */
apiRouter.use("/projects", projectsRouter);
apiRouter.use("/projects/:projectId/tasks", projectTasksRouter);
apiRouter.use("/projects/:projectId/vault", vaultRouter);
apiRouter.use("/projects/:projectId/announcements", projectAnnouncementsRouter);
apiRouter.use("/projects/:projectId/integrations", projectIntegrationsRouter);