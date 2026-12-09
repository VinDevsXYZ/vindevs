import { listCasesForUser } from "@/services/CaseService";
import type { ViewLoader } from "../_types";
import {
    workspaceLogin,
    workspaceShell,
    workspaceSummary,
    type WorkspaceCase,
    type WorkspaceSummary,
} from "./_workspace";

export type WorkspaceProject = WorkspaceSummary &
    Pick<WorkspaceCase, "dealValue" | "unreadMessages" | "lastActivityAt"> & {
        clientName: string;
        developerName: string;
    };

export const load: ViewLoader<{ workspaces: WorkspaceProject[] }> = async (
    ctx,
) => {
    if (!ctx.session) return workspaceLogin("/workspaces/projects");
    const workspaces = await listCasesForUser(ctx.session.user.id);
    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(
                ctx,
                "Deals - Workspaces",
                "Every protected deal you're part of on VinDevs.",
            ),
            data: {
                workspaces: workspaces.map((workspace) => ({
                    ...workspaceSummary(workspace),
                    dealValue: workspace.dealValue,
                    lastActivityAt: workspace.lastActivityAt,
                    unreadMessages: workspace.unreadMessages,
                    clientName: workspace.client.username,
                    developerName: workspace.developer.username,
                })),
            },
        },
    };
};
