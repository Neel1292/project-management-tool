/**
 * Service layer barrel.
 *
 * Every screen keeps importing from `@/lib/services` — this re-export is what
 * lets Phase 21 change the transport without touching components. Each module
 * owns one domain so the service boundary stays navigable as the API grows.
 */

export { authService, forgetPermissions } from "./auth";
export { userService } from "./users";
export { projectService, setupGuideService } from "./projects";
export { taskService, type MyWork, type TaskDetailPatch } from "./tasks";
export {
  announcementService,
  dashboardService,
  documentService,
  vaultService,
} from "./workspace";
export { commonVaultService } from "./commonVault";
export { dailySummaryService, notificationService } from "./activity";
export { auditService, roleService, AUDIT_ACTION_LABELS } from "./roles";
export { integrationService } from "./integrations";
export { securityService, type MfaStatus } from "./security";