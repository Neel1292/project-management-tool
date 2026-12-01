# T2 — explicit tenant ownership mapping review

**This is an operator-only, read-only review. It is NOT a migration.** It writes no MongoDB records, does not construct memberships, does not assign owners, does not alter indexes or enable production registration.

## Prerequisites

1. Review the aggregate output of `npm run tenant:preflight -- --dry-run`.
2. Identify each existing project's correct tenant from **externally verified ownership evidence**. Never infer it from the project manager, first administrator, email domain, or record order.
3. Prepare the JSON manifest privately on the operator workstation. Never commit the filled-in manifest or customer IDs to Git.
4. Use a read-only MongoDB account and explicitly verify `MONGODB_URI` and `MONGO_DB_NAME`.

## Manifest schema

The *shape* (using placeholders only) is:

```json
{
  "schema": "worksphere-tenant-mapping-v1",
  "projectAssignments": [
    { "projectId": "<verified-project-id>", "organizationId": "<verified-organization-id>" }
  ]
}
```

Every existing project requires exactly one mapping. The destination organization must already exist. The manifest validator rejects unknown top-level fields, unexpected per-row fields, empty identifiers and malformed shapes.

## Run the read-only review

From `backend/`:

```bash
npm run tenant:mapping-review -- --dry-run --manifest=/secure/path/mapping.json
```

The report includes **aggregate counts only**: total projects, mapped/missing projects, duplicate mappings, unknown project or organization references, conflicts with existing ownership, and dangling child references. Neither the submitted mappings nor individual document IDs are printed.

The report **always sets `readyForWriteMigration: false`**, regardless of counts. A zero-error report is not a green light for an automatic write migration.

## Before any future write migration

- Verify backup and restoration capability on a disposable environment.
- Reconcile identity/user memberships independently; project assignments alone are insufficient.
- Extend explicit mapping to task comments, vault encryption AAD, common secrets, audit logs, integrations, sessions, and notifications. Do not rely on a single `organizationId` field for every ownership relationship.
- Prepare and separately review a transaction-safe migration, phased indexes, dry-run diff, rollback plan, and post-write reconciliation.
- Confirm the existing global unique project-key index strategy before enabling duplicate keys across organizations.
- Complete cross-tenant HTTP authorization tests and keep production public signup blocked until the end-to-end tenant boundary is established.

This command is diagnostic; **do not run write migrations or deploy live changes as a side effect of approving this PR**.
