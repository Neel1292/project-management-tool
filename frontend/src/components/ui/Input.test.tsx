import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Input } from "./Input";

/**
 * Structural invariants of the shared field.
 *
 * ## Why these are assertions rather than eyeballing the page
 * Both bugs pinned below were *invisible* to the suite: jsdom has no layout
 * engine, so a field rendering at the wrong width looks identical to one
 * rendering correctly. The class and the attribute are the only proxies
 * available, which makes them worth locking even though asserting on a class is
 * normally something to avoid.
 *
 *   - missing `w-full`  → input fell back to intrinsic width while its `relative`
 *                         wrapper stayed full-width, pushing the trailing
 *                         adornment *outside* the field
 *   - missing `htmlFor` → label rendered, control unassociated, so
 *                         `getByLabelText` and screen readers found nothing
 */

describe("Input", () => {
  it("stretches to fill its row", () => {
    render(<Input label="Email" name="email" />);

    // Without this the field shrinks to the browser's intrinsic input width.
    expect(
      screen.getByLabelText("Email").className,
    ).toContain("w-full");
  });

  it("associates the label even when the field has no name", () => {
    // The vault and MFA editors both render labelled fields with no `name`.
    // Deriving the id from `name` alone left `htmlFor` empty and detached the
    // label from its control — 18 tests caught it only after the wrapping
    // `<label>` was removed.
    render(<Input label="Secret name" />);

    const field = screen.getByLabelText("Secret name") as HTMLInputElement;
    expect(field.id).toBeTruthy();
    expect(field.id).toBe(
      (screen.getByText("Secret name") as HTMLLabelElement).htmlFor,
    );
  });

  it("reserves a gutter when an adornment is present", () => {
    const { rerender } = render(<Input label="Email" name="email" />);
    expect(
      (screen.getByLabelText("Email") as HTMLInputElement).className,
    ).not.toContain("pr-10");

    rerender(<Input label="Email" name="email" trailing={<span>icon</span>} />);

    // The gutter and the adornment must be agreed upon, or the icon lands on
    // top of the typed value.
    const field = screen.getByLabelText("Email") as HTMLInputElement;
    expect(field.className).toContain("pr-10");
    expect(screen.getByText("icon")).toBeDefined();
  });
});
