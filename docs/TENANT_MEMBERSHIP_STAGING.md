# T2: non-privileged membership staging

This library-only migration prepares **disabled** membership rows from a separately verified manifest. It cannot activate any membership, assign admin/project-manager/team-lead roles, alter a global user role, or enable public production signup.

## What is staged

The `worksphere-staged-memberships-v1` manifest contains an explicit array of `{ organizationId, userId, role }` records. The only permitted roles are `member` and `viewer`. All inserts use `status: "disabled"`. No membership is inferred from email domain, legacy `orgRole`, project managers, or the first organization.

The input is strictly validated. The migration rejects duplicate organization/user pairs, ambiguous IDs, unknown users/organizations, conflicting or active existing memberships, mismatched database names and unapproved manifest digests. A rerun with the same disabled records is a no-op.

## Safety and transaction boundary

This is an exported `stageApprovedMemberships()` function with **no CLI, HTTP endpoint, startup hook or scheduler integration**. It is not enabled against any production database.

The operator approval object includes `backupRestoredAndVerified`, the expected database name and a SHA-256 fingerprint of the reviewed manifest. These are programmatic checks, **not independent proof** a safe backup exists. All existence and conflict checks, inserts and reconciliations occur within a MongoDB replica-set transaction. A conflict aborts the transaction. The component permits at most 1,000 manifest rows in one transaction.

Before any operational use, independently verify a restorable backup, confirm verified user-to-tenant evidence, schedule a maintenance window, approve the complete mapping and test restoration. Do not commit filled manifests or connection strings.

## What this does not solve

- **Active membership provisioning:** No one gains access through these disabled rows. Separately implement secure account onboarding, invitation verification and audited membership activation, with least privilege.
- **Tenant-scoped authentication:** Sessions still need active tenant resolution and continuous membership checks.
- **Other ownership:** Vault ciphertext/AAD, global/common secrets, notifications, integrations, audit and per-tenant settings require separate handling.
- **Authorization and frontend:** Existing unscoped APIs are not tenant-safe. Frontend tenant selection and onboarding have not been implemented.

Do not remove the production public-signup guard until tenant-aware HTTP authorization and adversarial cross-tenant tests pass. This PR must not trigger any live migration or deployment.
