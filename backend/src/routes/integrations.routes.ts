import { Router } from "express";

import { GIT_PROVIDERS, INTEGRATION_PROVIDERS } from "../domain/enums";
import { projectOf, userOf } from "../http/context";
import {
  asyncHandler,
  requireAuth,
  requirePermission,
  requireProjectAccess,
} from "../http/middleware";
import {
  body,
  optionalString,
  pathParam,
  requireEnum,
  requireString,
} from "../http/validate";
import * as integrations from "../services/integrations";

/**
 * Integrations.
 *
 * Two shapes: organization-level connections (catalog + global rows) and
 * per-project links (repository, Jira project, Miro board). Project links are
 * project-scoped so the guard uses the caller's effective project permission.
 *
 * These endpoints manage *linkage*. Nothing here performs an outbound call to
 * GitHub, GitLab, Jira or Miro — Phase 21 has no provider credentials, and the
 * payloads are flagged `isMock: true` so the UI cannot imply otherwise.
 *
 * Handlers `await` the service because every service function is async since
 * Phase 6 (the datastore is MongoDB). They already run inside `asyncHandler`,
 * so a rejection still reaches the error pipeline.
 */

/** Organization-level, mounted at `/api/integrations`. */
export const integrationsRouter = Router();

integrationsRouter.use(requireAuth);

integrationsRouter.get(
  "/catalog",
  requirePermission("integration.view"),
  asyncHandler(async (_req, res) => {
    res.json(await integrations.listCatalog());
  }),
);

integrationsRouter.get(
  "/connections",
  requirePermission("integration.view"),
  asyncHandler(async (_req, res) => {
    res.json(await integrations.listGlobalConnections());
  }),
);

integrationsRouter.get(
  "/connections/:provider/status",
  requirePermission("integration.view"),
  asyncHandler(async (req, res) => {
    const provider = requireEnum(
      { provider: pathParam(req.params.provider, "provider") },
      "provider",
      INTEGRATION_PROVIDERS,
    );
    res.json({
      provider,
      connected: await integrations.isGloballyConnected(provider),
    });
  }),
);

integrationsRouter.post(
  "/connections/:provider",
  requirePermission("integration.configure"),
  asyncHandler(async (req, res) => {
    const provider = requireEnum(
      { provider: pathParam(req.params.provider, "provider") },
      "provider",
      INTEGRATION_PROVIDERS,
    );
    res.json(
      await integrations.connectGlobal(
        userOf(req),
        provider,
        optionalString(body(req.body ?? {}), "accountLabel"),
      ),
    );
  }),
);

integrationsRouter.delete(
  "/connections/:provider",
  requirePermission("integration.manage"),
  asyncHandler(async (req, res) => {
    const provider = requireEnum(
      { provider: pathParam(req.params.provider, "provider") },
      "provider",
      INTEGRATION_PROVIDERS,
    );
    res.json(await integrations.disconnectGlobal(userOf(req), provider));
  }),
);

/** Remote catalogs — empty until the provider is connected organization-wide. */
integrationsRouter.get(
  "/jira/remote-projects",
  requirePermission("integration.view"),
  asyncHandler(async (_req, res) => {
    res.json(await integrations.listJiraRemoteProjects());
  }),
);

integrationsRouter.get(
  "/miro/available-boards",
  requirePermission("integration.view"),
  asyncHandler(async (_req, res) => {
    res.json(await integrations.listAvailableMiroBoards());
  }),
);

/** Per-project integration links. */
export const projectIntegrationsRouter = Router({ mergeParams: true });

projectIntegrationsRouter.use(requireAuth);

/** Both git providers in one response — the integrations page renders both. */
projectIntegrationsRouter.get(
  "/git",
  requireProjectAccess("integration.view"),
  asyncHandler(async (req, res) => {
    res.json(await integrations.listProjectGit(projectOf(req).project.id));
  }),
);

projectIntegrationsRouter.get(
  "/git/:provider",
  requireProjectAccess("integration.view"),
  asyncHandler(async (req, res) => {
    res.json(
      await integrations.getProjectGit(
        projectOf(req).project.id,
        gitProvider(req.params.provider),
      ),
    );
  }),
);

projectIntegrationsRouter.post(
  "/git/:provider/repository",
  requireProjectAccess("integration.configure"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.status(201).json(
      await integrations.connectProjectRepo(userOf(req), {
        projectId: projectOf(req).project.id,
        provider: gitProvider(req.params.provider),
        fullName: requireString(payload, "fullName"),
      }),
    );
  }),
);

projectIntegrationsRouter.delete(
  "/git/:provider/repository",
  requireProjectAccess("integration.manage"),
  asyncHandler(async (req, res) => {
    res.json(
      await integrations.disconnectProjectRepo(
        userOf(req),
        projectOf(req).project.id,
        gitProvider(req.params.provider),
      ),
    );
  }),
);

projectIntegrationsRouter.post(
  "/git/:provider/branches",
  requireProjectAccess("integration.configure"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.status(201).json(
      await integrations.createBranch(userOf(req), {
        projectId: projectOf(req).project.id,
        provider: gitProvider(req.params.provider),
        name: requireString(payload, "name"),
        from: optionalString(payload, "from"),
      }),
    );
  }),
);

projectIntegrationsRouter.post(
  "/git/:provider/pull-requests",
  requireProjectAccess("integration.configure"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.status(201).json(
      await integrations.createPullRequest(userOf(req), {
        projectId: projectOf(req).project.id,
        provider: gitProvider(req.params.provider),
        title: requireString(payload, "title"),
        sourceBranch: requireString(payload, "sourceBranch"),
        targetBranch: optionalString(payload, "targetBranch"),
      }),
    );
  }),
);

projectIntegrationsRouter.post(
  "/git/:provider/sync",
  requireProjectAccess("integration.view"),
  asyncHandler(async (req, res) => {
    res.json(
      await integrations.syncProjectRepo(
        projectOf(req).project.id,
        gitProvider(req.params.provider),
      ),
    );
  }),
);

projectIntegrationsRouter.get(
  "/jira",
  requireProjectAccess("integration.view"),
  asyncHandler(async (req, res) => {
    res.json(await integrations.getProjectJira(projectOf(req).project.id));
  }),
);

projectIntegrationsRouter.post(
  "/jira",
  requireProjectAccess("integration.configure"),
  asyncHandler(async (req, res) => {
    res.status(201).json(
      await integrations.connectProjectJira(userOf(req), {
        projectId: projectOf(req).project.id,
        jiraProjectId: requireString(body(req.body), "jiraProjectId"),
      }),
    );
  }),
);

projectIntegrationsRouter.post(
  "/jira/sync",
  requireProjectAccess("integration.view"),
  asyncHandler(async (req, res) => {
    res.json(await integrations.syncProjectJira(projectOf(req).project.id));
  }),
);

projectIntegrationsRouter.get(
  "/jira/issues",
  requireProjectAccess("integration.view"),
  asyncHandler(async (req, res) => {
    res.json(await integrations.listProjectJiraIssues(projectOf(req).project.id));
  }),
);

projectIntegrationsRouter.delete(
  "/jira",
  requireProjectAccess("integration.manage"),
  asyncHandler(async (req, res) => {
    res.json(
      await integrations.disconnectProjectJira(userOf(req), projectOf(req).project.id),
    );
  }),
);

projectIntegrationsRouter.get(
  "/miro",
  requireProjectAccess("integration.view"),
  asyncHandler(async (req, res) => {
    res.json(await integrations.getProjectMiro(projectOf(req).project.id));
  }),
);

projectIntegrationsRouter.post(
  "/miro/boards",
  requireProjectAccess("integration.configure"),
  asyncHandler(async (req, res) => {
    const payload = body(req.body);
    res.status(201).json(
      await integrations.addProjectMiroBoard(userOf(req), {
        projectId: projectOf(req).project.id,
        availableBoardId: optionalString(payload, "availableBoardId"),
        name: optionalString(payload, "name"),
      }),
    );
  }),
);

projectIntegrationsRouter.delete(
  "/miro/boards/:boardId",
  requireProjectAccess("integration.manage"),
  asyncHandler(async (req, res) => {
    res.json(
      await integrations.removeProjectMiroBoard(
        userOf(req),
        projectOf(req).project.id,
        pathParam(req.params.boardId, "boardId"),
      ),
    );
  }),
);

projectIntegrationsRouter.delete(
  "/miro",
  requireProjectAccess("integration.manage"),
  asyncHandler(async (req, res) => {
    res.json(
      await integrations.disconnectAllProjectMiro(userOf(req), projectOf(req).project.id),
    );
  }),
);

function gitProvider(value: string | undefined) {
  return requireEnum({ provider: pathParam(value, "provider") }, "provider", GIT_PROVIDERS);
}
