import type { OrgRole, User } from "@frontend/lib/types";
import { nowIso } from "../domain/ids";
import { assertEmailAvailable, findUser } from "../domain/scope";
import { conflict } from "../http/errors";
import { COLLECTIONS } from "../database/collections";
import { countWhere, updateRecord } from "../database/repositories/repo";
import * as usersRepo from "../database/repositories/users";
import * as audit from "./audit";
import { initialsFor } from "./auth";

/**
 * Organization directory.
 *
 * Reads are open to any authenticated member: the team list is a shared
 * workspace surface, and hiding names from colleagues is a product decision
 * rather than a security one. Writes are guarded by the route layer
 * (`team.manage` / `role.manage`).
 *
 * **This is the exemplar service for the Phase 6 conversion.** The pattern it
 * demonstrates is the one every other service follows:
 *
 *   - `getDb()` / `mutate()` are gone; each function `await`s the repository
 *     calls it needs (`usersRepo`, `scope` helpers) and is itself `async`.
 *   - Object mutation is replaced by an explicit `updateRecord`/`updateUser`
 *     with the changed fields — no hidden writes, no coalesced flush.
 *   - `audit.record` is awaited *after* the durable write, never before.
 *   - Behavior (messages, checks, order) is unchanged: the HTTP contract and
 *     every error string stay byte-identical to the file-store version.
 */

export async function list(): Promise<User[]> {
  // `listUsers` sorts by display name, matching the old
  // `[...getDb().users].sort((a, b) => a.name.localeCompare(b.name))`.
  return usersRepo.listUsers();
}

export async function getById(userId: string): Promise<User> {
  return findUser(userId);
}

/**
 * Changes a member's organization role.
 *
 * Refuses to demote the last remaining admin so an organization cannot be left
 * with nobody able to administer it.
 */
export async function updateOrgRole(
  actor: User,
  userId: string,
  orgRole: OrgRole,
): Promise<User> {
  const user = await findUser(userId);

  if (user.orgRole === orgRole) return user;

  const previousRole = user.orgRole;

  if (previousRole === "admin" && orgRole !== "admin") {
    // The target user is included in the count — `<= 1` therefore means
    // "this is the last admin", exactly as the old array filter did.
    const admins = await countWhere(COLLECTIONS.users, { orgRole: "admin" });
    if (admins <= 1) {
      throw conflict("At least one administrator must remain.");
    }
  }

  await usersRepo.updateUser(userId, { orgRole });
  user.orgRole = orgRole;

  await audit.record({
    userId: actor.id,
    action: "permission.changed",
    summary: `${actor.name} changed ${user.name}'s organization role`,
    resourceType: "user",
    resourceId: user.id,
    resourceLabel: user.email,
    metadata: { from: previousRole, to: orgRole },
  });

  return user;
}

/**
 * Self-service profile edits.
 *
 * Scoped to the acting user on purpose — org role, status and project
 * membership are not editable through this path.
 *
 * `email` is the account's sign-in identity, so it gets the two things a
 * display name does not need: a uniqueness check against every *other* member
 * (409 on collision) and an audit entry recording the old and new address.
 * `initials` is recomputed whenever the name changes so the avatar never
 * disagrees with the name beside it.
 */
export async function updateProfile(
  actor: User,
  patch: {
    name?: string;
    email?: string;
    department?: string;
    avatarUrl?: string;
  },
): Promise<User> {
  const previousEmail = actor.email;
  const email = patch.email;
  const emailChanged =
    email !== undefined && email.toLowerCase() !== previousEmail.toLowerCase();
  if (email !== undefined && emailChanged) {
    await assertEmailAvailable(email, actor.id);
  }

  // Only the fields present in the patch are written — omitting a field means
  // "leave it alone", which is what `$set` of a partial document does.
  const changes: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    changes.name = patch.name;
    changes.initials = initialsFor(patch.name);
    actor.name = patch.name;
    actor.initials = changes.initials as string;
  }
  if (email !== undefined && emailChanged) {
    changes.email = email;
    actor.email = email;
  }
  if (patch.department !== undefined) {
    changes.department = patch.department;
    actor.department = patch.department;
  }
  if (patch.avatarUrl !== undefined) {
    changes.avatarUrl = patch.avatarUrl;
    actor.avatarUrl = patch.avatarUrl;
  }

  if (Object.keys(changes).length > 0) {
    await updateRecord(COLLECTIONS.users, actor.id, changes);
  }

  if (email !== undefined && emailChanged) {
    await audit.record({
      userId: actor.id,
      action: "profile.updated",
      summary: `Changed the sign-in email to ${email}`,
      resourceType: "user",
      resourceId: actor.id,
      resourceLabel: actor.name,
      metadata: { from: previousEmail, to: email },
    });
  }

  return actor;
}

/** Marks a member as recently active; called by the session layer. */
export async function touchActive(user: User): Promise<void> {
  if (Date.now() - new Date(user.lastActive).getTime() < 60_000) return;
  const lastActive = nowIso();
  await usersRepo.updateUser(user.id, { lastActive });
  user.lastActive = lastActive;
}
