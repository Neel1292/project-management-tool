import { Router } from "express";

import { authorizeTenantProject, authorizeTenantTask } from "../domain/tenantProjectAuthorization";
import { asyncHandler, requireAuth } from "../http/middleware";
import { requireTenantScope, tenantOf } from "../http/tenantMiddleware";
import { pathParam } from "../http/validate";
import { listOptions } from "../http/pagination";
import { listAuthorizedTenantProjects } from "../services/tenantProjectDirectory";
import { listAuthorizedTenantTasks } from "../services/tenantTaskDirectory";
import { optionalString } from "../http/validate";

/**
 * Phase T4 opt-in, read-only routes. Do not reuse legacy project/task services:
 * their downstream operations are not tenant-scoped yet.
 *
 * A deliberately small response allowlist prevents leaking raw MongoDB project
 * records, including embedded provider connection configuration.
 */
export const tenantReadRouter = Router();
tenantReadRouter.use(requireAuth, requireTenantScope);

tenantReadRouter.get(
  "/projects",
  asyncHandler(async (req, res) => {
    res.json(await listAuthorizedTenantProjects(tenantOf(req), listOptions(req)));
  }),
);

tenantReadRouter.get(
  "/projects/:projectId",
  asyncHandler(async (req, res) => {
    const { project } = await authorizeTenantProject(
      tenantOf(req), pathParam(req.params.projectId, "projectId"), "project.view",
    );
    res.json({
      id: project.id,
      key: project.key,
      name: project.name,
      status: project.status,
    });
  }),
);

tenantReadRouter.get(
  "/tasks",
  asyncHandler(async (req, res) => {
    const projectId = optionalString(req.query, "projectId", { max: 256 });
    res.json(await listAuthorizedTenantTasks(tenantOf(req), listOptions(req), projectId));
  }),
);

tenantReadRouter.get(
  "/tasks/:taskId",
  asyncHandler(async (req, res) => {
    const { task } = await authorizeTenantTask(
      tenantOf(req), pathParam(req.params.taskId, "taskId"), "task.view",
    );
    res.json({
      id: task.id,
      projectId: task.projectId,
      key: task.key,
      title: task.title,
      status: task.status,
    });
  }),
);
