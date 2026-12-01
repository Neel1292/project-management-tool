# Phase T2 — project document and activity ownership migration

This PR adds a **library-only** transactional migration component for the MongoDB `documents` and `activity` collections. It is not part of API startup, and it has no HTTP route, scheduler, CLI, or deployment hook.

## Ownership rules

- A project-linked document or activity must reference an existing project with an organization that matches the approved `worksphere-tenant-mapping-v1` manifest. Its owner may be missing or already match; a contradictory owner is rejected.
- A document with `projectId: null` is organization-level data and **cannot inherit a tenant from its uploader**. Such records must **already** contain a verified `organizationId` referencing an existing organization. Otherwise the entire migration refuses to run.
- An activity without a known project cannot be assigned ownership using this component; the operator must review it using a separate provenance-based mapping. A missing or unknown project is not silently ignored.
- The component does not edit the underlying document content or change external file permissions. No binary object storage migration is claimed.

## Safeguards

- Operator must supply the exact target MongoDB database name, a canonical manifest SHA-256, and an assertion of verified backup/restore. The assertion is **not independent proof of a restorable backup**.
- Projects must already have verified tenant ownership, and the approved manifest must cover every project exactly once.
- MongoDB transaction rechecks parent and organization existence, validates child owners, conditionally assigns only missing owners, and reconciles every record before commit.
- Conflicts and orphaned records abort the transaction. Identical reruns are idempotent.
- Up to 1,000 metadata rows per transaction. Larger datasets are refused until a separately approved batching and recovery design is developed.

## Exclusions and rollout requirements

Do not apply this component to `vault_payloads` (encrypted ciphertext/AAD), `common_vault_items`, notifications, audit logs, announcements, integrations, sessions, or membership records. These need different ownership evidence or key-management strategies.

Before any production migration, perform backups and tested restore, verify the full tenant mapping independently, freeze writes, stage a complete dependent-record plan, and obtain explicit operator authorization. No production data has been accessed or modified as part of this PR.

**Production registration remains blocked.** Completing a data migration does not establish tenant-safe service authorization or frontend onboarding. Phase T3/T4 must enforce tenant membership across live routes, repositories, and relevant background jobs.
