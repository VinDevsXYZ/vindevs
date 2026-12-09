import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import {
    listMiddlemanTasks,
    createMiddlemanTask,
    updateMiddlemanTask,
    deleteMiddlemanTask,
    serializeMiddlemanTask,
} from "@/services/MiddlemanService/tasks";
import { listCasesForUser } from "@/services/CaseService";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

const roleWord = (roles: {
    isDeveloper: boolean;
    isClient: boolean;
}) => (roles.isDeveloper ? "DEVELOPER" : roles.isClient ? "CLIENT" : "MIDDLEMAN");

const requireSession = (req: Request, res: Response) => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({ success: false, error: "Authentication required." });
        return null;
    }
    return session;
};

const gateCase = async (
    caseId: string,
    userId: string,
    res: Response,
    { write }: { write: boolean }
) => {
    const access = await resolveMiddlemanCaseAccess(caseId, userId);
    if (!access.caseRecord) {
        res.status(access.status).json({ success: false, error: access.error });
        return null;
    }
    if (write && !access.roles.isParticipant && !access.roles.isAdmin) {
        res.status(403).json({
            success: false,
            error: "Only workspace participants can change tasks.",
        });
        return null;
    }
    if (write && !access.roles.isSuperuser) {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "tasks");
        if (dealBlockReason) {
            res.status(409).json({ success: false, error: dealBlockReason });
            return null;
        }
    }
    return access;
};

export async function GET(req: Request, res: Response) {
    const session = requireSession(req, res);
    if (!session) return;
    const caseId = typeof req.query.w === "string" ? req.query.w : "";

    if (caseId) {
        const access = await gateCase(caseId, session.user.id, res, {
            write: false,
        });
        if (!access) return;
        const tasks = await listMiddlemanTasks(caseId);
        return res.json({
            success: true,
            tasks: tasks.map((t) => serializeMiddlemanTask(t, session.user.id)),
        });
    }

    // Aggregate: every task across the caller's workspaces (read-only view).
    // Hidden-guild cases are 404'd by every scoped endpoint, exclude them
    // here too so the aggregate can't leak their task content or titles.
    const cases = (await listCasesForUser(session.user.id)).filter(
        (c) => !isHiddenGuildId(c.guildId)
    );
    const grouped = await Promise.all(
        cases.map(async (c) => ({
            caseId: c.id,
            title: c.title,
            tasks: (await listMiddlemanTasks(c.id)).map((t) =>
                serializeMiddlemanTask(t, session.user.id)
            ),
        }))
    );
    return res.json({ success: true, workspaces: grouped });
}

export async function POST(req: Request, res: Response) {
    const session = requireSession(req, res);
    if (!session) return;
    const caseId =
        typeof req.body?.caseId === "string" ? req.body.caseId : "";
    const title =
        typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!caseId) {
        return res
            .status(400)
            .json({ success: false, error: "A workspace is required." });
    }
    if (!title) {
        return res
            .status(400)
            .json({ success: false, error: "A task title is required." });
    }
    const access = await gateCase(caseId, session.user.id, res, { write: true });
    if (!access) return;

    const task = await createMiddlemanTask({
        caseId,
        title,
        description:
            typeof req.body?.description === "string"
                ? req.body.description
                : null,
        status: typeof req.body?.status === "string" ? req.body.status : "todo",
        assignee:
            typeof req.body?.assignee === "string" ? req.body.assignee : "both",
        assignedToIds: Array.isArray(req.body?.assignedToIds)
            ? req.body.assignedToIds
            : [],
        priority: req.body?.priority,
        dueAt: req.body?.dueAt ?? null,
        labels: req.body?.labels,
        checklist: req.body?.checklist,
        createdById: session.user.id,
        createdByRole: roleWord(access.roles),
    });
    return res.json({
        success: true,
        task: serializeMiddlemanTask(task, session.user.id),
    });
}

export async function PATCH(req: Request, res: Response) {
    const session = requireSession(req, res);
    if (!session) return;
    const caseId =
        typeof req.body?.caseId === "string" ? req.body.caseId : "";
    const taskId =
        typeof req.body?.taskId === "string" ? req.body.taskId : "";
    if (!caseId || !taskId) {
        return res
            .status(400)
            .json({ success: false, error: "caseId and taskId are required." });
    }
    const access = await gateCase(caseId, session.user.id, res, { write: true });
    if (!access) return;

    const updated = await updateMiddlemanTask({
        caseId,
        taskId,
        userId: session.user.id,
        patch: {
            title: req.body?.title,
            description: req.body?.description,
            status: req.body?.status,
            assignee: req.body?.assignee,
            assignedToIds: req.body?.assignedToIds,
            priority: req.body?.priority,
            dueAt: req.body?.dueAt,
            labels: req.body?.labels,
            checklist: req.body?.checklist,
            order: req.body?.order,
        },
    });
    if (!updated) {
        return res
            .status(404)
            .json({ success: false, error: "Task not found." });
    }
    return res.json({
        success: true,
        task: serializeMiddlemanTask(updated, session.user.id),
    });
}

export async function DELETE(req: Request, res: Response) {
    const session = requireSession(req, res);
    if (!session) return;
    const caseId =
        typeof req.body?.caseId === "string"
            ? req.body.caseId
            : typeof req.query.w === "string"
              ? req.query.w
              : "";
    const taskId =
        typeof req.body?.taskId === "string"
            ? req.body.taskId
            : typeof req.query.taskId === "string"
              ? req.query.taskId
              : "";
    if (!caseId || !taskId) {
        return res
            .status(400)
            .json({ success: false, error: "caseId and taskId are required." });
    }
    const access = await gateCase(caseId, session.user.id, res, { write: true });
    if (!access) return;

    const existing = await deleteMiddlemanTask({ caseId, taskId });
    if (!existing) {
        return res
            .status(404)
            .json({ success: false, error: "Task not found." });
    }
    return res.json({ success: true, taskId });
}
