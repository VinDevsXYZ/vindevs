import { createCsrfToken } from "@/services/AuthService/csrf";
import { listCasesForUser } from "@/services/CaseService";
import type { ViewLoader } from "../_types";
import {
    workspaceLogin,
    workspaceShell,
    workspaceSummary,
    type WorkspaceSummary,
} from "./_workspace";

export const load: ViewLoader<{
    workspaces: WorkspaceSummary[];
    csrfToken: string;
}> = async (ctx) => {
    if (!ctx.session) return workspaceLogin("/workspaces/settings");
    const workspaces = await listCasesForUser(ctx.session.user.id);
    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(
                ctx,
                "Settings - Workspaces",
                "Workspace OS settings.",
            ),
            data: {
                workspaces: workspaces.map(workspaceSummary),
                csrfToken: createCsrfToken(ctx.session.id),
            },
        },
    };
};
