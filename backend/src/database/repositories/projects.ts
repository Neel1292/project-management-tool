import type { Project } from "@frontend/lib/types";

import { COLLECTIONS } from "../collections";
import {
  deleteWhere,
  escapeRegex,
  findAll,
  findById,
  findOneWhere,
  insertRecord,
  updateRecord,
} from "./repo";

/**
 * The `projects` collection — plus its four embedded 1:1 sub-documents.
 *
 * `setupGuide`, `projectGit`, `projectJira` and `projectMiro` are keyed by
 * project id in the old JSON store; here they embed on the project document
 * (migration plan §4.1: bounded, 1:1, always read together). Reads of a
 * `Project` strip them so the API shape is unchanged, and each has its own
 * accessor for the services that mutate them.
 */

/** The embedded sub-document names, in the order `disassemble` folded them. */
const EMBEDDED = ["setupGuide", "projectGit", "projectJira", "projectMiro"] as const;

type EmbeddedName = (typeof EMBEDDED)[number];

/** Splits the raw document into the public `Project` and its workspaces. */
function splitProject(doc: Record<string, unknown>): {
  project: Project;
  workspaces: Partial<Record<EmbeddedName, unknown>>;
} {
  const rest = { ...doc };
  const workspaces: Partial<Record<EmbeddedName, unknown>> = {};
  for (const name of EMBEDDED) {
    const value = rest[name];
    if (value !== undefined && value !== null) workspaces[name] = value;
    delete rest[name];
  }
  return { project: rest as unknown as Project, workspaces };
}

/** Every project, public fields only (no embedded workspaces). */
export async function listProjects(): Promise<Project[]> {
  const docs = await findAll(COLLECTIONS.projects);
  return docs.map((doc) => splitProject(doc).project);
}

/** One project by id, or null. */
export async function getProjectById(projectId: string): Promise<Project | null> {
  const doc = await findById(COLLECTIONS.projects, projectId);
  return doc ? splitProject(doc).project : null;
}

/**
 * One project by its human-facing key, case-insensitively.
 *
 * Keys are stored uppercase (`CLOUD`); the regex keeps a mixed-case caller
 * (`assertProjectKeyAvailable` uppercases, routes may not) on the same
 * behaviour the old `key.toUpperCase() === normalized` comparison gave.
 */
export async function getProjectByKey(key: string): Promise<Project | null> {
  const normalized = key.trim().toUpperCase();
  const doc = await findOneWhere(COLLECTIONS.projects, {
    key: { $regex: `^${escapeRegex(normalized)}$`, $options: "i" },
  });
  return doc ? splitProject(doc).project : null;
}

/** True when any project (optionally skipping one id) uses this key. */
export async function keyTaken(
  key: string,
  exceptProjectId?: string,
): Promise<boolean> {
  const normalized = key.trim().toUpperCase();
  const doc = await findOneWhere(COLLECTIONS.projects, {
    key: { $regex: `^${escapeRegex(normalized)}$`, $options: "i" },
    ...(exceptProjectId ? { _id: { $ne: exceptProjectId } } : {}),
  });
  return doc !== null;
}

/** Every project key (for deriving a free one). Keys only — cheap projection. */
export async function listProjectKeys(): Promise<string[]> {
  const docs = await findAll<{ key: string }>(COLLECTIONS.projects, {}, {
    projection: { key: 1 },
  });
  return docs.map((project) => project.key);
}

/** Inserts a project together with its (initially empty) workspaces. */
export async function insertProject(project: Project): Promise<void> {
  await insertRecord(COLLECTIONS.projects, {
    ...(project as unknown as Record<string, unknown>),
    setupGuide: null,
    projectGit: null,
    projectJira: null,
    projectMiro: null,
  });
}

/** Updates public project fields (never the embedded workspaces). */
export async function updateProject(
  projectId: string,
  changes: Partial<Project>,
): Promise<void> {
  await updateRecord(COLLECTIONS.projects, projectId, changes as Record<string, unknown>);
}

/** Deletes a project and its role assignments (comments are task-owned). */
export async function deleteProjectCascade(projectId: string): Promise<void> {
  await deleteWhere(COLLECTIONS.projects, { _id: projectId });
  await deleteWhere(COLLECTIONS.projectRoleAssignments, { projectId });
  await deleteWhere(COLLECTIONS.taskComments, { projectId });
}

/* --------------------------------------------------- embedded workspaces -- */

async function getEmbedded<T>(projectId: string, name: EmbeddedName): Promise<T | null> {
  const doc = await findById(COLLECTIONS.projects, projectId);
  if (!doc) return null;
  return (splitProject(doc).workspaces[name] ?? null) as T | null;
}

async function setEmbedded(
  projectId: string,
  name: EmbeddedName,
  value: unknown,
): Promise<void> {
  await updateRecord(COLLECTIONS.projects, projectId, { [name]: value ?? null });
}

/** The onboarding setup guide for one project, or null. */
export async function getSetupGuide<T>(projectId: string): Promise<T | null> {
  return getEmbedded<T>(projectId, "setupGuide");
}

/** Writes the setup guide wholesale. */
export async function setSetupGuide(projectId: string, guide: unknown): Promise<void> {
  await setEmbedded(projectId, "setupGuide", guide);
}

/** The Git workspaces for one project (`{ github: {...} }`), or null. */
export async function getProjectGit<T>(projectId: string): Promise<T | null> {
  return getEmbedded<T>(projectId, "projectGit");
}

/** Writes the Git workspace map wholesale (or a single provider's entry). */
export async function setProjectGit(projectId: string, value: unknown): Promise<void> {
  await setEmbedded(projectId, "projectGit", value);
}

/** The Jira workspace for one project, or null. */
export async function getProjectJira<T>(projectId: string): Promise<T | null> {
  return getEmbedded<T>(projectId, "projectJira");
}

/** Writes the Jira workspace wholesale. */
export async function setProjectJira(projectId: string, value: unknown): Promise<void> {
  await setEmbedded(projectId, "projectJira", value);
}

/** The Miro workspace for one project, or null. */
export async function getProjectMiro<T>(projectId: string): Promise<T | null> {
  return getEmbedded<T>(projectId, "projectMiro");
}

/** Writes the Miro workspace wholesale. */
export async function setProjectMiro(projectId: string, value: unknown): Promise<void> {
  await setEmbedded(projectId, "projectMiro", value);
}
