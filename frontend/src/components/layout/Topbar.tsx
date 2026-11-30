"use client";

import { Avatar } from "@/components/ui/Avatar";
import { Menu, MenuItem, MenuLabel } from "@/components/ui/Menu";
import { SearchDialog } from "@/components/layout/SearchDialog";
import { cn } from "@/lib/utils";
import { authService } from "@/lib/services";
import {
  Bell,
  ChevronDown,
  CircleHelp,
  FileText,
  FolderPlus,
  LogOut,
  Menu as MenuIcon,
  Plus,
  Search,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

export function Topbar({
  breadcrumbs,
  onMenuClick,
  user,
  className,
}: {
  breadcrumbs: { label: string; href?: string }[];
  onMenuClick?: () => void;
  user: { name: string; initials: string };
  className?: string;
}) {
  const router = useRouter();
  const [searchOpen, setSearchOpen] = useState(false);
  const [canCreateProject, setCanCreateProject] = useState(false);

  /*
   * `can()` is async. This bar once rendered Create from a bare
   * `{can("project.create") ? ... : null}` — a Promise is always truthy, so
   * every role saw it. The state defaults to false so a slow or failed
   * permission fetch fails closed.
   */
  useEffect(() => {
    let cancelled = false;
    authService
      .can("project.create")
      .then((allowed) => {
        if (!cancelled) setCanCreateProject(allowed);
      })
      .catch(() => {
        // Fail closed: no Create button rather than one that 403s.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // `/` opens search, except while the caret is in a field (where the slash
  // is being typed) or a modifier chord is intended for the browser.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      setSearchOpen(true);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <header
      className={cn(
        "sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur",
        className,
      )}
    >
      {onMenuClick ? (
        <button
          type="button"
          className="inline-flex size-8 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle lg:hidden"
          onClick={onMenuClick}
          aria-label="Open navigation"
        >
          <MenuIcon className="size-4" />
        </button>
      ) : null}

      <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
        <ol className="flex items-center gap-1.5 truncate text-[13px]">
          {breadcrumbs.map((crumb, index) => (
            <li key={`${crumb.label}-${index}`} className="flex items-center gap-1.5 min-w-0">
              {index > 0 ? (
                <span className="text-border-strong">/</span>
              ) : null}
              {crumb.href ? (
                <Link
                  href={crumb.href}
                  className="truncate text-text-muted hover:text-text"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span className="truncate font-medium text-text">{crumb.label}</span>
              )}
            </li>
          ))}
        </ol>
      </nav>

      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={searchOpen}
        aria-controls={searchOpen ? "ws-search-dialog" : undefined}
        className="hidden sm:inline-flex h-9 min-w-[220px] items-center gap-2 rounded-[6px] border border-border-strong bg-surface-subtle px-3 text-sm text-text-muted hover:border-border-strong hover:bg-surface"
      >
        <Search className="size-4" />
        <span className="flex-1 text-left">Search WorkSphere</span>
        <kbd className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-text-subtle">
          /
        </kbd>
      </button>

      {canCreateProject ? (
        <Menu
          label="Create"
          align="end"
          trigger={(props) => (
            /*
             * A plain button rather than `Button`: Menu's trigger contract
             * hands back a `ref`, and `Button` does not forward refs. The
             * classes mirror Button's primary/sm so the topbar keeps one
             * visual language.
             */
            <button
              {...props}
              type="button"
              className="inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] bg-primary px-2.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] transition-colors hover:bg-primary-hover active:bg-primary-active"
            >
              <Plus className="size-3.5" />
              <span className="hidden sm:inline">Create</span>
            </button>
          )}
        >
          {(close) => (
            <MenuItem
              icon={<FolderPlus className="size-3.5" />}
              onSelect={() => {
                close();
                router.push("/projects/new");
              }}
            >
              New project
            </MenuItem>
          )}
        </Menu>
      ) : null}

      <Link
        href="/notifications"
        className="relative inline-flex size-8 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle hover:text-text"
        aria-label="Notifications"
      >
        <Bell className="size-4" />
        <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-danger" />
      </Link>

      <Menu
        label="Help"
        align="end"
        trigger={(props) => (
          <button
            {...props}
            type="button"
            aria-label="Help"
            className="hidden md:inline-flex size-8 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-subtle hover:text-text"
          >
            <CircleHelp className="size-4" />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              icon={<FileText className="size-3.5" />}
              onSelect={() => {
                close();
                router.push("/privacy");
              }}
            >
              Privacy policy
            </MenuItem>
            <MenuItem
              icon={<ShieldCheck className="size-3.5" />}
              onSelect={() => {
                close();
                router.push("/terms");
              }}
            >
              Terms &amp; conditions
            </MenuItem>
          </>
        )}
      </Menu>

      <UserMenu user={user} />

      {/* Mounted per open: each session with the dialog starts from clean
          state (empty query, fresh project list) without a reset effect. */}
      {searchOpen ? (
        <SearchDialog onClose={() => setSearchOpen(false)} />
      ) : null}
    </header>
  );
}

/**
 * Account menu — the only sign-out affordance in the shell.
 *
 * Sign-out has to be a client interaction: it clears the bearer token and then
 * navigates, so the server never re-renders a protected page with a session the
 * user has just abandoned.
 */
function UserMenu({
  user,
}: {
  user: { name: string; initials: string };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function handleSignOut() {
    setBusy(true);
    try {
      await authService.signOut();
    } catch {
      // The local session is cleared either way — `signOut` clears it in a
      // `finally` — so a failed server call must not trap the user in the app.
    } finally {
      setBusy(false);
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <Menu
      label="Account"
      trigger={(props) => (
        <button
          {...props}
          type="button"
          aria-label="Account menu"
          className="flex items-center gap-2 rounded-[6px] p-0.5 hover:bg-surface-subtle"
        >
          <Avatar initials={user.initials} title={user.name} />
          <ChevronDown className="size-3.5 text-text-muted" />
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>{user.name}</MenuLabel>
          <MenuItem
            onSelect={() => {
              close();
              void handleSignOut();
            }}
            disabled={busy}
            icon={<LogOut className="size-3.5" />}
          >
            {busy ? "Signing out…" : "Sign out"}
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-text leading-tight">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 text-sm text-text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
