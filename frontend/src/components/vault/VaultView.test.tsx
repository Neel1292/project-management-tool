import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { VaultView } from "./VaultView";
import type { VaultItem } from "@/lib/types";

/**
 * The vault list and its editor dialog.
 *
 * This file exists because the editor's form state is derived from *which
 * dialog is open*, and getting that wrong is silent and nasty: a member edits
 * secret A, cancels, opens secret B, and finds A's name sitting in the field.
 *
 * So the tests concentrate on the transitions that could leak state:
 *
 *   open create → blank form with safe defaults
 *   open edit A → A's metadata, never a secret value
 *   switch A → B  → B's metadata, not a blend of the two
 *   cancel        → reopened dialog is back to a clean form
 *
 * No service is called, so no stubbing is needed: the form state lives entirely
 * in the component.
 */

/** Two secrets with clearly different metadata, so a mix-up would be visible. */
const SECRET_A: VaultItem = {
  id: "vault-a",
  projectId: "proj-1",
  name: "Stripe Live Key",
  type: "api_key",
  environment: "production",
  ownerId: "user-1",
  updatedAt: "2026-10-01T09:00:00.000Z",
  updatedById: "user-1",
  pinned: true,
  description: "Charge API",
};

const SECRET_B: VaultItem = {
  id: "vault-b",
  projectId: "proj-1",
  name: "Staging Token",
  type: "token",
  environment: "staging",
  ownerId: "user-2",
  updatedAt: "2026-09-01T09:00:00.000Z",
  updatedById: "user-2",
  pinned: false,
  description: "Sandbox only",
};

const PERMISSIONS = {
  canView: true,
  canReveal: true,
  canCreate: true,
  canEdit: true,
  canDelete: true,
};

/** Renders the vault with both secrets listed. */
function renderVault() {
  return render(
    <VaultView
      projectId="proj-1"
      initialItems={[SECRET_A, SECRET_B]}
      users={[]}
      permissions={PERMISSIONS}
    />,
  );
}

/**
 * Opens the editor for one secret.
 *
 * Every row's edit button carries the same `aria-label`, so the row is located
 * by the secret's name and the button is found inside it. Without that scoping
 * the test would be editing whichever row happened to come first.
 */
async function openEditor(secretName: string) {
  const row = (await screen.findByText(secretName)).closest("tr");
  expect(row).not.toBeNull();
  fireEvent.click(within(row as HTMLElement).getByRole("button", { name: /edit secret/i }));
  await screen.findByRole("dialog");
}

/** Opens the "add" dialog. */
async function openCreate() {
  fireEvent.click(screen.getByRole("button", { name: /^add secret$/i }));
  await screen.findByRole("dialog");
}

/** Clicks a button inside the open dialog. */
function clickInDialog(label: RegExp): void {
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: label }));
}

/** Closes the dialog and waits for it to disappear. */
async function cancelDialog() {
  clickInDialog(/cancel/i);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

/**
 * A form field inside the dialog.
 *
 * Scoped to the dialog on purpose: the list behind it has buttons labelled
 * "Reveal value" and "Copy value", so an unscoped search for /value/i matches
 * several elements and the failure would be about the page, not the form.
 */
function field(label: RegExp): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement {
  return within(screen.getByRole("dialog")).getByLabelText(label) as
    HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement;
}

/** The dialog's name input. */
function nameField(): HTMLInputElement {
  return field(/name/i) as HTMLInputElement;
}

/** The current value of one of the dialog's selects. */
function selectValue(label: RegExp): string {
  return (field(label) as HTMLSelectElement).value;
}

/** The dialog's secret-value textarea. */
function valueField(): HTMLTextAreaElement {
  return field(/value/i) as HTMLTextAreaElement;
}

describe("the editor for a new secret", () => {
  it("starts blank with safe defaults", async () => {
    renderVault();
    await openCreate();

    expect(nameField().value).toBe("");
    expect(selectValue(/^type$/i)).toBe("api_key");
    expect(selectValue(/^environment$/i)).toBe("development");
    expect(valueField().value).toBe("");
  });

  it("shows no existing secret's details", async () => {
    renderVault();
    await openCreate();

    expect(screen.queryByDisplayValue("Stripe Live Key")).toBeNull();
    expect(screen.queryByDisplayValue("Staging Token")).toBeNull();
  });
});

describe("the editor for an existing secret", () => {
  it("pre-fills the metadata from that secret", async () => {
    renderVault();
    await openEditor("Stripe Live Key");

    expect(nameField().value).toBe("Stripe Live Key");
    expect(selectValue(/^type$/i)).toBe("api_key");
    expect(selectValue(/^environment$/i)).toBe("production");
  });

  it("leaves the value empty, because it is fetched only on demand", async () => {
    // The point of a vault: the secret is never sitting in a form field.
    renderVault();
    await openEditor("Stripe Live Key");

    expect(valueField().value).toBe("");
  });

  it("loads a different secret's metadata for a different secret", async () => {
    renderVault();
    await openEditor("Staging Token");

    expect(nameField().value).toBe("Staging Token");
    expect(selectValue(/^type$/i)).toBe("token");
    expect(selectValue(/^environment$/i)).toBe("staging");
  });
});

describe("state never leaks between dialogs", () => {
  it("shows the newly chosen secret, not a blend of the two", async () => {
    renderVault();

    await openEditor("Stripe Live Key");
    expect(nameField().value).toBe("Stripe Live Key");
    await cancelDialog();

    await openEditor("Staging Token");

    expect(nameField().value).toBe("Staging Token");
    expect(selectValue(/^environment$/i)).toBe("staging");
  });

  it("discards unsaved edits when the dialog is reopened", async () => {
    renderVault();

    await openEditor("Stripe Live Key");
    // Type something, then walk away without saving.
    fireEvent.change(nameField(), { target: { value: "Half-finished edit" } });
    await cancelDialog();

    await openEditor("Stripe Live Key");

    expect(nameField().value).toBe("Stripe Live Key");
  });

  it("does not keep a typed name when moving from create to edit", async () => {
    renderVault();

    await openCreate();
    fireEvent.change(nameField(), { target: { value: "Something new" } });
    await cancelDialog();

    await openEditor("Staging Token");

    expect(nameField().value).toBe("Staging Token");
  });

  it("does not keep an edited value when moving to another secret", async () => {
    renderVault();

    await openEditor("Stripe Live Key");
    fireEvent.change(valueField(), { target: { value: "sk_live_typed_by_hand" } });
    await cancelDialog();

    await openEditor("Staging Token");

    // A half-typed value from one secret must never be saved over another.
    expect(valueField().value).toBe("");
  });
});