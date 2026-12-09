import { listCasesForUser } from "@/services/CaseService";
import { countWorkspaceDocuments } from "@/services/WorkspaceDocService";
import type { ViewContext, ViewResult } from "../_types";
import {
    workspaceLogin,
    workspaceShell,
    workspaceSummary,
    type WorkspaceCase,
} from "./_workspace";

// Matches deriveNextAction output (CaseService/index.ts). Sign/Share/Upload
// are gone from that vocabulary; Submit replaced them. Keep this in step
// with it or a real to-do silently stops counting as waiting on you.
const ACTIONABLE = /^(Submit|Review|Resolve|Mark|Confirm|Fund)/;

const cardData = (workspace: WorkspaceCase) => ({
    ...workspaceSummary(workspace),
    client: workspace.client,
    developer: workspace.developer,
    dealValue: workspace.dealValue,
    lastActivityAt: workspace.lastActivityAt,
    unreadMessages: workspace.unreadMessages,
    nextAction: workspace.nextAction,
    lastMessagePreview: workspace.lastMessagePreview,
});

export type WorkspaceDashboardCard = ReturnType<typeof cardData>;

const dashboardData = (workspaces: WorkspaceCase[], docCount: number) => {
    const active = workspaces.filter(
        (w) =>
            ![
                "Completed",
                "Disputed",
                "Offer declined",
                "Offer expired",
                "Cancelled",
                "Refunded",
            ].includes(w.caseStatus),
    );
    const priorities = workspaces.filter((w) => ACTIONABLE.test(w.nextAction));
    const completed = workspaces.filter((w) => w.caseStatus === "Completed");
    const totalValue = workspaces.reduce(
        (sum, w) =>
            sum +
            (typeof w.paymentAmountUsd === "number" ? w.paymentAmountUsd : 0),
        0,
    );
    const recent = [...workspaces]
        .sort(
            (a, b) =>
                new Date(b.lastActivityAt).getTime() -
                new Date(a.lastActivityAt).getTime(),
        )
        .slice(0, 6);

    return {
        activeCount: active.length,
        priorityCount: priorities.length,
        completedCount: completed.length,
        totalValue,
        docCount,
        priorities: priorities.slice(0, 5).map(cardData),
        recent: recent.map(cardData),
    };
};

export type DashboardData = {
    workspaces: ReturnType<typeof workspaceSummary>[];
    activeWorkspace: WorkspaceDashboardCard | null;
    dashboard: ReturnType<typeof dashboardData>;
};

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<DashboardData>> => {
    if (!ctx.session) return workspaceLogin("/workspaces");
    const [workspaces, docCount] = await Promise.all([
        listCasesForUser(ctx.session.user.id),
        countWorkspaceDocuments(ctx.session.user.id).catch(() => 0),
    ]);

    const requestedId = typeof ctx.query.w === "string" ? ctx.query.w : null;
    const activeWorkspace = requestedId
        ? (workspaces.find((w) => w.id === requestedId) ?? null)
        : null;

    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(
                ctx,
                activeWorkspace
                    ? `${activeWorkspace.title} - Workspaces`
                    : "Workspaces - Mission control",
                "Your VinDevs workspaces, every protected deal in one operational home.",
            ),
            data: {
                workspaces: workspaces.map(workspaceSummary),
                activeWorkspace: activeWorkspace
                    ? cardData(activeWorkspace)
                    : null,
                dashboard: dashboardData(workspaces, docCount),
            },
        },
    };
};
