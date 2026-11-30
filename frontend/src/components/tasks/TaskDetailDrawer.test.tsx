import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TaskDetailDrawer } from "./TaskDetailDrawer";
import { taskService, vaultService } from "@/lib/services";
import type { Task, User } from "@/lib/types";

/**
 * The drawer's commit model: edit a draft, press Update, get a toast.
 *
 * ## What is worth pinning here
 *
 * The drawer used to PATCH per field on blur, which made "did anything
 * actually change" unknowable and left the due-date input fighting the
 * caret. The contract now is:
 *
 *   typing (or blurring)   → writes the draft only; the API is never called
 *   Update, still disabled → until a field differs from the server copy
 *   Update, clicked        → sends only what changed, then success/error/warn/info toast
 *   ownership              → goes through `assign`, never the content patch
 *
 * `@/lib/services` is replaced wholesale, so no HTTP happens; `getById`
 * resolves the fixture task and the assertions read the recorded calls.
 */

vi.mock("@/lib/services", () => ({
  taskService: {
    getById: vi.fn(),
    update: vi.fn(),
    assign: vi.fn(),
    addComment: vi.fn(),
    remove: vi.fn(),
  },
  vaultService: { listByProject: vi.fn() },
}));

const getById = vi.mocked(taskService.getById);
const update = vi.mocked(taskService.update);
const assign = vi.mocked(taskService.assign);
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

const TASK: Task = {
  id: "task-1",
  key: "PDM-42",
  title: "Tighten the drawer commit flow",
  description: "Draft until Update.",
  projectId: "proj-1",
  status: "todo",
  priority: "high",
  reporterId: "user-1",
  dueDate: "2026-11-04",
  labels: ["ui"],
  commentCount: 0,
  hasAttachment: false,
  hasPr: false,
  checklist: [],
  comments: [],
  attachments: [],
  updatedAt: "2026-11-04T09:00:00.000Z",
};

const onUpdated = vi.fn();
const onClose = vi.fn();
const onDeleted = vi.fn();

function renderDrawer({
  open = true,
  canDelete = true,
}: {
  open?: boolean;
  canDelete?: boolean;
} = {}) {
  return render(
    <TaskDetailDrawer
      taskId={TASK.id}
      open={open}
      onClose={onClose}
      users={[USER]}
      onUpdated={onUpdated}
      canEdit
      canMove
      canCreate
      canDelete={canDelete}
      onDeleted={onDeleted}
    />,
  );
}

/** The drawer only renders after `getById` resolves. */
async function openDrawer() {
  renderDrawer();
  const title = await screen.findByDisplayValue(TASK.title);
  const button = screen.getByRole("button", { name: "Update" });
  return { title, button: button as HTMLButtonElement };
}

beforeEach(() => {
  vi.clearAllMocks();
  getById.mockResolvedValue(TASK);
  listByProject.mockResolvedValue([]);
  update.mockResolvedValue(TASK);
  assign.mockResolvedValue(TASK);
  remove.mockResolvedValue({ ok: true });
});

describe("the Update button gate", () => {
  it("stays disabled while the fields still match the server copy", async () => {
    const { button } = await openDrawer();
    expect(button.disabled).toBe(true);
    expect(update).not.toHaveBeenCalled();
  });

  it("enables on an edit and sends nothing until the click", async () => {
    const { title, button } = await openDrawer();

    fireEvent.change(title, { target: { value: "Renamed while typing" } });
    fireEvent.blur(title);

    // The old contract patched on blur; the new one must not.
    expect(update).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
  });

  it("re-disables after a successful save, because the baseline moved", async () => {
    const renamed = { ...TASK, title: "Renamed", updatedAt: "2026-11-04T11:00:00.000Z" };
    update.mockResolvedValue(renamed);
    const { title, button } = await openDrawer();

    fireEvent.change(title, { target: { value: "Renamed" } });
    fireEvent.click(button);

    await screen.findByText("Task updated.");
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Update" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true),
    );
    expect(onUpdated).toHaveBeenCalledWith(renamed);
  });
});

describe("what gets sent", () => {
  it("PATCHes only the changed fields on click", async () => {
    update.mockResolvedValue({
      ...TASK,
      title: "Only the title changed",
      updatedAt: "2026-11-04T11:00:00.000Z",
    });
    const { title, button } = await openDrawer();

    fireEvent.change(title, { target: { value: "Only the title changed" } });
    fireEvent.click(button);

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(TASK.id, {
      title: "Only the title changed",
    });
    await screen.findByText("Task updated.");
  });

  it("keeps a typed year of 2002 as 2002 when committing", async () => {
    update.mockResolvedValue({
      ...TASK,
      dueDate: "2002-11-04",
      updatedAt: "2026-11-04T11:00:00.000Z",
    });
    const { button } = await openDrawer();
    const due = screen.getByLabelText("Due date");

    fireEvent.change(due, { target: { value: "2002-11-04" } });
    fireEvent.click(button);

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(TASK.id, { dueDate: "2002-11-04" });
  });

  it("sends ownership through assign, not through the content patch", async () => {
    assign.mockResolvedValue({
      ...TASK,
      assigneeId: USER.id,
      updatedAt: "2026-11-04T11:00:00.000Z",
    });
    const { button } = await openDrawer();

    fireEvent.change(screen.getByLabelText("Assignee"), {
      target: { value: USER.id },
    });
    fireEvent.click(button);

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(assign).toHaveBeenCalledWith(TASK.id, USER.id);
    // The main PATCH route never accepted assigneeId; it must not start now.
    expect(update).not.toHaveBeenCalled();
    await screen.findByText("Task updated.");
  });
});

describe("toast outcomes", () => {
  it("warns on an empty title and sends nothing", async () => {
    const { title, button } = await openDrawer();

    fireEvent.change(title, { target: { value: "   " } });
    fireEvent.click(button);

    await screen.findByText("Title can't be empty.");
    expect(update).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
  });

  it("shows the server's own message when the PATCH fails, and stays dirty", async () => {
    update.mockResolvedValue({ error: "Title is too long." });
    const { title, button } = await openDrawer();

    fireEvent.change(title, { target: { value: "Another title" } });
    fireEvent.click(button);

    await screen.findByText("Title is too long.");
    expect(onUpdated).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("button", { name: "Update" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("reports honestly when the raw edits normalize away to nothing", async () => {
    const { title, button } = await openDrawer();

    // Same title with a trailing space: dirty as typed, empty after trim.
    fireEvent.change(title, {
      target: { value: `${TASK.title} ` },
    });
    fireEvent.click(button);

    await screen.findByText("Nothing to update.");
    expect(update).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------ closing -- */

describe("closing with unsaved work", () => {
  it("closes at once when there is nothing to lose", async () => {
    await openDrawer();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
  });

  it("asks instead of discarding a dirty draft", async () => {
    const { title } = await openDrawer();
    fireEvent.change(title, { target: { value: "Edited but not saved" } });

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await screen.findByText("Discard unsaved changes?");
    expect(onClose).not.toHaveBeenCalled();
    // The draft survives the question, so "Keep editing" has something to keep.
    expect(screen.getByDisplayValue("Edited but not saved")).toBeDefined();
  });

  it("asks about a typed comment too, even when no field changed", async () => {
    await openDrawer();
    fireEvent.change(screen.getByPlaceholderText("Add a comment or note"), {
      target: { value: "Half-written note" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await screen.findByText("Discard unsaved changes?");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open when the member chooses to keep editing", async () => {
    const { title } = await openDrawer();
    fireEvent.change(title, { target: { value: "Edited but not saved" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await screen.findByText("Discard unsaved changes?");

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
    expect(screen.getByDisplayValue("Edited but not saved")).toBeDefined();
    expect(screen.getByRole("button", { name: "Update" })).toBeDefined();
  });

  it("closes when Discard is chosen", async () => {
    const { title } = await openDrawer();
    fireEvent.change(title, { target: { value: "Edited but not saved" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await screen.findByText("Discard unsaved changes?");

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("lets Escape dismiss the question without closing the drawer", async () => {
    const { title } = await openDrawer();
    fireEvent.change(title, { target: { value: "Edited but not saved" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await screen.findByText("Discard unsaved changes?");

    // Both the drawer and the dialog listen on `document`; whichever runs
    // first, the outcome must be "question gone, drawer still open".
    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByText("Discard unsaved changes?")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("Edited but not saved")).toBeDefined();
  });
});

/* ------------------------------------------------------------ reopening -- */

describe("reopening", () => {
  const base = {
    taskId: TASK.id,
    onClose,
    users: [USER],
    onUpdated,
    canEdit: true,
    canMove: true,
    canCreate: true,
    canDelete: true,
    onDeleted,
  };

  it("shows only what the database holds, never the discarded draft", async () => {
    const { rerender } = renderDrawer();
    const title = await screen.findByDisplayValue(TASK.title);
    fireEvent.change(title, { target: { value: "Draft that must not survive" } });

    // Close via Discard, then follow the parent the rest of the way down.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await screen.findByText("Discard unsaved changes?");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    rerender(<TaskDetailDrawer {...base} open={false} />);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Reopen: the local copy was dropped while closed, so the drawer waits
    // for the refetch instead of flashing the draft the member just gave up.
    // Checked synchronously, before any await, so it holds whether the
    // refetch has landed or is still in flight.
    rerender(<TaskDetailDrawer {...base} open />);
    expect(screen.queryByDisplayValue("Draft that must not survive")).toBeNull();

    const reopened = await screen.findByDisplayValue(TASK.title);
    expect(reopened).toBeDefined();
    expect(getById).toHaveBeenCalledTimes(2);
  });

  it("refetches even when the drawer is merely closed and reopened", async () => {
    const { rerender } = renderDrawer();
    await screen.findByDisplayValue(TASK.title);

    rerender(<TaskDetailDrawer {...base} open={false} />);
    rerender(<TaskDetailDrawer {...base} open />);

    await screen.findByDisplayValue(TASK.title);
    expect(getById).toHaveBeenCalledTimes(2);
  });
});

/* ------------------------------------------------------------- deleting -- */

describe("deleting from the drawer", () => {
  it("offers no delete control without the permission", async () => {
    renderDrawer({ canDelete: false });
    await screen.findByDisplayValue(TASK.title);

    expect(screen.queryByRole("button", { name: "Delete task" })).toBeNull();
  });

  it("asks before calling the API", async () => {
    renderDrawer();
    await screen.findByDisplayValue(TASK.title);

    fireEvent.click(screen.getByRole("button", { name: "Delete task" }));

    await screen.findByText("Delete this task?");
    expect(remove).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("removes the task, tells the parent, and closes on confirm", async () => {
    renderDrawer();
    await screen.findByDisplayValue(TASK.title);
    fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
    await screen.findByText("Delete this task?");

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await screen.findByText("Task deleted.");
    expect(remove).toHaveBeenCalledWith(TASK.id);
    expect(onDeleted).toHaveBeenCalledWith(TASK.id);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open and reports the server's own message on failure", async () => {
    remove.mockResolvedValue({ error: "Task is referenced elsewhere." });
    renderDrawer();
    await screen.findByDisplayValue(TASK.title);
    fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
    await screen.findByText("Delete this task?");

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await screen.findByText("Task is referenced elsewhere.");
    expect(onDeleted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    // The question is dismissed, the drawer is not.
    expect(screen.queryByText("Delete this task?")).toBeNull();
    expect(screen.getByDisplayValue(TASK.title)).toBeDefined();
  });

  it("cancels without touching the API", async () => {
    renderDrawer();
    await screen.findByDisplayValue(TASK.title);
    fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
    await screen.findByText("Delete this task?");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText("Delete this task?")).toBeNull();
    expect(remove).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
