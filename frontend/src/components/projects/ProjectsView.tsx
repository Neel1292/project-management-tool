"use client";

import { Avatar, AvatarGroup } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Card, ProgressBar } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { ProjectStatusBadge } from "@/components/ui/Status";
import { useToast } from "@/components/ui/Toast";
import { projectService } from "@/lib/services";
import type { Project, ProjectStatus, User } from "@/lib/types";
import { formatDate, formatRelative } from "@/lib/utils";
import {
  Archive,
  ArchiveRestore,
  LayoutGrid,
  List,
  MoreVertical,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

const filters: Array<ProjectStatus | "all"> = [
  "all",
  "active",
  "planning",
  "on_hold",
  "completed",
  "archived",
];

/** What a project deletion destroys. Shown in the confirm dialog verbatim. */
const DELETE_WARNINGS = [
  "Every task in the project",
  "Documents and their metadata",
  "Vault secrets, including their encrypted payloads",
  "Announcements and activity history",
  "Git, Jira and Miro connections",
  "Member role assignments and notifications",
];

export function ProjectsView({
  projects,
  users,
  permissions,
}: {
  projects: Project[];
  users: User[];
  permissions: { canArchive: boolean; canDelete: boolean };
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ProjectStatus | "all">("all");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [confirmArchive, setConfirmArchive] = useState<Project | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Project | null>(null);
  const [deletePhrase, setDeletePhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const { flash, toast } = useToast();
  const router = useRouter();
  const userMap = useMemo(
    () => Object.fromEntries(users.map((u) => [u.id, u])),
    [users],
  );

  const filtered = projects.filter((project) => {
    const matchesStatus = status === "all" || project.status === status;
    const q = query.trim().toLowerCase();
    const matchesQuery =
      !q ||
      project.name.toLowerCase().includes(q) ||
      project.key.toLowerCase().includes(q) ||
      project.description.toLowerCase().includes(q);
    return matchesStatus && matchesQuery;
  });

  async function archive(project: Project) {
    setBusy(true);
    const next: ProjectStatus =
      project.status === "archived" ? "active" : "archived";
    const result = await projectService.update(project.id, { status: next });
    setBusy(false);
    setConfirmArchive(null);

    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    flash(
      next === "archived"
        ? `${project.name} archived.`
        : `${project.name} restored to active.`,
      "success",
    );
    router.refresh();
  }

  async function destroy() {
    if (!confirmDelete) return;
    setBusy(true);
    const name = confirmDelete.name;
    const result = await projectService.remove(confirmDelete.id);
    setBusy(false);
    setConfirmDelete(null);
    setDeletePhrase("");

    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    flash(`${name} deleted.`, "success");
    router.refresh();
  }

  /** Shared kebab for both card and row layouts. */
  function actionsFor(project: Project) {
    const archived = project.status === "archived";
    return (
      <Menu
        label={`${project.name} actions`}
        trigger={(props) => (
          <button
            {...props}
            type="button"
            aria-label={`Actions for ${project.name}`}
            className="inline-flex size-8 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle hover:text-text"
          >
            <MoreVertical className="size-4" strokeWidth={1.75} />
          </button>
        )}
      >
        {(close) => (
          <>
            {permissions.canArchive ? (
              <MenuItem
                icon={
                  archived ? (
                    <ArchiveRestore className="size-3.5" />
                  ) : (
                    <Archive className="size-3.5" />
                  )
                }
                onSelect={() => {
                  close();
                  setConfirmArchive(project);
                }}
              >
                {archived ? "Unarchive" : "Archive"}
              </MenuItem>
            ) : null}

            {permissions.canDelete ? (
              <MenuItem
                tone="danger"
                icon={<Trash2 className="size-3.5" />}
                onSelect={() => {
                  close();
                  setDeletePhrase("");
                  setConfirmDelete(project);
                }}
              >
                Delete
              </MenuItem>
            ) : null}
          </>
        )}
      </Menu>
    );
  }

  return (
    <div>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-text">
            Projects
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            Browse and manage every initiative in WorkSphere.
          </p>
        </div>
        <Link href="/projects/new">
          <Button leftIcon={<Plus className="size-3.5" />}>New Project</Button>
        </Link>
      </div>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-subtle" />
          <Input
            className="pl-9"
            placeholder="Search projects"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-[6px] border border-border bg-surface p-0.5">
            <button
              type="button"
              className={`inline-flex size-8 items-center justify-center rounded-[4px] ${view === "grid" ? "bg-primary-soft text-primary" : "text-text-muted"}`}
              onClick={() => setView("grid")}
              aria-label="Grid view"
            >
              <LayoutGrid className="size-4" />
            </button>
            <button
              type="button"
              className={`inline-flex size-8 items-center justify-center rounded-[4px] ${view === "list" ? "bg-primary-soft text-primary" : "text-text-muted"}`}
              onClick={() => setView("list")}
              aria-label="List view"
            >
              <List className="size-4" />
            </button>
          </div>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        {filters.map((filter) => (
          <button
            key={filter}
            type="button"
            onClick={() => setStatus(filter)}
            className={`rounded-[6px] border px-2.5 py-1.5 text-xs font-medium capitalize ${
              status === filter
                ? "border-primary bg-primary-soft text-primary"
                : "border-border bg-surface text-text-secondary hover:bg-surface-subtle"
            }`}
          >
            {filter === "all" ? "All" : filter.replace("_", " ")}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <Card className="py-12 text-center">
          <div className="font-semibold text-text">No projects found</div>
          <p className="mt-1 text-sm text-text-muted">
            Try another filter or create a new project.
          </p>
        </Card>
      ) : view === "grid" ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((project) => {
            const manager = userMap[project.managerId];
            const members = project.memberIds
              .map((id) => userMap[id])
              .filter(Boolean);
            return (
              /*
               * The link covers the card *content*, not the whole card.
               * Wrapping the entire card in a `<Link>` would nest the actions
               * button inside an anchor — invalid HTML, and the click would
               * navigate to the project instead of opening the menu. The card is
               * `relative` so the kebab sits above the link layer.
               */
              <Card padding={false} className="relative h-full" key={project.id}>
                <div className="absolute right-1.5 top-1.5 z-10">
                  {actionsFor(project)}
                </div>

                <Link
                  href={`/projects/${project.id}/overview`}
                  className="block h-full !p-4 transition-colors hover:border-border-strong"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className="inline-flex size-9 items-center justify-center rounded-[8px] text-xs font-bold text-white"
                      style={{ backgroundColor: project.iconColor }}
                    >
                      {project.key.slice(0, 2)}
                    </span>
                    {/* `pr-8` reserves the corner the kebab is absolutely
                        positioned into, so the two never overlap. */}
                    <div className="flex items-center gap-2 pr-8">
                      <ProjectStatusBadge status={project.status} />
                    </div>
                  </div>
                  <div className="mt-3">
                    <div className="font-semibold text-text">{project.name}</div>
                    <div className="font-mono text-xs text-text-muted">
                      {project.key}
                    </div>
                    <p className="mt-2 line-clamp-2 text-sm text-text-secondary">
                      {project.description}
                    </p>
                  </div>
                  <div className="mt-4">
                    <div className="mb-1 flex justify-between text-xs text-text-muted">
                      <span>Progress</span>
                      <span className="tabular-nums">{project.progress}%</span>
                    </div>
                    <ProgressBar value={project.progress} />
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-3 text-xs text-text-muted">
                    <div className="flex items-center gap-1.5">
                      {manager ? <Avatar initials={manager.initials} size="sm" /> : null}
                      <span>{manager?.name}</span>
                    </div>
                    <AvatarGroup
                      people={members.map((m) => ({
                        initials: m.initials,
                        name: m.name,
                      }))}
                    />
                  </div>
                  <div className="mt-2 flex justify-between text-[11px] text-text-subtle">
                    <span>Due {formatDate(project.targetDate)}</span>
                    <span>{formatRelative(project.lastActivity)}</span>
                  </div>
                </Link>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card padding={false}>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-surface-subtle text-xs uppercase tracking-wide text-text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Project</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Progress</th>
                  <th className="px-4 py-2.5 font-medium">Manager</th>
                  <th className="px-4 py-2.5 font-medium">Due</th>
                  <th className="w-12 px-4 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((project) => {
                  const manager = userMap[project.managerId];
                  return (
                    <tr key={project.id} className="hover:bg-canvas/80">
                      <td className="px-4 py-3">
                        <Link
                          href={`/projects/${project.id}/overview`}
                          className="font-medium text-text hover:text-primary"
                        >
                          {project.name}{" "}
                          <span className="font-mono text-xs text-text-muted">
                            {project.key}
                          </span>
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <ProjectStatusBadge status={project.status} />
                      </td>
                      <td className="px-4 py-3 w-40">
                        <ProgressBar value={project.progress} />
                      </td>
                      <td className="px-4 py-3 text-text-secondary">
                        {manager?.name}
                      </td>
                      <td className="px-4 py-3 text-text-muted">
                        {formatDate(project.targetDate)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {actionsFor(project)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/*
       * Archive — reversible, so no typing required. The copy states plainly
       * that nothing is deleted, because "archive" is often read as "delete but
       * hidden".
       */}
      <Dialog
        open={Boolean(confirmArchive)}
        onClose={() => !busy && setConfirmArchive(null)}
        title={
          confirmArchive?.status === "archived"
            ? "Restore project"
            : "Archive project"
        }
        description={
          confirmArchive?.status === "archived"
            ? `${confirmArchive.name} becomes editable again.`
            : `${confirmArchive?.name ?? "This project"} stays readable but becomes read-only. Nothing is deleted.`
        }
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setConfirmArchive(null)}
            >
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() => confirmArchive && void archive(confirmArchive)}
            >
              {busy
                ? "Working…"
                : confirmArchive?.status === "archived"
                  ? "Restore"
                  : "Archive"}
            </Button>
          </>
        }
      />

      {/*
       * Delete — irreversible and cascading, so the button stays disabled until
       * the project name is typed. The list is the actual API cascade, not a
       * generic warning: vault ciphertext is destroyed and there is no trash.
       */}
      <Dialog
        open={Boolean(confirmDelete)}
        onClose={() => {
          if (busy) return;
          setConfirmDelete(null);
          setDeletePhrase("");
        }}
        title="Delete project"
        description={`${confirmDelete?.name ?? "This project"} cannot be recovered once deleted.`}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setConfirmDelete(null);
                setDeletePhrase("");
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={busy || deletePhrase !== confirmDelete?.name}
              onClick={destroy}
            >
              {busy ? "Deleting…" : "Delete project"}
            </Button>
          </>
        }
      >
        <p className="text-sm text-text-secondary">
          This permanently deletes:
        </p>
        <ul className="mt-2 space-y-1">
          {DELETE_WARNINGS.map((item) => (
            <li
              key={item}
              className="flex items-start gap-2 text-sm text-text-secondary"
            >
              <span aria-hidden className="mt-1.5 size-1 shrink-0 rounded-full bg-danger" />
              {item}
            </li>
          ))}
        </ul>
        <label className="mt-4 block text-xs font-medium text-text-secondary">
          Type <span className="font-mono text-text">{confirmDelete?.name}</span>{" "}
          to confirm
          <input
            className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm"
            value={deletePhrase}
            onChange={(e) => setDeletePhrase(e.target.value)}
            disabled={busy}
            aria-label={`Type the project name to confirm deletion of ${confirmDelete?.name}`}
            placeholder={confirmDelete?.name}
          />
        </label>
      </Dialog>

      {toast}
    </div>
  );
}
