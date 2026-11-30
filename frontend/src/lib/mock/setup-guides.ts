import type { SetupGuide } from "@/lib/types";

const sharedVersions = [
  {
    id: "ver-3",
    label: "v1.2",
    updatedAt: new Date(Date.now() - 2 * 86400000).toISOString(),
    authorId: "user-1",
    summary: "Added Windows notes and vault agent troubleshooting.",
  },
  {
    id: "ver-2",
    label: "v1.1",
    updatedAt: new Date(Date.now() - 8 * 86400000).toISOString(),
    authorId: "user-3",
    summary: "Expanded environment variable table.",
  },
  {
    id: "ver-1",
    label: "v1.0",
    updatedAt: new Date(Date.now() - 20 * 86400000).toISOString(),
    authorId: "user-2",
    summary: "Initial project setup guide.",
  },
];

function buildGuide(projectId: string, projectLabel: string): SetupGuide {
  return {
    projectId,
    title: `${projectLabel} Setup Guide`,
    currentVersionId: "ver-3",
    versions: sharedVersions,
    sections: [
      {
        id: "overview",
        title: "Overview",
        blocks: [
          {
            id: "ov-h",
            kind: "heading",
            text: "What this guide covers",
          },
          {
            id: "ov-p",
            kind: "paragraph",
            text: `This WorkSphere setup guide walks engineers through running ${projectLabel} locally, configuring environments, and deploying a staging build. Content is project-owned documentation, not production secrets.`,
          },
          {
            id: "ov-c",
            kind: "callout",
            tone: "info",
            text: "Vault values (API keys, passwords) belong in Project Vault. Reference variable names here; never paste live credentials into the guide.",
          },
        ],
      },
      {
        id: "requirements",
        title: "Requirements",
        blocks: [
          {
            id: "req-h",
            kind: "heading",
            text: "Prerequisites",
          },
          {
            id: "req-l",
            kind: "list",
            items: [
              "Node.js 20 LTS or newer",
              "Docker Desktop 4.x",
              "pnpm or npm 10+",
              "Access to the project vault (for env placeholders)",
              "GitHub read access to the application repository",
            ],
          },
        ],
      },
      {
        id: "local-setup",
        title: "Local Setup",
        blocks: [
          {
            id: "ls-h",
            kind: "heading",
            text: "Clone and bootstrap",
          },
          {
            id: "ls-cmd",
            kind: "command",
            text: "git clone git@github.com:worksphere/cloud-vault-hsm.git && cd cloud-vault-hsm",
          },
          {
            id: "ls-cmd2",
            kind: "command",
            text: "npm install",
          },
          {
            id: "ls-p",
            kind: "paragraph",
            text: "Copy the example environment file, then fill values from Project Vault (Development).",
          },
          {
            id: "ls-cmd3",
            kind: "command",
            text: "cp .env.example .env.local",
          },
        ],
      },
      {
        id: "environment-variables",
        title: "Environment Variables",
        blocks: [
          {
            id: "ev-h",
            kind: "heading",
            text: "Required variables",
          },
          {
            id: "ev-p",
            kind: "paragraph",
            text: "Store real values in Vault. Local `.env.local` should reference Development entries only.",
          },
          {
            id: "ev-code",
            kind: "code",
            language: "bash",
            text: `# .env.local (example names only)
DATABASE_URL=
API_URL=
JWT_SECRET=
REDIS_URL=
VAULT_AGENT_ENDPOINT=`,
          },
          {
            id: "ev-call",
            kind: "callout",
            tone: "warning",
            text: "Do not commit `.env.local`. Rotate any value that accidentally lands in git history.",
          },
        ],
      },
      {
        id: "installation",
        title: "Installation",
        blocks: [
          {
            id: "in-h",
            kind: "heading",
            text: "Install workspace packages",
          },
          {
            id: "in-cmd",
            kind: "command",
            text: "npm run bootstrap",
          },
          {
            id: "in-p",
            kind: "paragraph",
            text: "This installs frontend, API, and shared package dependencies for the monorepo.",
          },
        ],
      },
      {
        id: "database",
        title: "Database",
        blocks: [
          {
            id: "db-h",
            kind: "heading",
            text: "Start Postgres locally",
          },
          {
            id: "db-cmd",
            kind: "command",
            text: "docker compose up -d postgres redis",
          },
          {
            id: "db-cmd2",
            kind: "command",
            text: "npm run db:migrate && npm run db:seed",
          },
          {
            id: "db-code",
            kind: "code",
            language: "sql",
            text: "-- Verify migrations\nSELECT version FROM schema_migrations ORDER BY version DESC LIMIT 5;",
          },
        ],
      },
      {
        id: "backend",
        title: "Backend",
        blocks: [
          {
            id: "be-h",
            kind: "heading",
            text: "API server",
          },
          {
            id: "be-cmd",
            kind: "command",
            text: "npm run dev:api",
          },
          {
            id: "be-p",
            kind: "paragraph",
            text: "Default API listens on http://localhost:4000. Health check: GET /healthz.",
          },
        ],
      },
      {
        id: "frontend",
        title: "Frontend",
        blocks: [
          {
            id: "fe-h",
            kind: "heading",
            text: "WorkSphere UI",
          },
          {
            id: "fe-cmd",
            kind: "command",
            text: "cd frontend && npm run dev",
          },
          {
            id: "fe-p",
            kind: "paragraph",
            text: "Open http://localhost:3000 and sign in with your organization account.",
          },
        ],
      },
      {
        id: "running-project",
        title: "Running Project",
        blocks: [
          {
            id: "rp-h",
            kind: "heading",
            text: "All services",
          },
          {
            id: "rp-cmd",
            kind: "command",
            text: "npm run dev:all",
          },
          {
            id: "rp-l",
            kind: "list",
            items: [
              "API: http://localhost:4000",
              "Web: http://localhost:3000",
              "Mailhog (if enabled): http://localhost:8025",
            ],
          },
        ],
      },
      {
        id: "deployment",
        title: "Deployment",
        blocks: [
          {
            id: "dp-h",
            kind: "heading",
            text: "Staging deploy",
          },
          {
            id: "dp-p",
            kind: "paragraph",
            text: "Staging deploys are triggered from the main branch via CI. Production requires dual approval.",
          },
          {
            id: "dp-cmd",
            kind: "command",
            text: "gh workflow run deploy-staging.yml --ref main",
          },
        ],
      },
      {
        id: "troubleshooting",
        title: "Troubleshooting",
        blocks: [
          {
            id: "ts-h",
            kind: "heading",
            text: "Common issues",
          },
          {
            id: "ts-l",
            kind: "list",
            items: [
              "Port 3000 in use: stop the other Next.js process or set PORT=3001",
              "Migration failures: confirm DATABASE_URL points at local Postgres",
              "Vault agent cannot start: verify Development vault entries exist",
              "SSO redirect loop: clear cookies for localhost and retry",
            ],
          },
          {
            id: "ts-call",
            kind: "callout",
            tone: "info",
            text: "Still blocked? Open a task on the Board and tag the Team Lead.",
          },
        ],
      },
    ],
  };
}

export const setupGuides: Record<string, SetupGuide> = {
  "proj-1": buildGuide("proj-1", "Cloud Vault & HSM"),
  "proj-2": buildGuide("proj-2", "Payment Platform"),
  "proj-3": buildGuide("proj-3", "Identity Portal"),
  "proj-4": buildGuide("proj-4", "Observability Hub"),
};
