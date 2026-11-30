"use client";

import { projectService } from "@/lib/services";
import {
  COMMON_FOOTER_NAV,
  COMMON_NAV,
  PROJECT_NAV,
} from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

/**
 * Workspace search dialog, opened from the Topbar's search button or `/`.
 *
 * What it searches is deliberately bounded to things that really exist:
 * navigation destinations for the current shell (workspace pages, legal pages,
 * and — when the URL is inside a project — that project's sections), plus the
 * member's projects fetched on open. It does not pretend to search task or
 * document contents, because no such endpoint exists.
 *
 * ## Mount model
 * The Topbar mounts this component only while the dialog is open, so every
 * open starts from clean state (empty query, top of the list, fresh pathname
 * and project list) without a reset effect — the pattern that keeps the
 * lint rule against synchronous `setState` in effects honest.
 *
 * ## Keyboard model
 * The combobox keeps focus in the input (`aria-activedescendant`) rather than
 * moving focus into the list, so typing never lands mid-list. Arrow keys move
 * the active option, Enter opens it, Escape closes. The trigger button
 * announces `aria-haspopup="dialog"` and `aria-expanded` so screen readers
 * report the dialog relationship before it opens.
 */
export interface SearchEntry {
  id: string;
  label: string;
  href: string;
  /** Section heading shown on the row. */
  hint: string;
}

const LEGAL_ENTRIES: SearchEntry[] = [
  { id: "legal-privacy", label: "Privacy policy", href: "/privacy", hint: "Pages" },
  { id: "legal-terms", label: "Terms & conditions", href: "/terms", hint: "Pages" },
];

/** `/projects/proj-123/board` -> `proj-123`, so project sections can be listed. */
function projectIdFromPath(pathname: string): string | null {
  const match = /^\/projects\/(proj-[^/]+)/.exec(pathname);
  return match ? match[1] : null;
}

function buildEntries(pathname: string): SearchEntry[] {
  const entries: SearchEntry[] = [
    ...COMMON_NAV.map((item) => ({
      id: `nav-${item.href}`,
      label: item.label,
      href: item.href,
      hint: "Workspace",
    })),
    ...COMMON_FOOTER_NAV.map((item) => ({
      id: `nav-${item.href}`,
      label: item.label,
      href: item.href,
      hint: "Organization",
    })),
    ...LEGAL_ENTRIES,
  ];

  const projectId = projectIdFromPath(pathname);
  if (projectId) {
    for (const item of PROJECT_NAV) {
      entries.push({
        id: `proj-${item.href}`,
        label: item.label,
        href: `/projects/${projectId}/${item.href}`,
        hint: "Project",
      });
    }
  }

  return entries;
}

/**
 * Filter: case-insensitive substring, ordered so prefix matches come first.
 * Ordering matters because Enter opens the highlighted row, and the first row
 * is highlighted by default.
 */
function rank(query: string, entry: SearchEntry): number | null {
  if (!query) return 0;
  const q = query.toLowerCase();
  const label = entry.label.toLowerCase();
  if (label.startsWith(q)) return 1;
  if (label.includes(q)) return 2;
  if (entry.href.toLowerCase().includes(q)) return 3;
  return null;
}

export function SearchDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [projects, setProjects] = useState<SearchEntry[]>([]);

  // Focus after paint: the dialog must be mounted before it can take focus.
  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  // Projects are fetched once per mount, best effort. On failure the
  // navigation entries still work; a broken search box is worse than a
  // narrower one.
  useEffect(() => {
    let cancelled = false;
    projectService
      .list()
      .then((list) => {
        if (cancelled) return;
        setProjects(
          list.map((project) => ({
            id: `project-${project.id}`,
            label: project.name,
            href: `/projects/${project.id}/overview`,
            hint: "Project",
          })),
        );
      })
      .catch(() => {
        // Search stays usable without it.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const entries = useMemo(() => {
    const base = [...buildEntries(pathname), ...projects];
    const ranked: { entry: SearchEntry; score: number }[] = [];
    for (const entry of base) {
      const score = rank(query, entry);
      if (score !== null) ranked.push({ entry, score });
    }
    ranked.sort((a, b) => a.score - b.score);
    return ranked.map((r) => r.entry);
  }, [pathname, projects, query]);

  /*
   * Clamped during render rather than in an effect: filtering can shrink the
   * list below the highlighted index, and deriving the safe index here avoids
   * a cascading setState pass on every keystroke.
   */
  const safeIndex = Math.min(activeIndex, Math.max(entries.length - 1, 0));

  function select(entry: SearchEntry | undefined) {
    if (!entry) return;
    onClose();
    router.push(entry.href);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        onClose();
        break;
      case "ArrowDown":
        event.preventDefault();
        setActiveIndex((i) => (entries.length ? (i + 1) % entries.length : 0));
        break;
      case "ArrowUp":
        event.preventDefault();
        setActiveIndex((i) =>
          entries.length ? (i - 1 + entries.length) % entries.length : 0,
        );
        break;
      case "Enter":
        event.preventDefault();
        select(entries[safeIndex]);
        break;
    }
  }

  return (
    <div className="fixed inset-0 z-50">
      <button
        type="button"
        aria-label="Close search"
        onClick={onClose}
        className="absolute inset-0 bg-text/40"
      />
      <div
        id="ws-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Search WorkSphere"
        onKeyDown={handleKeyDown}
        className="absolute left-1/2 top-[15vh] flex max-h-[65vh] w-[min(92vw,34rem)] -translate-x-1/2 flex-col overflow-hidden rounded-[8px] border border-border bg-surface shadow-[var(--shadow-md)]"
      >
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="size-4 shrink-0 text-text-muted" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded
            aria-controls="ws-search-list"
            aria-activedescendant={
              entries[safeIndex] ? `ws-search-${entries[safeIndex].id}` : undefined
            }
            aria-label="Search pages and projects"
            placeholder="Search pages and projects"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            className="h-11 w-full bg-transparent text-sm text-text placeholder:text-text-subtle focus:outline-none"
          />
          <kbd className="hidden shrink-0 rounded border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-text-subtle sm:block">
            Esc
          </kbd>
        </div>

        <ul
          id="ws-search-list"
          role="listbox"
          aria-label="Search results"
          className="overflow-y-auto py-1.5"
        >
          {entries.length === 0 ? (
            <li role="presentation" className="px-4 py-6 text-center text-sm text-text-muted">
              No matches for &ldquo;{query}&rdquo;
            </li>
          ) : (
            entries.map((entry, index) => (
              <li
                key={entry.id}
                id={`ws-search-${entry.id}`}
                role="option"
                aria-selected={index === safeIndex}
              >
                <button
                  type="button"
                  // Mousedown, not click: click fires after the overlay's
                  // dismissal, mousedown keeps the ordering predictable.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    select(entry);
                  }}
                  onMouseEnter={() => setActiveIndex(index)}
                  className={cn(
                    "flex w-full items-baseline justify-between gap-3 px-4 py-2 text-left text-sm",
                    index === safeIndex
                      ? "bg-surface-subtle text-text"
                      : "text-text-secondary",
                  )}
                >
                  <span className="truncate">{entry.label}</span>
                  <span className="shrink-0 text-[11px] text-text-muted">
                    {entry.hint}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
