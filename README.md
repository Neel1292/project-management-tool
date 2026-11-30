# WorkSphere

**Your Projects. Your Team. One Workspace.**

WorkSphere is a professional project management platform for Project Managers, Team Leads, and team members. It provides a global organization workspace and dedicated project workspaces for tasks, boards, vault, documents, integrations, and more.

## Repository structure

```
├── docs/          # Product source of truth
├── frontend/      # Next.js application
├── backend/       # Express HTTP API (Phase 21+)
├── docker/        # Reserved (Phase 24)
└── README.md
```

## Documentation

Read before significant work:

1. [docs/PR.md](docs/PR.md) — product requirements  
2. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — architecture  
3. [docs/SECURITY.md](docs/SECURITY.md) — encryption + MFA, in plain language  
4. [docs/RULES.md](docs/RULES.md) — coding & UI rules  
5. [docs/DESIGN.md](docs/DESIGN.md) — design system  
6. [docs/MEMORY.md](docs/MEMORY.md) — current progress  
7. [docs/PHASES.md](docs/PHASES.md) — implementation order  

## Backend

The API must be running before the frontend will show data.

```bash
cd backend
npm install
cp .env.example .env      # then set SEED_PASSWORD
npm run dev               # http://localhost:4000
```

| Command | Purpose |
|---|---|
| `npm run dev` | Watch mode |
| `npm start` | Run once |
| `npm test` | The test suite — 203 checks, no server needed |
| `npm run test:watch` | Re-run affected tests on save |
| `npm run test:domain` | Just the pure domain logic (fastest) |
| `npm run test:api` | Just the HTTP contract and security suites |
| `npm run typecheck` | Type check |
| `npm run smoke` | Assert the API contract against a **running** server |
| `npm run smoke:security` | Assert encryption at rest + MFA + SSO enforcement |
| `npm run data:reset` | Re-seed the datastore from the Phase 1–20 fixtures |

`npm test` is the gate you run on every change. It boots the real app in-process
on a random port with a throwaway datastore, so it needs no running server and
cannot touch your real data.

`smoke` and `smoke:security` are a different tool: they check a **live** server
over real HTTP, which is what you want after deploying or when debugging the
running stack. Because they drive every rate-limited route repeatedly, start the local server
with limiters off or they will be throttled:

```powershell
$env:RATE_LIMITS_ENABLED = "0"   # local tooling only; production forces limits on
npm start --prefix backend
```

`SEED_PASSWORD` assigns the same password to every seeded demo account. Quote the
value — an unquoted `#` starts a comment and silently truncates it. Leave it empty
to disable password login; the dev-session bootstrap still works.

Vault secrets are encrypted at rest with AES-256-GCM envelope encryption. Set
`VAULT_MASTER_KEY` (32 bytes, base64 or 64 hex characters) before deploying
anywhere real — without it, development generates a key into `DATA_DIR/master.key`
and production refuses to start. See [docs/SECURITY.md](docs/SECURITY.md).

Verify a running stack with `GET /api/health`, then `npm run smoke` and
`npm run smoke:security`.

## Frontend

```bash
cd frontend
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Point it at a different API
host with `NEXT_PUBLIC_API_URL` (defaults to `http://localhost:4000/api`).

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm test` | The test suite — 115 checks |
| `npm run test:watch` | Re-run on save |
| `npm run lint` | ESLint |
| `npm run typecheck` | Type check |

## Navigation

WorkSphere has two shells, and the route decides which one you get.

| Route | Shell |
|---|---|
| `/dashboard`, `/my-work`, `/projects`, `/team`, `/documents`, `/reports`, `/integrations`, `/notifications`, `/settings/**` | Common workspace |
| `/projects/[projectId]/**` | Project workspace |

Inside a project the sidebar switches to that project's own destinations
(Overview, Board, Tasks, Vault, Documents, Announcements, Activity,
Integrations, Setup Guide, Project Settings) plus a single **Back to Workspace**
link at the bottom, which returns to `/dashboard`. There is no competing Dashboard
inside a project — Overview is the landing page.

Routes are declared once, in `frontend/src/lib/navigation.ts`. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#navigation-rules).

## Branding

| | |
|---|---|
| **Name** | WorkSphere |
| **Tagline** | Your Projects. Your Team. One Workspace |
