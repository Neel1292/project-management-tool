import { cleanup } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, vi } from "vitest";

/**
 * Global test setup.
 *
 * Three jobs, all about removing noise rather than adding capability:
 *
 * 1. **Unmount between tests.** `render` appends to `document.body`, so without
 *    this the second test in a file would find two copies of every form and
 *    fail with "found multiple elements". Testing Library can register this
 *    automatically, but only when Vitest's `globals` are enabled; this project
 *    imports `describe`/`it`/`expect` explicitly, so cleanup is wired up here.
 * 2. **Replace Next.js navigation.** The real `next/navigation` needs a server
 *    runtime that does not exist in jsdom. Components still render normally —
 *    only the router is faked, and the fake records calls so a test can assert
 *    that a redirect actually happened.
 * 3. **Provide `navigator.clipboard`.** jsdom ships no clipboard, and several
 *    components offer "copy the setup key" or "copy recovery codes".
 */

/* ------------------------------------------------------------ lifecycle -- */

afterEach(() => {
  cleanup();
});

/* ------------------------------------------------------------ navigation -- */

const push = vi.fn();
const replace = vi.fn();
const refresh = vi.fn();
const back = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push,
    replace,
    refresh,
    back,
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/test",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
}));

/**
 * `next/link` becomes a plain anchor.
 *
 * Every prop is forwarded. That matters more than it looks: an earlier version
 * of this mock passed through only `href` and `children`, which silently
 * discarded `aria-current`, `aria-label`, `title` and `className` — so tests
 * asserting on active styling or on an accessible name for a collapsed item
 * would have failed for reasons that had nothing to do with the component.
 * A mock must not be able to hide a real regression.
 */
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children?: unknown;
    href?: string;
  }) => createElement("a", { href: href ?? "", ...rest }, children as ReactNode),
}));

/* ---------------------------------------------------------------- browser -- */

if (!navigator.clipboard) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    configurable: true,
  });
}

/** The recorded `router.push` calls, so any test can inspect navigation. */
export const navigation = { push, replace, refresh, back };