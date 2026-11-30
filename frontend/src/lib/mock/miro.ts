import type { MiroBoard, ProjectMiroWorkspace } from "@/lib/types";

/** Catalog of mock Miro boards available to attach when org Miro is connected */
export const miroAvailableBoards: MiroBoard[] = [
  {
    id: "miro-avail-1",
    name: "HSM Architecture Workshop",
    ownerName: "Casey Kim",
    ownerId: "user-4",
    updatedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    url: "https://miro.com/app/board/uXjV-worksphere-hsm/",
    description: "Threat model and trust boundaries for vault + HSM.",
  },
  {
    id: "miro-avail-2",
    name: "Payment Journey Map",
    ownerName: "Sam Rivera",
    ownerId: "user-3",
    updatedAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    url: "https://miro.com/app/board/uXjV-worksphere-pay/",
    description: "Checkout and webhook failure paths.",
  },
  {
    id: "miro-avail-3",
    name: "Q3 Planning Retro",
    ownerName: "Alex Morgan",
    ownerId: "user-1",
    updatedAt: new Date(Date.now() - 86400000 * 12).toISOString(),
    url: "https://miro.com/app/board/uXjV-worksphere-retro/",
    description: "Team retro notes and action items.",
  },
];

function cloneBoard(board: MiroBoard): MiroBoard {
  return { ...board };
}

export const projectMiroStore: Record<string, ProjectMiroWorkspace> = {
  "proj-1": {
    boards: [
      cloneBoard({
        id: "miro-proj-1-a",
        name: "Cloud Vault UX Flows",
        ownerName: "Casey Kim",
        ownerId: "user-4",
        updatedAt: new Date(Date.now() - 3600000 * 8).toISOString(),
        url: "https://miro.com/app/board/uXjV-cvh-ux/",
        description: "Reveal / rotate / confirm flows for vault.",
      }),
      cloneBoard({
        id: "miro-proj-1-b",
        name: "HSM Architecture Workshop",
        ownerName: "Jordan Lee",
        ownerId: "user-2",
        updatedAt: new Date(Date.now() - 86400000).toISOString(),
        url: "https://miro.com/app/board/uXjV-worksphere-hsm/",
        description: "Threat model and trust boundaries for vault + HSM.",
      }),
    ],
  },
  "proj-2": {
    boards: [
      cloneBoard({
        id: "miro-proj-2-a",
        name: "Payment Journey Map",
        ownerName: "Sam Rivera",
        ownerId: "user-3",
        updatedAt: new Date(Date.now() - 86400000 * 3).toISOString(),
        url: "https://miro.com/app/board/uXjV-worksphere-pay/",
        description: "Checkout and webhook failure paths.",
      }),
    ],
  },
  "proj-3": { boards: [] },
  "proj-4": { boards: [] },
};

export function ensureProjectMiro(projectId: string): ProjectMiroWorkspace {
  if (!projectMiroStore[projectId]) {
    projectMiroStore[projectId] = { boards: [] };
  }
  return projectMiroStore[projectId];
}

export function createCustomMiroBoard(name: string, ownerName: string): MiroBoard {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return {
    id: `miro-custom-${Date.now()}`,
    name: name.trim(),
    ownerName,
    updatedAt: new Date().toISOString(),
    url: `https://miro.com/app/board/uXjV-mock-${slug || "board"}/`,
    description: "Sample board created from WorkSphere.",
  };
}
