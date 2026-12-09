import { listCasesForUser } from "@/services/CaseService";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import { resolveMiddlemanUserSummaries } from "@/services/MiddlemanService/messaging";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import {
    listMiddlemanTasks,
    serializeMiddlemanTask,
    type SerializedMiddlemanTask,
} from "@/services/MiddlemanService/tasks";
import { createCsrfToken } from "@/services/AuthService/csrf";
import type { ViewContext, ViewResult } from "../_types";
import { workspaceLogin, workspaceShell, workspaceSummary } from "./_workspace";

export type WorkspaceTask = SerializedMiddlemanTask & { _ws?: string };
export type WorkspaceTaskMember = {
    id: string;
    name: string;
    avatarUrl: string | null;
};

const readTasks = async (ctx: ViewContext, userId: string) => {
    type Member = WorkspaceTaskMember;
    const workspaces = (await listCasesForUser(userId)).filter(
        (w) => !isHiddenGuildId(w.guildId),
    );
    const requestedId = typeof ctx.query.w === "string" ? ctx.query.w : null;
    const activeWorkspace = requestedId
        ? (workspaces.find((w) => w.id === requestedId) ?? null)
        : null;
    const view = ctx.query.view === "list" ? "list" : "board";

    let tasks: WorkspaceTask[] = [];
    const members = new Map<string, Member>();
    let canWrite = false;
    let writeBlockReason: string | null = null;

    if (activeWorkspace) {
        const access = await resolveMiddlemanCaseAccess(
            activeWorkspace.id,
            userId,
        );
        if (access.caseRecord) {
            canWrite = access.roles.isParticipant || access.roles.isAdmin;
            if (ctx.surface === "api" && canWrite && !access.roles.isSuperuser) {
                writeBlockReason = dealActionBlockReason(access.caseRecord, "tasks");
                canWrite = !writeBlockReason;
            }
            const raw = await listMiddlemanTasks(activeWorkspace.id);
            tasks = raw.map((t) => serializeMiddlemanTask(t, userId));
            const ids = [
                access.caseRecord.clientId,
                access.caseRecord.developerId,
                access.caseRecord.assignedMiddlemanId,
                access.caseRecord.requesterId,
            ].filter((v): v is string => Boolean(v));
            const summaries = await resolveMiddlemanUserSummaries(ids);
            for (const id of ids) {
                const s = summaries.get(id);
                const m: Member = {
                    id,
                    name: s?.username ?? `User ${id.slice(0, 5)}`,
                    avatarUrl: s?.avatarUrl ?? null,
                };
                members.set(id, m);
            }
        }
    } else {
        // Aggregate across all workspaces (read-only board).
        const grouped = await Promise.all(
            workspaces.map(async (w) => ({
                w,
                tasks: (await listMiddlemanTasks(w.id)).map((t) =>
                    serializeMiddlemanTask(t, userId),
                ),
            })),
        );
        for (const g of grouped) {
            for (const task of g.tasks) {
                tasks.push({ ...task, _ws: g.w.title });
            }
        }
    }

    return {
        workspaces: workspaces.map(workspaceSummary),
        activeWorkspace: activeWorkspace && workspaceSummary(activeWorkspace),
        view,
        tasks,
        canWrite,
        writeBlockReason,
        memberList: [...members.values()],
    };
};

export const load = async (
    ctx: ViewContext,
): Promise<
    ViewResult<Awaited<ReturnType<typeof readTasks>> & { csrfToken: string }>
> => {
    if (!ctx.session) return workspaceLogin("/workspaces/tasks");
    const data = await readTasks(ctx, ctx.session.user.id);
    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(
                ctx,
                data.activeWorkspace
                    ? `Tasks - ${data.activeWorkspace.title}`
                    : "Tasks - Workspaces",
                "Distribute and track tasks across your workspaces.",
            ),
            data: { ...data, csrfToken: createCsrfToken(ctx.session.id) },
        },
    };
};
