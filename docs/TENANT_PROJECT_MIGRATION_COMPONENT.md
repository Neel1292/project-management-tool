# T2 — transactional project ownership migration component

This is a **narrow, independently testable migration component**, not a ready-to-run production migration. It assigns only verified `projects.organizationId`. It does **not** migrate tasks, comments, document/vault metadata, encrypted payloads, identity memberships, sessions, settings, or any route authorization.

## Deliberate execution boundary

The migration is an exported backend function, `applyApprovedProjectOwnership()`, with **no package script, HTTP endpoint, startup hook, scheduler, or live operator CLI**. Introducing an executable production command must be a separate reviewed change once the deployment/backup procedure and fuller ownership mapping are approved.

Before attempting that follow-up:

1. Establish the correct organization for **every existing project** using independent evidence. Do not guess from manager, domain, user role or first organization.
2. Prepare a private `worksphere-tenant-mapping-v1` manifest and run `tenant:mapping-review`; investigate all problems.
3. Produce a restorable **MongoDB database snapshot**. Restore to an isolated database and verify the restoration, data counts and representative records. Do not commit a manifest or backup to Git.
4. Independently confirm the expected database name and the SHA-256 of the reviewed canonical mapping. Never echo IDs, full manifests or DB connection strings in CI logs.
5. Schedule a controlled maintenance window with all writes paused. MongoDB replica set transactions are mandatory.
6. Obtain explicit operator approval **outside the repository code**. The approval object accepted by the function is a machine-checkable gate, not evidence that the backup actually exists.
7. Test migration, reconciliation and restoration in an isolated environment first. Stop before any production application switches to tenant-scoped reads.

## Invariants enforced in the component

- A nonempty, fully mapped project inventory with exactly one reviewed owner per project.
- Organization IDs must exist. Already-owned projects can only match the reviewed owner.
- Duplicate, unknown, missing, conflicting or dangling project references cause refusal.
- The approved canonical manifest hash and database name must match exactly.
- Inside one MongoDB transaction, it rechecks the project set and owner state before writing.
- Changes use guarded predicates and reconcile all assigned project owners inside the transaction.
- Repeating the same approved mapping is a no-op; conflicting ownership is never overwritten.
- Errors abort the transaction. No automatic fallback, best-effort partial commit or data erasure.

## Rollback

A failed transaction rolls back automatically. **After a committed transaction**, do not try to undo individual assignments with guessed ownership: restore the previously tested complete database snapshot in a maintenance window, then reconcile counts and ownership checks before reopening writes. This repository change does not implement a restore command or any automatic post-commit rollback.

## Remaining launch gates

Even after project ownership is assigned, **tenant isolation is not active**. Dependent collections, user memberships, per-tenant security settings, encrypted vault AAD/keys, storage paths, integration callbacks, and HTTP authorization all still need carefully staged migration and cross-tenant testing. Global unique project-key indexes also require an independently approved transition to scoped uniqueness. Keep PR #14's production public-signup block enabled.

No production migration, backup, restore or deployment was executed by this PR.
