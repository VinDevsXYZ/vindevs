import { readGameSnapshot, listGameProjects } from "@/services/GameWorkspace";
import type { GameOperationsView } from "@contracts/game-projects";
import { createCsrfToken } from "@/services/AuthService/csrf";
import type { ViewLoader } from "../_types";
import { workspaceLogin, workspaceShell } from "./_workspace";

export const load: ViewLoader<GameOperationsView> = async (ctx) => {
    if (!ctx.session) return workspaceLogin("/workspaces/game-ops");
    const projects = await listGameProjects(ctx.session.user.id);
    const selected = projects.find((item) => item.id === ctx.query.project);
    const requested = typeof ctx.query.snapshot === "string" ? ctx.query.snapshot : undefined;
    const snapshot = selected ? await readGameSnapshot(selected.id, requested) : null;
    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(
                ctx,
                "Game operations",
                "Read Roblox game activity and compare game passes.",
            ),
            data: {
                csrfToken: createCsrfToken(ctx.session.id),
                projects,
                selectedId: selected?.id ?? "",
                initialGames: snapshot?.inputs ?? [],
                initialSnapshot: snapshot ? { id: snapshot.id, reading: snapshot.reading } : null,
            },
        },
    };
};
