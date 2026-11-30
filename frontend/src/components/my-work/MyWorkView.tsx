"use client";

import { MyWorkEodScratchpad } from "@/components/my-work/MyWorkEodScratchpad";
import { MyWorkKpiRow } from "@/components/my-work/MyWorkKpiRow";
import { MyWorkReviewRail } from "@/components/my-work/MyWorkReviewRail";
import { MyWorkSprintGoal } from "@/components/my-work/MyWorkSprintGoal";
import {
  MyWorkTasksTable,
  type MyWorkTab,
} from "@/components/my-work/MyWorkTasksTable";
import { TaskDetailDrawer } from "@/components/tasks/TaskDetailDrawer";
import { Button } from "@/components/ui/Button";
import { taskService } from "@/lib/services";
import type { Project, Task, User } from "@/lib/types";
import { useMemo, useState } from "react";

type WorkGroups = {
  today: Task[];
  upcoming: Task[];
  completed: Task[];
  blocked: Task[];
};

type Permissions = {
  canEdit: boolean;
  canMove: boolean;
  canCreate: boolean;
  canAssign: boolean;
  canDelete: boolean;
};

function isDueSoon(task: Task, todayStr: string, tomorrowStr: string) {
  return task.dueDate === todayStr || task.dueDate === tomorrowStr;
}

function tomorrowIso() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function MyWorkView({
  projects,
  users,
  initialGroups,
  dailySummary,
  permissions,
}: {
  projects: Project[];
  users: User[];
  initialGroups: WorkGroups;
  dailySummary: {
    completed: number;
    inProgress: number;
    blocked: number;
    projectsWorkedOn: string[];
    draftSummary: string;
  };
  permissions: Permissions;
}) {
  const [groups, setGroups] = useState(initialGroups);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [tab, setTab] = useState<MyWorkTab>("active");

  const projectMap = useMemo(
    () => Object.fromEntries(projects.map((p) => [p.id, p])),
    [projects],
  );

  const allTasks = useMemo(
    () => [
      ...groups.today,
      ...groups.upcoming,
      ...groups.blocked,
      ...groups.completed,
    ],
    [groups],
  );

  const todayStr = new Date().toISOString().slice(0, 10);
  const tomorrowStr = tomorrowIso();

  const openTasks = allTasks.filter((t) => t.status !== "done");
  const inProgressTasks = allTasks.filter((t) => t.status === "in_progress");
  const dueSoonTasks = openTasks.filter((t) =>
    isDueSoon(t, todayStr, tomorrowStr),
  );
  const reviewTasks = allTasks.filter(
    (t) =>
      t.status === "review" ||
      (t.pullRequest &&
        ["open", "review", "requested", "review_requested"].some((s) =>
          t.pullRequest!.status.toLowerCase().includes(s),
        )),
  );
  const activeTasks = openTasks.filter((t) => t.status !== "blocked");

  const tabTasks: Record<MyWorkTab, Task[]> = {
    active: activeTasks,
    reviews: reviewTasks,
    blocked: groups.blocked,
    completed: groups.completed,
  };

  const counts: Record<MyWorkTab, number> = {
    active: activeTasks.length,
    reviews: reviewTasks.length,
    blocked: groups.blocked.length,
    completed: groups.completed.length,
  };

  const sprintCleared = dailySummary.completed;
  const sprintTotal = Math.max(
    sprintCleared + dailySummary.inProgress + dailySummary.blocked,
    1,
  );
  const sprintPercent = Math.round((sprintCleared / sprintTotal) * 100);

  function upsertTask(updated: Task) {
    const without = (list: Task[]) => list.filter((t) => t.id !== updated.id);
    const next: WorkGroups = {
      today: without(groups.today),
      upcoming: without(groups.upcoming),
      blocked: without(groups.blocked),
      completed: without(groups.completed),
    };

    if (updated.status === "done") next.completed = [updated, ...next.completed];
    else if (updated.status === "blocked")
      next.blocked = [updated, ...next.blocked];
    else if (
      updated.dueDate === todayStr ||
      (updated.dueDate && updated.dueDate < todayStr)
    ) {
      next.today = [updated, ...next.today];
    } else next.upcoming = [updated, ...next.upcoming];

    setGroups(next);
  }

  async function refresh() {
    const fresh = await taskService.getMyWork();
    setGroups(fresh);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-text">
            My Work
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            Cross-project view of your assignments, pull requests, and daily
            deliverables across {projects.length} active workspace
            {projects.length === 1 ? "" : "s"}.
          </p>
        </div>
        <Button variant="secondary" onClick={() => void refresh()}>
          Refresh
        </Button>
      </div>

      <MyWorkKpiRow
        assigned={openTasks.length}
        inProgress={inProgressTasks.length}
        dueSoon={dueSoonTasks.length}
        completed={groups.completed.length}
      />

      {/* `minmax(0,1fr)` (not `1fr`) is what lets the table column shrink below its
          intrinsic width so the inner `overflow-x-auto` actually scrolls. With a
          bare `1fr` the min-content floor is `auto` and the wide table widens the
          whole page, pushing the rail off-screen. */}
      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <MyWorkTasksTable
          tab={tab}
          counts={counts}
          tasks={tabTasks[tab]}
          projects={projectMap}
          onTabChange={setTab}
          onOpen={setSelectedId}
        />

        <aside className="space-y-4">
          <MyWorkSprintGoal
            percent={sprintPercent}
            cleared={sprintCleared}
            total={sprintTotal}
            daysRemaining={2}
          />
          <MyWorkReviewRail tasks={reviewTasks} onOpen={setSelectedId} />
          <MyWorkEodScratchpad notes={notes} onChange={setNotes} />
        </aside>
      </div>

      <TaskDetailDrawer
        open={Boolean(selectedId)}
        taskId={selectedId}
        onClose={() => setSelectedId(null)}
        users={users}
        canEdit={permissions.canEdit}
        canMove={permissions.canMove}
        canCreate={permissions.canCreate || permissions.canAssign}
        canDelete={permissions.canDelete}
        onUpdated={(updated) => upsertTask(updated)}
        onDeleted={(id) =>
          setGroups((g) => ({
            today: g.today.filter((t) => t.id !== id),
            upcoming: g.upcoming.filter((t) => t.id !== id),
            completed: g.completed.filter((t) => t.id !== id),
            blocked: g.blocked.filter((t) => t.id !== id),
          }))
        }
        projects={projects}
      />
    </div>
  );
}
