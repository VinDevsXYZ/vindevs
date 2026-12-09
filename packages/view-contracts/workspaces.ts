export type WorkspaceSummary = {
    id: string;
    title: string;
    caseStatus: string;
};
export type WorkspaceProject = WorkspaceSummary & {
    dealValue: string;
    unreadMessages: number;
    lastActivityAt: string;
    clientName: string;
    developerName: string;
};

export type WorkspaceCard = WorkspaceSummary & {
    dealValue: string;
    lastActivityAt: string;
    unreadMessages: number;
    nextAction: string;
    lastMessagePreview: string | null;
};

export type WorkspaceOverview = {
    workspaces: WorkspaceSummary[];
    activeWorkspace: WorkspaceCard | null;
    dashboard: {
        activeCount: number;
        priorityCount: number;
        completedCount: number;
        docCount: number;
        priorities: WorkspaceCard[];
        recent: WorkspaceCard[];
    };
};

export type WorkspaceDocumentSummary = {
    id: string;
    title: string;
    icon?: string | null;
    summary?: string | null;
    workspaceId?: string | null;
    updatedAt: string;
    pinnedAt?: string | null;
};

export type WorkspaceDocuments = {
    workspaces: WorkspaceSummary[];
    documentCount: number;
    groups: { key: string; list: WorkspaceDocumentSummary[] }[];
    pinned: WorkspaceDocumentSummary[];
    sharedDocs: (WorkspaceDocumentSummary & {
        workspaceTitle?: string | null;
        status?: string;
    })[];
};

export type WorkspaceTask = {
    id: string;
    caseId: string;
    title: string;
    description: string | null;
    status: "todo" | "doing" | "done";
    priority: "low" | "normal" | "high";
    dueAt: string | null;
    assignedToIds: string[];
    labels: string[];
    checklist: { text: string; done: boolean }[];
    _ws?: string;
};

export type WorkspaceTasks = {
    workspaces: WorkspaceSummary[];
    activeWorkspace: WorkspaceSummary | null;
    view: "board" | "list";
    tasks: WorkspaceTask[];
    canWrite: boolean;
    writeBlockReason?: string | null;
    memberList: { id: string; name: string }[];
    csrfToken: string;
};

export type WorkspaceMessageAttachment = {
    url?: string | null;
    name?: string | null;
};

export type WorkspaceMessages = {
    workspaces: (WorkspaceSummary & {
        unreadMessages: number;
        dealValue?: string;
        clientName?: string;
        developerName?: string;
        clientAvatar?: string | null;
        developerAvatar?: string | null;
    })[];
    gameProjects?: { id: string; name: string; universeId: string | null }[];
    active: WorkspaceSummary | null;
    posting: { canPost: boolean; blockReason: string | null };
    viewerId: string;
    csrfToken: string;
    thread: {
        authors: [string, { username: string; avatarUrl?: string | null }][];
        messages: {
            id: string;
            authorId: string;
            createdAt: string;
            reactions: { emoji: string; count: number; mine?: boolean }[];
            payload: {
                text: string;
                attachments: WorkspaceMessageAttachment[];
                replyTo: {
                    authorName?: string | null;
                    excerpt?: string | null;
                } | null;
                paymentCard: { title: string | null } | null;
                docEmbed: {
                    title: string | null;
                    sourceHref: string | null;
                } | null;
                modelReview: { fileName: string | null } | null;
                /**
                 * A concept-pad sketch. This surface reads the flattened raster
                 * preview; the re-editable scene beside it on the wire is for
                 * the Express deal room, which is the only thing that can
                 * reopen it, and goes away with that surface in Phase 3.
                 */
                concept: {
                    title: string | null;
                    imageUrl: string | null;
                    width: number | null;
                    height: number | null;
                } | null;
            };
        }[];
    } | null;
};

export type WorkspacePeople = {
    roster: {
        username: string;
        avatarUrl: string | null;
        projects: number;
        role: "Developer" | "Client";
    }[];
};

export type WorkspaceMembers = {
    workspaces: WorkspaceSummary[];
    active: WorkspaceSummary | null;
    capabilities: {
        label: string;
        client: boolean;
        developer: boolean;
        dispute: boolean;
    }[];
    members: {
        role: string;
        roleLabel: string;
        name: string;
        avatarUrl: string | null;
        isViewer: boolean;
    }[];
};

export type WorkspaceKnowledge = {
    graph: {
        nodes: {
            id: string;
            type: string;
            label: string;
            href: string | null;
        }[];
    } | null;
    types: { key: string; label: string }[];
};

export type DealCaseViewData = {
    id: string;
    title: string;
    caseStatus: string;
    dealValue: string;
    nextAction: string;
    waitingOn: string;
    createdAt: string;
    updatedAt: string;
    client: { username: string; avatarUrl?: string | null };
    developer: { username: string; avatarUrl?: string | null };
    viewerId: string;
    viewerRole: "client" | "developer" | "reviewer";
    posting: { canPost: boolean; blockReason: string | null };
    csrfToken: string;
    thread: NonNullable<WorkspaceMessages["thread"]>;
    files: {
        id: string;
        fileName: string;
        fileType: string;
        fileSize: number;
        url: string;
        uploadedAt: string;
    }[];
};
