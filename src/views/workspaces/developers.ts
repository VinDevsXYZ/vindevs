import { listCasesForUser } from "@/services/CaseService";
import type { ViewLoader } from "../_types";
import { workspacePeople } from "./_people";
import {
    workspaceLogin,
    workspaceShell,
    workspaceSummary,
    type WorkspaceSummary,
} from "./_workspace";

export const load: ViewLoader<{
    workspaces: WorkspaceSummary[];
    roster: ReturnType<typeof workspacePeople>;
}> = async (ctx) => {
    if (!ctx.session) return workspaceLogin("/workspaces/developers");
    const workspaces = await listCasesForUser(ctx.session.user.id);
    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(
                ctx,
                "Developers - Workspaces",
                "The people you build with on VinDevs.",
            ),
            data: {
                workspaces: workspaces.map(workspaceSummary),
                roster: workspacePeople(workspaces),
            },
        },
    };
};
