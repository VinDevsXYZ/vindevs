import type { listCasesForUser } from "@/services/CaseService";
import type { ViewContext, ViewShell } from "../_types";

export type WorkspaceCase = Awaited<
    ReturnType<typeof listCasesForUser>
>[number];
export type WorkspaceSummary = Pick<
    WorkspaceCase,
    "id" | "title" | "caseStatus"
>;

export const workspaceSummary = ({
    id,
    title,
    caseStatus,
}: WorkspaceCase): WorkspaceSummary => ({ id, title, caseStatus });

export const workspaceLogin = (path: string) => ({
    kind: "redirect" as const,
    location: `/login/start?redirect=${encodeURIComponent(path)}`,
});

export const workspaceShell = (
    ctx: ViewContext,
    title: string,
    description?: string,
): ViewShell => ({
    title,
    description,
    navActive: "/workspaces",
    chrome: "app",
    bodyClassName: "workspaces-page",
    sessionUser: ctx.sessionUser,
});
