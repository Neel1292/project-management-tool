"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { integrationService } from "@/lib/services";
import type { MiroBoard, ProjectMiroWorkspace } from "@/lib/types";
import { formatRelative } from "@/lib/utils";
import { ExternalLink, Palette, Plus, Unlink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

type Permissions = {
  canView: boolean;
  canConfigure: boolean;
  canManage: boolean;
};

export function ProjectMiroPanel({
  projectId,
  projectName,
  initialWorkspace,
  availableBoards,
  miroGloballyConnected,
  permissions,
}: {
  projectId: string;
  projectName: string;
  initialWorkspace: ProjectMiroWorkspace;
  availableBoards: MiroBoard[];
  miroGloballyConnected: boolean;
  permissions: Permissions;
}) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const { flash, toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [mode, setMode] = useState<"catalog" | "custom">("catalog");
  const [selectedId, setSelectedId] = useState(availableBoards[0]?.id ?? "");
  const [customName, setCustomName] = useState("");

  async function addBoard() {
    setBusy(true);
    const result = await integrationService.addProjectMiroBoard({
      projectId,
      availableBoardId: mode === "catalog" ? selectedId : undefined,
      name: mode === "custom" ? customName : undefined,
    });
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setWorkspace(result);
    setAddOpen(false);
    setCustomName("");
    flash("Miro board linked.", "success");
  }

  async function removeBoard(boardId: string) {
    setBusy(true);
    const result = await integrationService.removeProjectMiroBoard(
      projectId,
      boardId,
    );
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setWorkspace(result);
    flash("Board disconnected.", "info");
  }

  async function disconnectAll() {
    setBusy(true);
    const result = await integrationService.disconnectAllProjectMiro(projectId);
    setBusy(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setWorkspace(result);
    flash("All Miro boards disconnected.", "info");
  }

  if (!permissions.canView) {
    return (
      <EmptyState
        title="Miro unavailable"
        description="You do not have permission to view Miro integrations."
      />
    );
  }

  if (!miroGloballyConnected) {
    return (
      <EmptyState
        title="Connect Miro organization-wide"
        description="Link a Miro team under Global Integrations, then attach boards to this project."
        action={
          <Link href="/integrations">
            <Button>Open global integrations</Button>
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-text">Connected boards</h2>
          <p className="mt-0.5 text-sm text-text-muted">
            Miro boards for {projectName}. Board records live in WorkSphere; no
            live Miro API is contacted.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {permissions.canConfigure ? (
            <Button
              size="sm"
              leftIcon={<Plus className="size-3.5" />}
              onClick={() => {
                setMode("catalog");
                setSelectedId(availableBoards[0]?.id ?? "");
                setAddOpen(true);
              }}
            >
              Add board
            </Button>
          ) : null}
          {permissions.canManage && workspace.boards.length > 0 ? (
            <Button
              size="sm"
              variant="danger"
              leftIcon={<Unlink className="size-3.5" />}
              disabled={busy}
              onClick={disconnectAll}
            >
              Disconnect all
            </Button>
          ) : null}
        </div>
      </div>

      <div className="rounded-[8px] border border-warning/30 bg-warning-bg px-3 py-2 text-xs text-warning">
        Open board uses a sample Miro URL. No live Miro session is created.
      </div>

      {workspace.boards.length === 0 ? (
        <EmptyState
          title="No Miro boards"
          description="Attach a design board for workshops, journey maps, or planning."
          action={
            permissions.canConfigure ? (
              <Button
                leftIcon={<Palette className="size-4" />}
                onClick={() => setAddOpen(true)}
              >
                Add board
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {workspace.boards.map((board) => (
            <Card key={board.id} className="flex flex-col">
              <div className="flex items-start gap-3">
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-[8px] border border-border bg-surface-subtle text-text">
                  <Palette className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-sm font-semibold text-text">
                    {board.name}
                  </h3>
                  <p className="mt-0.5 text-xs text-text-muted">
                    Owner {board.ownerName}
                  </p>
                </div>
                <Badge tone="neutral">Demo</Badge>
              </div>
              {board.description ? (
                <p className="mt-3 line-clamp-2 text-sm text-text-secondary">
                  {board.description}
                </p>
              ) : null}
              <p className="mt-3 text-xs text-text-muted">
                Last updated {formatRelative(board.updatedAt)}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<ExternalLink className="size-3.5" />}
                  onClick={() =>
                    window.open(board.url, "_blank", "noopener")
                  }
                >
                  Open board
                </Button>
                {permissions.canManage ? (
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() => removeBoard(board.id)}
                  >
                    Disconnect
                  </Button>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={addOpen}
        onClose={() => !busy && setAddOpen(false)}
        title="Add Miro board"
        description="Attach from the catalog or create a named board record."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setAddOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={
                busy ||
                (mode === "catalog" ? !selectedId : !customName.trim())
              }
              onClick={addBoard}
            >
              {busy ? "Adding…" : "Add board"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode("catalog")}
              className={`rounded-[6px] border px-2.5 py-1.5 text-xs font-medium ${
                mode === "catalog"
                  ? "border-primary bg-primary-soft text-primary"
                  : "border-border text-text-muted"
              }`}
            >
              From catalog
            </button>
            <button
              type="button"
              onClick={() => setMode("custom")}
              className={`rounded-[6px] border px-2.5 py-1.5 text-xs font-medium ${
                mode === "custom"
                  ? "border-primary bg-primary-soft text-primary"
                  : "border-border text-text-muted"
              }`}
            >
              New board record
            </button>
          </div>
          {mode === "catalog" ? (
            <label className="block text-xs font-medium text-text-secondary">
              Available boards
              <select
                className="mt-1.5 h-9 w-full rounded-[6px] border border-border-strong bg-surface px-2.5 text-sm"
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
              >
                {availableBoards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.ownerName})
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="block text-xs font-medium text-text-secondary">
              Board name
              <Input
                className="mt-1.5"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Sprint planning board"
              />
            </label>
          )}
        </div>
      </Dialog>

      {toast}
    </div>
  );
}
