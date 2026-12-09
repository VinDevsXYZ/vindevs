// View model for /organizations/:slug/boards — task boards rolled up org-wide.
//
// Phase 2 of docs/frontend-rebuild-plan.md. The column mapping lives here
// because it is a read decision: the stored status strings come from several
// workspaces and are normalised into four columns, and a surface that mapped
// them itself would put a task in a different column from the one the API
// reports.

import { listOrgBoardTasks } from "@/services/OrganizationService";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export const BOARD_COLUMNS = [
    { key: "todo", label: "To do" },
    { key: "in_progress", label: "In progress" },
    { key: "review", label: "In review" },
    { key: "done", label: "Done" },
] as const;

export type OrgBoardColumnKey = (typeof BOARD_COLUMNS)[number]["key"];

/** Free-text workspace status → one of the four columns. */
export const normalizeBoardStatus = (status: string): OrgBoardColumnKey => {
    const value = status.toLowerCase();
    if (value.includes("progress") || value === "doing") return "in_progress";
    if (value.includes("review")) return "review";
    if (value === "done" || value === "completed") return "done";
    return "todo";
};

export type OrgBoardsData = {
    org: OrgChrome;
    columns: Array<{
        key: OrgBoardColumnKey;
        label: string;
        tasks: Awaited<ReturnType<typeof listOrgBoardTasks>>;
    }>;
    taskCount: number;
};

export const load: ViewLoader<OrgBoardsData> = async (
    ctx,
): Promise<ViewResult<OrgBoardsData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org } = resolved.chrome;

    const tasks = await listOrgBoardTasks(org.id);

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `${org.name} boards`),
            data: {
                org: resolved.chrome,
                columns: BOARD_COLUMNS.map((column) => ({
                    key: column.key,
                    label: column.label,
                    tasks: tasks.filter(
                        (task) => normalizeBoardStatus(task.status) === column.key,
                    ),
                })),
                taskCount: tasks.length,
            },
        },
    };
};

export default load;
