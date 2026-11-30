"use client";

import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { Dialog, Drawer } from "@/components/ui/Drawer";
import { Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { documentService } from "@/lib/services";
import type {
  DocumentAccess,
  DocumentFileType,
  ProjectDocument,
  User,
} from "@/lib/types";
import { formatRelative } from "@/lib/utils";
import {
  Download,
  Eye,
  File,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  Pin,
  Trash2,
  Upload,
} from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";

type Permissions = {
  canView: boolean;
  canUpload: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

const TYPE_FILTERS: Array<DocumentFileType | "all"> = [
  "all",
  "pdf",
  "docx",
  "xlsx",
  "image",
  "text",
  "config",
  "other",
];

function FileTypeIcon({ type }: { type: DocumentFileType }) {
  const className = "size-4 text-text-muted";
  switch (type) {
    case "pdf":
    case "docx":
    case "text":
      return <FileText className={className} />;
    case "xlsx":
      return <FileSpreadsheet className={className} />;
    case "image":
      return <FileImage className={className} />;
    case "config":
      return <FileCode className={className} />;
    default:
      return <File className={className} />;
  }
}

function accessTone(access: DocumentAccess) {
  if (access === "restricted") return "warning" as const;
  if (access === "organization") return "primary" as const;
  return "neutral" as const;
}

export function DocumentsView({
  scope,
  projectId,
  projectName,
  initialDocuments,
  users,
  permissions,
  projectNames,
}: {
  scope: "project" | "organization";
  projectId?: string | null;
  projectName?: string;
  initialDocuments: ProjectDocument[];
  users: User[];
  permissions: Permissions;
  projectNames?: Record<string, string>;
}) {
  const [docs, setDocs] = useState(initialDocuments);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<DocumentFileType | "all">("all");
  const [folder, setFolder] = useState<string>("all");
  const [view, setView] = useState<"list" | "grid">("list");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const { flash, toast } = useToast();
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const userMap = useMemo(
    () => Object.fromEntries(users.map((u) => [u.id, u])),
    [users],
  );

  const folders = useMemo(() => {
    const set = new Set(docs.map((d) => d.folder));
    return Array.from(set).sort();
  }, [docs]);

  const recent = useMemo(
    () =>
      [...docs]
        .sort(
          (a, b) =>
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
        )
        .slice(0, 5),
    [docs],
  );

  const filtered = docs.filter((doc) => {
    const q = query.trim().toLowerCase();
    const matchesQuery =
      !q ||
      doc.name.toLowerCase().includes(q) ||
      doc.folder.toLowerCase().includes(q) ||
      doc.type.includes(q);
    const matchesType = typeFilter === "all" || doc.type === typeFilter;
    const matchesFolder = folder === "all" || doc.folder === folder;
    return matchesQuery && matchesType && matchesFolder;
  });

  const previewDoc = previewId
    ? docs.find((d) => d.id === previewId) ?? null
    : null;

  async function togglePin(doc: ProjectDocument) {
    if (!permissions.canEdit) return;
    const result = await documentService.update(doc.id, { pinned: !doc.pinned });
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setDocs((list) => list.map((row) => (row.id === doc.id ? result : row)));
  }

  async function removeDoc(id: string) {
    if (!permissions.canDelete) return;
    setBusy(true);
    const result = await documentService.remove(id);
    setBusy(false);
    setConfirmDeleteId(null);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setDocs((list) => list.filter((d) => d.id !== id));
    if (previewId === id) setPreviewId(null);
    flash("Document removed from the library.", "success");
  }

  async function handleMockUpload(file?: File | null, folderName = "Uploads") {
    if (!permissions.canUpload) {
      flash("You do not have permission to upload.", "error");
      return;
    }
    const name = file?.name ?? "Untitled Document.md";
    const sizeBytes = file?.size ?? 8_000;
    setBusy(true);
    const result = await documentService.upload({
      projectId: scope === "project" ? (projectId ?? null) : null,
      name,
      sizeBytes,
      folder: folderName,
      access: scope === "organization" ? "organization" : "project",
    });
    setBusy(false);
    setUploadOpen(false);
    if ("error" in result) {
      flash(result.error, "error");
      return;
    }
    setDocs((list) => [result, ...list]);
    flash(
      "Document added to the library. File contents are not stored.",
      "success",
    );
    setPreviewId(result.id);
  }

  function downloadMock(doc: ProjectDocument) {
    const blob = new Blob(
      [
        doc.previewText ??
          `WorkSphere document preview\n${doc.name}\nVersion ${doc.version}\n`,
      ],
      { type: "text/plain" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = doc.name.replace(/\.[^.]+$/, "") + ".txt";
    a.click();
    URL.revokeObjectURL(url);
    flash("Preview downloaded as a text stub.", "info");
  }

  if (!permissions.canView) {
    return (
      <EmptyState
        title="Documents access denied"
        description="You do not have permission to view documents."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-text">
            {scope === "project"
              ? `${projectName ?? "Project"} documents`
              : "Organization documents"}
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            Search, organize, preview, and manage files. Document metadata is
            stored in WorkSphere; file contents are not uploaded yet.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => setView(view === "list" ? "grid" : "list")}
          >
            {view === "list" ? "Grid view" : "List view"}
          </Button>
          <Button
            leftIcon={<Upload className="size-3.5" />}
            disabled={!permissions.canUpload}
            onClick={() => setUploadOpen(true)}
          >
            Upload
          </Button>
        </div>
      </div>

      {toast}

      <div className="grid gap-3 lg:grid-cols-[220px_1fr]">
        <aside className="space-y-3">
          <Card className="!p-3 space-y-1">
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Folders
            </div>
            <FolderButton
              active={folder === "all"}
              onClick={() => setFolder("all")}
              label="All files"
              count={docs.length}
            />
            {folders.map((name) => (
              <FolderButton
                key={name}
                active={folder === name}
                onClick={() => setFolder(name)}
                label={name}
                count={docs.filter((d) => d.folder === name).length}
              />
            ))}
          </Card>

          <Card className="!p-3">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Recent
            </div>
            <ul className="space-y-2">
              {recent.map((doc) => (
                <li key={doc.id}>
                  <button
                    type="button"
                    className="flex w-full items-start gap-2 rounded-[6px] px-1.5 py-1 text-left hover:bg-surface-subtle"
                    onClick={() => setPreviewId(doc.id)}
                  >
                    <FileTypeIcon type={doc.type} />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-text">
                        {doc.name}
                      </span>
                      <span className="text-[11px] text-text-muted">
                        {formatRelative(doc.updatedAt)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </aside>

        <div className="space-y-3 min-w-0">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              className="flex-1"
              placeholder="Search documents"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select
              className="h-9 rounded-[6px] border border-border-strong bg-surface px-2 text-sm"
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(e.target.value as DocumentFileType | "all")
              }
            >
              {TYPE_FILTERS.map((t) => (
                <option key={t} value={t}>
                  {t === "all" ? "All types" : t.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              title="No documents found"
              description="Try another folder or upload a file."
              action={
                permissions.canUpload ? (
                  <Button onClick={() => setUploadOpen(true)}>Upload</Button>
                ) : undefined
              }
            />
          ) : view === "list" ? (
            <Card padding={false}>
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-surface-subtle text-xs uppercase tracking-wide text-text-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Name</th>
                      <th className="px-4 py-2.5 font-medium">Type</th>
                      <th className="px-4 py-2.5 font-medium">Size</th>
                      <th className="px-4 py-2.5 font-medium">Owner</th>
                      <th className="px-4 py-2.5 font-medium">Updated</th>
                      <th className="px-4 py-2.5 font-medium">Version</th>
                      <th className="px-4 py-2.5 font-medium">Access</th>
                      <th className="px-4 py-2.5 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filtered.map((doc) => {
                      const owner = userMap[doc.ownerId];
                      return (
                        <tr key={doc.id} className="hover:bg-canvas/70">
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              className="flex items-center gap-2 text-left"
                              onClick={() => setPreviewId(doc.id)}
                            >
                              <FileTypeIcon type={doc.type} />
                              <span>
                                <span className="flex items-center gap-1.5 font-medium text-text">
                                  {doc.name}
                                  {doc.pinned ? (
                                    <Pin className="size-3 text-primary" />
                                  ) : null}
                                </span>
                                <span className="block text-[11px] text-text-muted">
                                  {doc.folder}
                                  {doc.projectId && projectNames?.[doc.projectId]
                                    ? ` · ${projectNames[doc.projectId]}`
                                    : ""}
                                </span>
                              </span>
                            </button>
                          </td>
                          <td className="px-4 py-3 uppercase text-xs text-text-secondary">
                            {doc.type}
                          </td>
                          <td className="px-4 py-3 text-text-muted">
                            {doc.sizeLabel}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <Avatar
                                initials={owner?.initials ?? "?"}
                                size="sm"
                              />
                              <span className="text-text-secondary">
                                {owner?.name ?? "Unknown"}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-text-muted">
                            {formatRelative(doc.updatedAt)}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-text-secondary">
                            {doc.version}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={accessTone(doc.access)}>
                              {doc.access}
                            </Badge>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1">
                              <IconAction
                                label="Preview"
                                onClick={() => setPreviewId(doc.id)}
                              >
                                <Eye className="size-3.5" />
                              </IconAction>
                              <IconAction
                                label="Download"
                                onClick={() => downloadMock(doc)}
                              >
                                <Download className="size-3.5" />
                              </IconAction>
                              <IconAction
                                label={doc.pinned ? "Unpin" : "Pin"}
                                disabled={!permissions.canEdit}
                                onClick={() => togglePin(doc)}
                              >
                                <Pin className="size-3.5" />
                              </IconAction>
                              <IconAction
                                label="Delete"
                                disabled={!permissions.canDelete}
                                onClick={() => setConfirmDeleteId(doc.id)}
                              >
                                <Trash2 className="size-3.5" />
                              </IconAction>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {filtered.map((doc) => {
                const owner = userMap[doc.ownerId];
                return (
                  <Card key={doc.id} className="!p-4 space-y-3">
                    <button
                      type="button"
                      className="flex w-full items-start gap-2 text-left"
                      onClick={() => setPreviewId(doc.id)}
                    >
                      <span className="inline-flex size-9 items-center justify-center rounded-[8px] border border-border bg-surface-subtle">
                        <FileTypeIcon type={doc.type} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-text">
                          {doc.name}
                        </span>
                        <span className="text-xs text-text-muted">
                          {doc.folder} · {doc.sizeLabel}
                        </span>
                      </span>
                    </button>
                    <div className="flex items-center justify-between text-xs text-text-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <Avatar initials={owner?.initials ?? "?"} size="sm" />
                        {owner?.name}
                      </span>
                      <span>{doc.version}</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" variant="secondary" onClick={() => setPreviewId(doc.id)}>
                        Preview
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => downloadMock(doc)}>
                        Download
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Drawer
        open={Boolean(previewDoc)}
        onClose={() => setPreviewId(null)}
        title={previewDoc?.name ?? "Preview"}
        widthClassName="max-w-lg"
      >
        {previewDoc ? (
          <div className="space-y-4 p-4">
            <div className="flex flex-wrap gap-2">
              <Badge>{previewDoc.type.toUpperCase()}</Badge>
              <Badge tone={accessTone(previewDoc.access)}>
                {previewDoc.access}
              </Badge>
              <Badge tone="neutral">{previewDoc.version}</Badge>
              {previewDoc.pinned ? <Badge tone="primary">Pinned</Badge> : null}
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-text-muted">Folder</dt>
                <dd>{previewDoc.folder}</dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Size</dt>
                <dd>{previewDoc.sizeLabel}</dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Owner</dt>
                <dd>{userMap[previewDoc.ownerId]?.name ?? "Unknown"}</dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Updated</dt>
                <dd>{formatRelative(previewDoc.updatedAt)}</dd>
              </div>
            </dl>
            <div>
              <h3 className="text-sm font-semibold text-text">Preview</h3>
              <pre className="mt-2 max-h-80 overflow-auto rounded-[8px] border border-border bg-surface-subtle p-3 font-mono text-xs whitespace-pre-wrap text-text-secondary">
                {previewDoc.previewText ?? "No preview available."}
              </pre>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                leftIcon={<Download className="size-3.5" />}
                onClick={() => downloadMock(previewDoc)}
              >
                Download
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!permissions.canEdit}
                onClick={() => togglePin(previewDoc)}
              >
                {previewDoc.pinned ? "Unpin" : "Pin"}
              </Button>
            </div>
          </div>
        ) : null}
      </Drawer>

      <Dialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload document"
        description="Select a file to register it in the library. Document metadata is stored; file contents are not uploaded yet."
        footer={
          <>
            <Button variant="secondary" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              Choose file
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => handleMockUpload(null, folder === "all" ? "Uploads" : folder)}
            >
              Add sample note
            </Button>
          </>
        }
      >
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            void handleMockUpload(
              file ?? null,
              folder === "all" ? "Uploads" : folder,
            );
            e.target.value = "";
          }}
        />
        <p className="text-sm text-text-muted">
          Supported examples: PDF, DOCX, XLSX, images, text, and config files.
        </p>
      </Dialog>

      <Dialog
        open={Boolean(confirmDeleteId)}
        onClose={() => setConfirmDeleteId(null)}
        title="Delete document?"
        description="This permanently removes the document from the library."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDeleteId(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={busy || !confirmDeleteId}
              onClick={() => confirmDeleteId && removeDoc(confirmDeleteId)}
            >
              Delete
            </Button>
          </>
        }
      />
    </div>
  );
}

function FolderButton({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-sm ${
        active
          ? "bg-primary-soft text-primary"
          : "text-text-secondary hover:bg-surface-subtle"
      }`}
    >
      <span className="inline-flex items-center gap-2 min-w-0">
        <Folder className="size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
      </span>
      <span className="text-[11px] tabular-nums opacity-70">{count}</span>
    </button>
  );
}

function IconAction({
  children,
  label,
  onClick,
  disabled,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-8 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle hover:text-text disabled:opacity-40"
    >
      {children}
    </button>
  );
}
