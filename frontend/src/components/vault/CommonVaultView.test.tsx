import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CommonVaultView } from "./CommonVaultView";
import type { VaultItemMeta } from "@/lib/types";

/**
 * The Common Secret Vault screen.
 *
 * Two things are under test, and they are deliberately separate:
 *
 * 1. **The shared editor dialog behaves here exactly as it does in the project
 *    vault.** The form state is derived from *which* dialog is open, and
 *    getting that wrong is silent and nasty — a member edits secret A, cancels,
 *    opens secret B, and finds A's name in the field. These transitions are
 *    therefore asserted on this screen too, not merely trusted to the shared
 *    component's own tests: this screen is what wires the dialog to
 *    `commonVaultService`, and that wiring is the part only this file can see.
 *
 * 2. **The screen is organization-scoped, not project-scoped.** No project id
 *    is passed in or rendered, and the affordances track the caller's
 *    organization-role permissions: no "Add Secret" without create, and a hard
 *    stop when view is denied.
 *
 * No service is called in these tests, so no stubbing is needed: form state
 * lives entirely in the component, and the mutation paths are covered by the
 * backend suite.
 */

/** A shared secret: note there is no `projectId` anywhere. */
const SHARED_A: VaultItemMeta = {
  id: "cvault-a",
  name: "AWS Root Account",
  type: "credential",
  environment: "production",
  ownerId: "user-5",
  updatedAt: "2026-10-01T09:00:00.000Z",
  updatedById: "user-5",
  pinned: true,
  description: "Organization-wide cloud root",
};

const SHARED_B: VaultItemMeta = {
  id: "cvault-b",
  name: "Slack Admin Token",
  type: "token",
  environment: "staging",
  ownerId: "user-1",
  updatedAt: "2026-09-01T09:00:00.000Z",
  updatedById: "user-1",
  pinned: false,
};

const ALL_PERMISSIONS = {
  canView: true,
  canReveal: true,
  canCreate: true,
  canEdit: true,
  canDelete: true,
};

/** Renders the Common Vault with both secrets listed. */
function renderVault(
  permissions: typeof ALL_PERMISSIONS = ALL_PERMISSIONS,
) {
  return render(
    <CommonVaultView
      initialItems={[SHARED_A, SHARED_B]}
      users={[]}
      permissions={permissions}
    />,
  );
}

/**
 * Opens the editor for one secret.
 *
 * Every row's edit button carries the same label, so the row is located by the
 * secret's name and the button found inside it — otherwise the test would edit
 * whichever row came first.
 */
async function openEditor(secretName: string) {
  const row = (await screen.findByText(secretName)).closest("tr");
  expect(row).not.toBeNull();
  fireEvent.click(
    within(row as HTMLElement).getByRole("button", { name: /edit secret/i }),
  );
  await screen.findByRole("dialog");
}

/** Opens the "add" dialog. */
async function openCreate() {
  fireEvent.click(screen.getByRole("button", { name: /^add secret$/i }));
  await screen.findByRole("dialog");
}

/** Clicks a button inside the open dialog. */
function clickInDialog(label: RegExp): void {
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: label }),
  );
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
 * "Reveal value" and "Copy value", so an unscoped search for /value/i would
 * match several elements and the failure would be about the page, not the form.
 */
function field(label: RegExp) {
  return within(screen.getByRole("dialog")).getByLabelText(label) as HTMLInputElement &
    HTMLSelectElement &
    HTMLTextAreaElement;
}

function nameField(): HTMLInputElement {
  return field(/name/i) as HTMLInputElement;
}

function selectValue(label: RegExp): string {
  return field(label).value;
}

function valueField(): HTMLTextAreaElement {
  return field(/value/i) as HTMLTextAreaElement;
}

describe("the editor for a new shared secret", () => {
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

    expect(screen.queryByDisplayValue("AWS Root Account")).toBeNull();
    expect(screen.queryByDisplayValue("Slack Admin Token")).toBeNull();
  });
});

describe("the editor for an existing shared secret", () => {
  it("pre-fills the metadata from that secret", async () => {
    renderVault();
    await openEditor("AWS Root Account");

    expect(nameField().value).toBe("AWS Root Account");
    expect(selectValue(/^type$/i)).toBe("credential");
    expect(selectValue(/^environment$/i)).toBe("production");
  });

  it("leaves the value empty, because it is fetched only on demand", async () => {
    // The point of a vault: the secret is never sitting in a form field.
    renderVault();
    await openEditor("AWS Root Account");

    expect(valueField().value).toBe("");
  });
});

describe("state never leaks between dialogs", () => {
  it("shows the newly chosen secret, not a blend of the two", async () => {
    renderVault();

    await openEditor("AWS Root Account");
    expect(nameField().value).toBe("AWS Root Account");
    await cancelDialog();

    await openEditor("Slack Admin Token");

    expect(nameField().value).toBe("Slack Admin Token");
    expect(selectValue(/^environment$/i)).toBe("staging");
  });

  it("discards unsaved edits when the dialog is reopened", async () => {
    renderVault();

    await openEditor("AWS Root Account");
    fireEvent.change(nameField(), { target: { value: "Half-finished edit" } });
    await cancelDialog();

    await openEditor("AWS Root Account");

    expect(nameField().value).toBe("AWS Root Account");
  });

  it("does not keep a typed name when moving from create to edit", async () => {
    renderVault();

    await openCreate();
    fireEvent.change(nameField(), { target: { value: "Something new" } });
    await cancelDialog();

    await openEditor("Slack Admin Token");

    expect(nameField().value).toBe("Slack Admin Token");
  });

  it("does not keep an edited value when moving to another secret", async () => {
    renderVault();

    await openEditor("AWS Root Account");
    fireEvent.change(valueField(), {
      target: { value: "typed_by_hand_not_real" },
    });
    await cancelDialog();

    await openEditor("Slack Admin Token");

    // A half-typed value from one secret must never be saved over another.
    expect(valueField().value).toBe("");
  });
});

describe("organization-scoped affordances", () => {
  it("lists both shared secrets with no project anywhere", async () => {
    // The whole point of the feature: these belong to the workspace, so
    // nothing project-shaped should be rendered.
    const { container } = renderVault();

    expect(await screen.findByText("AWS Root Account")).not.toBeNull();
    expect(screen.getByText("Slack Admin Token")).not.toBeNull();
    expect(container.textContent).not.toMatch(/proj-/i);
  });

  it("disables the add button when the org role cannot create", async () => {
    // Mirrors the project vault: the affordance stays visible but inert, so a
    // member can see that the capability exists without being able to use it.
    renderVault({ ...ALL_PERMISSIONS, canCreate: false });

    const addButton = screen.getByRole("button", { name: /^add secret$/i });
    expect(addButton).toHaveProperty("disabled", true);
  });

  it("still lists secrets to a member who may only view", async () => {
    renderVault({
      canView: true,
      canReveal: false,
      canCreate: false,
      canEdit: false,
      canDelete: false,
    });

    expect(await screen.findByText("AWS Root Account")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: /^add secret$/i }),
    ).toHaveProperty("disabled", true);
  });

  it("stops outright when the org role cannot view", () => {
    renderVault({
      canView: false,
      canReveal: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
    });

    expect(screen.getByText(/access denied/i)).not.toBeNull();
    expect(screen.queryByText("AWS Root Account")).toBeNull();
  });
});
