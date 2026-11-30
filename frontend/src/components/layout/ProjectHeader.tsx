"use client";

import { AvatarGroup } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { ProjectStatusBadge } from "@/components/ui/Status";
import type { Project, User } from "@/lib/types";
import { KeyRound, Megaphone, Settings, Upload } from "lucide-react";
import Link from "next/link";

/**
 * Project identity header: who this project is, and the primary actions.
 *
 * ## Where project navigation went
 *
 * This component used to render a horizontal tab strip of project destinations.
 * That was removed on purpose. Project navigation now lives in exactly one
 * place — `ProjectSidebar` — so a member is never choosing between two
 * competing lists that could disagree about what exists.
 *
 * Removing it lost nothing: the old strip had ten destinations and the project
 * sidebar has those same ten (Overview, Board, Tasks, Vault, Documents,
 * Announcements, Activity, Integrations, Setup Guide, Settings).
 *
 * ## What remains
 *
 * Identity (name, key, status, PM, members) and the quick actions. The actions
 * are shortcuts to real pages, so they stay useful — and every one of them is
 * built with `projectPath()`, keeping the project id intact.
 */
export function ProjectHeader({
  project,
  members,
}: {
  project: Project;
  members: User[];
}) {
  const base = `/projects/${project.id}`;

  return (
    <div className="mb-6 space-y-4">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <span
            className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-[8px] text-sm font-bold text-white"
            style={{ backgroundColor: project.iconColor }}
          >
            {project.key.slice(0, 2)}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[28px] font-semibold tracking-tight text-text leading-tight">
                {project.name}
              </h1>
              <ProjectStatusBadge status={project.status} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-text-muted">
              <span className="font-mono text-xs">{project.key}</span>
              <span className="text-border-strong">·</span>
              <span>PM: {members.find((m) => m.id === project.managerId)?.name}</span>
              <AvatarGroup
                people={members.map((m) => ({
                  initials: m.initials,
                  name: m.name,
                }))}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href={`${base}/documents`}>
            <Button size="sm" variant="secondary" leftIcon={<Upload className="size-3.5" />}>
              Upload
            </Button>
          </Link>
          <Link href={`${base}/vault`}>
            <Button size="sm" variant="secondary" leftIcon={<KeyRound className="size-3.5" />}>
              Add Secret
            </Button>
          </Link>
          <Link href={`${base}/announcements`}>
            <Button size="sm" variant="outline" leftIcon={<Megaphone className="size-3.5" />}>
              Announce
            </Button>
          </Link>
          <Link href={`${base}/settings`}>
            <Button size="sm" variant="ghost" leftIcon={<Settings className="size-3.5" />}>
              Settings
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}