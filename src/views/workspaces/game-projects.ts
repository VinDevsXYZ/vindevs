import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    gameProjectForOwner,
    listGameProjects,
    readGameProject,
} from "@/services/GameWorkspace";
import type { GameProjectView } from "@contracts/game-projects";
import type { ViewLoader } from "../_types";
import { workspaceLogin, workspaceShell } from "./_workspace";

export const load: ViewLoader<GameProjectView> = async (ctx) => {
    if (!ctx.session) return workspaceLogin("/workspaces/game-projects");
    const ownerId = ctx.session.user.id;
    const projects = await listGameProjects(ownerId);
    const id = typeof ctx.query.project === "string" ? ctx.query.project : "";
    const active = id
        ? await gameProjectForOwner(ownerId, id)
        : (projects[0] ?? null);
    const content = active
        ? await readGameProject(active.id)
        : {
              tasks: [],
              notes: [],
              messages: [],
              hub: {
                  team: [],
                  plans: [],
                  videos: [],
                  mcpServerUrl: "",
                  mcpNotes: "",
                  competitors: [],
                  knowledgeLinks: [],
                  budget: [],
                  risks: [],
                  creditsUsd: 0,
                  escrowTasks: [],
              },
              snapshots: [],
          };
    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(ctx, "Game projects"),
            data: {
                projects,
                active,
                ...content,
                csrfToken: createCsrfToken(ctx.session.id),
            },
        },
    };
};
