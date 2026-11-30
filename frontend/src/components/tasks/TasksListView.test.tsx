import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TasksListView } from "./TasksListView";
import { taskService, vaultService } from "@/lib/services";
import type { Project, Task, User } from "@/lib/types";

/**
 * The list row's two hit targets: the row itself opens the drawer, the
 * corner kebab offers Edit / Delete.
 *
 * What is worth pinning here:
 *
 *   row click            → opens the drawer (unchanged behaviour)
 *   kebab click          → must NOT open the drawer; it only shows the menu
 *   Delete               → confirms first, then calls `remove` once
 *   no `task.delete`     → the Delete item is not offered at all
 *
 * `@/lib/services` is replaced wholesale, so no HTTP happens.
 */

vi.mock("@/lib/services", () => ({
  taskService: {
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    assign: vi.fn(),
    addComment: vi.fn(),
    remove: vi.fn(),
  },
  vaultService: { listByProject: vi.fn() },
}));

const getById = vi.mocked(taskService.getById);
const remove = vi.mocked(taskService.remove);
const listByProject = vi.mocked(vaultService.listByProject);

const USER: User = {
  id: "user-1",
  name: "Neel Sharma",
  email: "neel@example.com",
  initials: "NS",
  orgRole: "admin",
  department: "Engineering",
  status: "active",
  lastActive: "2026-11-04T10:00:00.000Z",
  projectIds: ["proj-1"],
};

const PROJECT: Project = {
  id: "proj-1",
  key: "PDM",
  name: "Parking Device Management",
  description: "Devices and tickets.",
  status: "active",
  progress: 40,
  iconColor: "#4F46E5",
  managerId: "user-1",
  memberIds: ["user-1"],
  startDate: "2026-10-01",
  targetDate: "2026-12-01",
  openTasks: 2,
  blockedTasks: 0,
  lastActivity: "2026-11-04T09:00:00.000Z",
};

const TASK: Task = {
  id: "task-1",
  key: "PDM-1",
  title: "Migrate Tickets from WhatsApp into the Website",
  description: "",
  projectId: "proj-1",
  status: "todo",
  priority: "high",
  reporterId: "user-1",
  labels: [],
  commentCount: 0,
  hasAttachment: false,
  hasPr: false,
  checklist: [],
  comments: [],
  attachments: [],
  updatedAt: "2026-11-04T09:00:00.000Z",
};

function renderList({ canDelete = true }: { canDelete?: boolean } = {}) {
  return render(
    <TasksListView
      project={PROJECT}
      initialTasks={[TASK]}
      users={[USER]}
      permissions={{
        canCreate: true,
        canEdit: true,
        canMove: true,
        canAssign: true,
        canDelete,
      }}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  getById.mockResolvedValue(TASK);
  listByProject.mockResolvedValue([]);
  remove.mockResolvedValue({ ok: true });
});

describe("the row kebab", () => {
  it("keeps the row click opening the drawer", async () => {
    renderList();

    fireEvent.click(screen.getByText(TASK.title));

    await screen.findByText("Loading task…");
    expect(getById).toHaveBeenCalledWith(TASK.id);
  });

  it("opens the menu without opening the drawer behind it", () => {
    renderList();

    fireEvent.click(
      screen.getByRole("button", { name: `Actions for ${TASK.key}` }),
    );

    expect(screen.getByRole("menu")).toBeDefined();
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeDefined();
    // The row's onClick must not have fired from the kebab.
    expect(getById).not.toHaveBeenCalled();
  });

  it("offers Edit only, without the delete permission", () => {
    renderList({ canDelete: false });

    fireEvent.click(
      screen.getByRole("button", { name: `Actions for ${TASK.key}` }),
    );

    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeDefined();
    expect(
      screen.queryByRole("menuitem", { name: "Delete" }),
    ).toBeNull();
  });

  it("Edit opens the drawer", async () => {
    renderList();

    fireEvent.click(
      screen.getByRole("button", { name: `Actions for ${TASK.key}` }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));

    await screen.findByText("Loading task…");
    expect(getById).toHaveBeenCalledWith(TASK.id);
  });

  it("asks before deleting, then drops the row and toasts", async () => {
    renderList();

    fireEvent.click(
      screen.getByRole("button", { name: `Actions for ${TASK.key}` }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

    await screen.findByText("Delete this task?");
    expect(remove).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await screen.findByText("PDM-1 deleted.");
    expect(remove).toHaveBeenCalledWith(TASK.id);
    await waitFor(() => expect(screen.queryByText(TASK.title)).toBeNull());
  });

  it("cancels the question without calling the API", async () => {
    renderList();

    fireEvent.click(
      screen.getByRole("button", { name: `Actions for ${TASK.key}` }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    await screen.findByText("Delete this task?");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText("Delete this task?")).toBeNull();
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByText(TASK.title)).toBeDefined();
  });
});
