# T2 tenant ownership migration preflight

This command is a **read-only diagnostic**, not a migration and not proof of tenant isolation. It never assigns an organization, inserts membership, deletes data, updates records, builds indexes or changes schema metadata.

## Usage

From `backend/`, with access to the **intended** MongoDB database and a read-only MongoDB user:

```bash
npm run tenant:preflight -- --dry-run
```

The exact `--dry-run` argument is mandatory. It writes JSON counts to stdout and errors to stderr. Confirm `MONGODB_URI` and `MONGO_DB_NAME` point at the expected database before running. Do not share the underlying connection string.

## Counts reported

- `total`: all records in a reviewed collection
- `owned`: records with a nonempty string `organizationId`
- `missingOwner`: no `organizationId` field
- `invalidOwner`: owner field exists but is not a nonempty string
- `unknownOrganization`: owner ID does not resolve to an `organizations._id`
- `orphanMemberships`: membership references a nonexistent user or organization
- `nonActiveMemberships`: membership status differs from `active` (informational, not inherently an error)
- `crossTenantProjectReferences`: child records with a projectId pointing to a nonexistent project or one with a different organization ID

The collection scope is intentionally limited to projects, tasks, documents, announcements and activity. It **does not audit** vault secrets, audit logs, notifications, sessions, integrations, role assignments, identity data or all other collection ownership relationships. All output is aggregate counts; no document IDs, user emails or secrets are printed.

## Operator gate before a future write migration

1. Snapshot/back up the database and confirm that a tested restore exists.
2. Review this preflight report and determine an **explicit, verified** organization mapping for every legacy record and dependent resource. No guessing owner from project manager, user role or first organization.
3. Audit the remaining collections and cross-resource references, including secret/vault scope and all background jobs.
4. Prepare an independently reviewed, transaction-aware migration with backups, dry-run diff, reconciliation totals, pause/resume, and rollback plan.
5. Keep the public production-signup block from PR #14 enabled until tenant-scoped API authorization and full cross-tenant tests pass.

**This PR performs steps of diagnosis only.** Never turn a report with a nonzero missingOwner count into an automatic backfill.
