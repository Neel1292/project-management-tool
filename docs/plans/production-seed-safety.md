# Production seed safety — implementation note

## Background
The server starts with MongoDB and previously called `seedIfEmpty()` in every environment. On a fresh production database this created the public/demo Phase 1–20 accounts, projects and vault fixtures.

## New behavior
- If MongoDB already has users or a nonzero schema version, `seedIfEmpty()` continues without seeding.
- A fresh database in `NODE_ENV=production` now **fails to start**, rather than creating fixture accounts.
- A fresh development/test database can continue to receive demo fixtures. `SEED_PASSWORD` should remain development-only.
- `resetDatabase()` refuses `NODE_ENV=production`, including when called directly.
- The previously obsolete `npm run data:reset` script now uses MongoDB; it refuses to run without an exact database name and explicit flag.
- `data:reset` supports only `worksphere_dev`, `worksphere_local`, `worksphere_staging_test` or names beginning with `worksphere_test_` and an additional suffix. All other names are refused.

## Explicit destructive development reset
Only on a throwaway developer MongoDB replica-set database:
```sh
# Set MONGODB_URI and MONGO_DB_NAME in backend/.env first.
npm run data:reset -- --confirm-db worksphere_local --allow-fixture-reset
```
**This irreversibly deletes** all users, projects, tasks, sessions and vault entries in the confirmed database. Do not run it against any database containing real data. A production process will refuse even with matching arguments.

## Production onboarding blocker
A fresh production database cannot accept requests until a separately reviewed initial-owner/bootstrap process is implemented. Do not bypass this guard by enabling demo seeding. Configure real email delivery, correct MongoDB permissions, key management and an approved first-admin enrollment flow before deployment.

## Validation
Pure policy tests were added to `backend/src/database/seeds/seed-policy.test.ts`. Database integration tests and runtime verification still require a disposable MongoDB replica set. No data reset or migration was executed in creating this change.

## Follow-up
The tracked Git backup/key exposure remains a separate critical incident response task: preserve needed data outside the repository, rotate secrets and coordinate Git history remediation.
