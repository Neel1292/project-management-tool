"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, EmptyState } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Drawer";
import { useToast } from "@/components/ui/Toast";
import type { SetupGuide, SetupGuideBlock, User } from "@/lib/types";
import { cn, formatRelative } from "@/lib/utils";
import { Check, ClipboardCopy, History, Pencil } from "lucide-react";
import { useMemo, useState } from "react";

export function SetupGuideView({
  guide,
  users,
  canEdit,
}: {
  guide: SetupGuide;
  users: User[];
  canEdit: boolean;
}) {
  const [activeSectionId, setActiveSectionId] = useState(
    guide.sections[0]?.id ?? "",
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const { flash, toast } = useToast();

  const userMap = useMemo(
    () => Object.fromEntries(users.map((u) => [u.id, u])),
    [users],
  );

  const section = guide.sections.find((s) => s.id === activeSectionId);
  const currentVersion = guide.versions.find(
    (v) => v.id === guide.currentVersionId,
  );

  const toc = useMemo(() => {
    if (!section) return [];
    return section.blocks
      .filter((b) => b.kind === "heading" && b.text)
      .map((b) => ({ id: b.id, text: b.text! }));
  }, [section]);

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      flash("Copied to clipboard.", "success");
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      flash("Unable to copy.", "error");
    }
  }

  function scrollToHeading(id: string) {
    const el = document.getElementById(`guide-block-${id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  if (!section) {
    return (
      <EmptyState
        title="Setup guide unavailable"
        description="No sections are defined for this project yet."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-text">{guide.title}</h2>
          <p className="mt-1 text-sm text-text-muted">
            Documentation-style onboarding for this project workspace.
            {currentVersion
              ? ` Current ${currentVersion.label} · updated ${formatRelative(currentVersion.updatedAt)}`
              : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<History className="size-3.5" />}
            onClick={() => setHistoryOpen(true)}
          >
            Version history
          </Button>
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Pencil className="size-3.5" />}
            disabled={!canEdit}
            onClick={() => setEditOpen(true)}
            title={
              canEdit
                ? "Edit guide"
                : "You do not have permission to edit the setup guide"
            }
          >
            Edit
          </Button>
        </div>
      </div>

      {toast}

      <div className="grid gap-4 xl:grid-cols-[220px_minmax(0,1fr)_200px]">
        <nav className="xl:sticky xl:top-20 xl:self-start">
          <Card className="!p-2 space-y-0.5">
            <div className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Sections
            </div>
            {guide.sections.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSectionId(item.id)}
                className={cn(
                  "flex w-full rounded-[6px] px-2.5 py-2 text-left text-[13px] font-medium",
                  activeSectionId === item.id
                    ? "bg-primary-soft text-primary"
                    : "text-text-secondary hover:bg-surface-subtle hover:text-text",
                )}
              >
                {item.title}
              </button>
            ))}
          </Card>
        </nav>

        <article className="min-w-0 rounded-[10px] border border-border bg-surface p-5 shadow-[var(--shadow-sm)] sm:p-6">
          <h3 className="text-xl font-semibold tracking-tight text-text">
            {section.title}
          </h3>
          <div className="mt-5 space-y-4">
            {section.blocks.map((block) => (
              <GuideBlock
                key={block.id}
                block={block}
                copied={copiedId === block.id}
                onCopy={() => block.text && copyText(block.id, block.text)}
              />
            ))}
          </div>
        </article>

        <aside className="hidden xl:block xl:sticky xl:top-20 xl:self-start">
          <Card className="!p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              On this page
            </div>
            {toc.length === 0 ? (
              <p className="mt-2 text-xs text-text-muted">No headings in this section.</p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {toc.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="text-left text-xs text-text-secondary hover:text-primary"
                      onClick={() => scrollToHeading(item.id)}
                    >
                      {item.text}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </aside>
      </div>

      <Dialog
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Version history"
        description="Past revisions of this setup guide."
        footer={
          <Button variant="secondary" onClick={() => setHistoryOpen(false)}>
            Close
          </Button>
        }
      >
        <ul className="space-y-3">
          {guide.versions.map((version) => (
            <li
              key={version.id}
              className="rounded-[8px] border border-border px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-text">{version.label}</span>
                {version.id === guide.currentVersionId ? (
                  <Badge tone="primary">Current</Badge>
                ) : null}
              </div>
              <p className="mt-1 text-sm text-text-secondary">{version.summary}</p>
              <p className="mt-1 text-[11px] text-text-muted">
                {userMap[version.authorId]?.name ?? "Unknown"} ·{" "}
                {formatRelative(version.updatedAt)}
              </p>
            </li>
          ))}
        </ul>
      </Dialog>

      <Dialog
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit setup guide"
        description="Full rich-text editing will connect to the documents backend later. For now this records an edit intent in the UI."
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setEditOpen(false);
                flash("Guide edits are saved for this session only.", "success");
              }}
            >
              Save draft
            </Button>
          </>
        }
      >
        <p className="text-sm text-text-muted">
          You can update section copy in a future phase. Version history remains
          available for auditability.
        </p>
      </Dialog>
    </div>
  );
}

function GuideBlock({
  block,
  copied,
  onCopy,
}: {
  block: SetupGuideBlock;
  copied: boolean;
  onCopy: () => void;
}) {
  if (block.kind === "heading") {
    return (
      <h4
        id={`guide-block-${block.id}`}
        className="scroll-mt-24 text-base font-semibold text-text"
      >
        {block.text}
      </h4>
    );
  }

  if (block.kind === "paragraph") {
    return <p className="text-sm leading-relaxed text-text-secondary">{block.text}</p>;
  }

  if (block.kind === "list") {
    return (
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-text-secondary">
        {block.items?.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
  }

  if (block.kind === "callout") {
    return (
      <div
        className={cn(
          "rounded-[8px] border px-3 py-2.5 text-sm",
          block.tone === "warning"
            ? "border-[#FDE68A] bg-warning-bg text-warning"
            : "border-border bg-surface-subtle text-text-secondary",
        )}
      >
        {block.text}
      </div>
    );
  }

  if (block.kind === "code" || block.kind === "command") {
    return (
      <div className="overflow-hidden rounded-[8px] border border-border bg-[#0F172A] text-white">
        <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5">
          <span className="text-[11px] uppercase tracking-wide text-white/60">
            {block.kind === "command"
              ? "Command"
              : block.language ?? "Code"}
          </span>
          <button
            type="button"
            onClick={onCopy}
            className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-1 text-[11px] text-white/80 hover:bg-white/10"
          >
            {copied ? (
              <>
                <Check className="size-3" /> Copied
              </>
            ) : (
              <>
                <ClipboardCopy className="size-3" />{" "}
                {block.kind === "command" ? "Copy command" : "Copy code"}
              </>
            )}
          </button>
        </div>
        <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed whitespace-pre">
          {block.text}
        </pre>
      </div>
    );
  }

  return null;
}
