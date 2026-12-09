import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import { dealActionBlockReason } from "@/services/MiddlemanService/dealFlow";
import {
    createMiddlemanTask,
    deleteMiddlemanTask,
    listMiddlemanTasks,
    MIDDLEMAN_TASK_ASSIGNEES,
    MIDDLEMAN_TASK_STATUSES,
    serializeMiddlemanTask,
    setMiddlemanTaskChecked,
    setMiddlemanTaskStatus,
    type MiddlemanTaskAssignee,
    type MiddlemanTaskStatus,
} from "@/services/MiddlemanService/tasks";

const viewerRole = (roles: NonNullable<Awaited<ReturnType<typeof resolveMiddlemanCaseAccess>>["roles"]>) =>
    roles.isDeveloper ? "DEVELOPER" : roles.isClient ? "CLIENT" : "MIDDLEMAN";

const normalizePriority = (value: unknown): "low" | "normal" | "high" => {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    return normalized === "low" || normalized === "high" ? normalized : "normal";
};

const normalizeDueAt = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return null;
    const date = new Date(`${value.trim()}T12:00:00.000Z`);
    return Number.isNaN(date.getTime()) ? null : date;
};

const normalizeStatus = (value: unknown): MiddlemanTaskStatus | null => {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    return MIDDLEMAN_TASK_STATUSES.includes(normalized as MiddlemanTaskStatus)
        ? (normalized as MiddlemanTaskStatus)
        : null;
};

const normalizeAssignee = (value: unknown): MiddlemanTaskAssignee => {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    return MIDDLEMAN_TASK_ASSIGNEES.includes(normalized as MiddlemanTaskAssignee)
        ? (normalized as MiddlemanTaskAssignee)
        : "both";
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) return res.status(400).json({ success: false, error: "Missing caseId." });

    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    const tasks = await listMiddlemanTasks(caseId);
    return res.json({
        success: true,
        tasks: tasks.map((task) => serializeMiddlemanTask(task, session.user.id)),
    });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) return res.status(400).json({ success: false, error: "Missing caseId." });

    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "tasks");
        if (dealBlockReason && !access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }
    if (!access.roles.isParticipant && !access.roles.isAdmin) {
        return res.status(403).json({
            success: false,
            error: "Only deal participants can add tasks for this deal.",
        });
    }

    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!title) {
        return res.status(400).json({ success: false, error: "Task title is required." });
    }

    const allowedAssignees = new Set(
        [
            access.caseRecord.clientId,
            access.caseRecord.developerId,
            access.caseRecord.requesterId,
            access.caseRecord.assignedMiddlemanId,
        ].filter((id): id is string => Boolean(id))
    );
    const assignedToIds = Array.isArray(req.body?.assignedToIds)
        ? req.body.assignedToIds
              .map((id: unknown) => (typeof id === "string" ? id.trim() : ""))
              .filter((id: string) => allowedAssignees.has(id))
        : typeof req.body?.assignedToId === "string" && allowedAssignees.has(req.body.assignedToId)
        ? [req.body.assignedToId]
        : [];

    const task = await createMiddlemanTask({
        caseId,
        title,
        description:
            typeof req.body?.description === "string" ? req.body.description : null,
        status: normalizeStatus(req.body?.status) ?? "todo",
        assignee: normalizeAssignee(req.body?.assignee),
        assignedToIds,
        priority: normalizePriority(req.body?.priority),
        dueAt: normalizeDueAt(req.body?.dueAt),
        createdById: session.user.id,
        createdByRole: viewerRole(access.roles),
    });
    return res.json({
        success: true,
        task: serializeMiddlemanTask(task, session.user.id),
    });
}

export async function PATCH(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) return res.status(400).json({ success: false, error: "Missing caseId." });

    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "tasks");
        if (dealBlockReason && !access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }
    if (!access.roles.isParticipant && !access.roles.isAdmin) {
        return res.status(403).json({
            success: false,
            error: "Only deal participants can update tasks.",
        });
    }

    const taskId = typeof req.body?.taskId === "string" ? req.body.taskId.trim() : "";
    if (!taskId) {
        return res.status(400).json({ success: false, error: "taskId is required." });
    }

    const status = normalizeStatus(req.body?.status);
    if (!status && req.body?.checked == null) {
        return res
            .status(400)
            .json({ success: false, error: "A status or checked flag is required." });
    }
    const task = status
        ? await setMiddlemanTaskStatus({
              caseId,
              taskId,
              status,
              userId: session.user.id,
          })
        : await setMiddlemanTaskChecked({
              caseId,
              taskId,
              checked: Boolean(req.body?.checked),
              userId: session.user.id,
          });
    if (!task) {
        return res.status(404).json({ success: false, error: "Task not found." });
    }
    return res.json({
        success: true,
        task: serializeMiddlemanTask(task, session.user.id),
    });
}

export async function DELETE(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    if (!caseId) return res.status(400).json({ success: false, error: "Missing caseId." });

    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    {
        const dealBlockReason = dealActionBlockReason(access.caseRecord, "tasks");
        if (dealBlockReason && !access.roles.isSuperuser) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }

    const taskId =
        typeof req.body?.taskId === "string"
            ? req.body.taskId.trim()
            : typeof req.query?.taskId === "string"
              ? req.query.taskId.trim()
              : "";
    if (!taskId) {
        return res.status(400).json({ success: false, error: "taskId is required." });
    }

    const tasks = await listMiddlemanTasks(caseId);
    const target = tasks.find((task) => task.id === taskId);
    if (!target) {
        return res.status(404).json({ success: false, error: "Task not found." });
    }
    if (target.createdById !== session.user.id && !access.roles.isAdmin) {
        return res.status(403).json({
            success: false,
            error: "Only the task creator or the reviewer can delete a task.",
        });
    }

    await deleteMiddlemanTask({ caseId, taskId });
    return res.json({ success: true, taskId });
}
