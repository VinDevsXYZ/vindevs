import type { GameImport, GameOperationsReading } from "./game-operations";

export type GameStudioEscrowContract = {
    contractNumber: string;
    invoiceNumber: string;
    clientLegalName: string;
    developerLegalName: string;
    scopeSummary: string;
    clientSignature: string;
    developerSignature: string;
    adultsConfirmed: boolean;
    platformDisclaimerConfirmed: boolean;
    signedAt: string | null;
};

export type GameProject = {
    id: string;
    name: string;
    universeId: string | null;
};

export type GameTaskObservation = {
    kind: "Price comparison" | "LiveOps" | "SecOps";
    universeId: string;
    experience: string;
    detail: string;
    observedAt: string;
};

export type GameTaskStatus = "todo" | "doing" | "done";
export type GameTaskPriority = "normal" | "high" | "urgent";

export type GameProjectTask = {
    id: string;
    title: string;
    instructions: string;
    checks: string;
    done: boolean;
    status: GameTaskStatus;
    priority: GameTaskPriority;
    assigneeId: string | null;
    dueDate: string | null;
    observation: GameTaskObservation | null;
};

export type GameProjectNote = { id: string; path: string; body: string };

export type GameProjectMessage = {
    id: string;
    authorId: string;
    authorName: string;
    body: string;
    createdAt: string;
};

export type GameStudioMember = {
    id: string;
    name: string;
    role: string;
    handle: string;
};

export type GameStudioPlan = {
    id: string;
    title: string;
    status: "planned" | "in-progress" | "shipped";
    detail: string;
};

export type GameStudioVideo = {
    id: string;
    title: string;
    url: string;
};

export type GameStudioKnowledgeLink = {
    id: string;
    title: string;
    url: string;
};

export type GameStudioBudgetItem = {
    id: string;
    label: string;
    allocatedUsd: number;
    spentUsd: number;
};

export type GameStudioRisk = {
    id: string;
    title: string;
    severity: "low" | "medium" | "high";
    mitigation: string;
};

export type GameStudioEscrowTask = {
    id: string;
    taskTitle: string;
    developerName: string;
    memberId?: string;
    amountUsd: number;
    status: "escrow" | "released" | "mod_review" | "refunded";
    founderApproved: boolean;
    developerApproved: boolean;
    disputeReason?: string;
    createdAt?: string;
    contract?: GameStudioEscrowContract | null;
};

export type GameStudioHub = {
    team: GameStudioMember[];
    plans: GameStudioPlan[];
    videos: GameStudioVideo[];
    mcpServerUrl: string;
    mcpNotes: string;
    competitors: string[];
    knowledgeLinks: GameStudioKnowledgeLink[];
    budget: GameStudioBudgetItem[];
    risks: GameStudioRisk[];
    creditsUsd: number;
    escrowTasks: GameStudioEscrowTask[];
};

export type GameProjectView = {
    projects: GameProject[];
    active: GameProject | null;
    tasks: GameProjectTask[];
    notes: GameProjectNote[];
    messages: GameProjectMessage[];
    hub: GameStudioHub;
    snapshots: GameProjectSnapshot[];
    csrfToken: string;
};

export const gameProjectLimits = {
    files: 24,
    note: 24_000,
    total: 192_000,
} as const;

export type GameProjectSnapshot = {
    id: string;
    reading: GameOperationsReading;
};

export type GameOperationsView = {
    csrfToken: string;
    projects: GameProject[];
    selectedId: string;
    initialGames: GameImport[];
    initialSnapshot: GameProjectSnapshot | null;
};
