import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PasswordInput } from "./PasswordInput";

/**
 * The password field's reveal toggle.
 *
 * ## What is worth testing here
 * Not that a button renders — that the *default is private* and stays that way.
 * A field that starts visible, or whose toggle silently does nothing, is worse
 * than having no toggle at all: the user believes it is masked.
 *
 * So the tests pin down three things: it starts masked, the toggle actually
 * changes what is in the DOM, and the accessible name describes what the button
 * will *do* rather than what it currently is.
 */

describe("PasswordInput", () => {
  it("starts masked", () => {
    render(<PasswordInput label="Password" name="password" />);

    // The regression this guards: a toggle is only safe if "off" is the default.
    expect(
      (screen.getByLabelText("Password") as HTMLInputElement).type,
    ).toBe("password");
  });

  it("reveals on click and hides again", () => {
    render(<PasswordInput label="Password" name="password" />);
    const field = screen.getByLabelText("Password") as HTMLInputElement;

    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(field.type).toBe("text");

    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(field.type).toBe("password");
  });

  it("keeps each field's visibility independent", () => {
    // "New password" is usually the one you reveal to check a typo, while the
    // confirm field stays masked — a shared toggle would force both open.
    //
    // The click is scoped to the first field's own subtree: both toggles carry
    // the same accessible name, so an unscoped `getByRole` finds two.
    render(
      <>
        <PasswordInput label="New password" name="password" />
        <PasswordInput label="Confirm password" name="confirm" />
      </>,
    );

    const newPasswordField = screen.getByLabelText(
      "New password",
    ) as HTMLInputElement;
    const toggle = within(
      newPasswordField.parentElement!.parentElement!,
    ).getByRole("button");

    fireEvent.click(toggle);

    expect(newPasswordField.type).toBe("text");
    expect(
      (screen.getByLabelText("Confirm password") as HTMLInputElement).type,
    ).toBe("password");
  });

  it("never submits the form it sits in", () => {
    // `type="button"` is the whole reason this is a component rather than an
    // inline icon: an accidental `type="submit"` would fire the sign-in request.
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <PasswordInput label="Password" name="password" />
      </form>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("still honours label, error and name from Input", () => {
    // PasswordInput is a thin composition — it must not fork Input's contract.
    render(
      <PasswordInput
        label="Password"
        name="password"
        error="Incorrect password."
      />,
    );

    expect(screen.getByLabelText("Password")).toBeDefined();
    expect(screen.getByRole("alert").textContent).toBe("Incorrect password.");
    expect(screen.getByLabelText("Password").getAttribute("name")).toBe(
      "password",
    );
  });
});
