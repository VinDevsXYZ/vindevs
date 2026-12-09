import { randomUUID } from "node:crypto";
import { Prisma } from "@/utils/prisma";

/**
 * Deal task board storage.
 *
 * Tasks now live in the MiddlemanTask Prisma model (same "MiddlemanTask"
 * collection the old raw-document version wrote to, so legacy documents keep
 * working). Old documents have no `status`/`assignee`: the serializer derives
 * status from the legacy checked flag and defaults assignee to "both".
 */

export type MiddlemanTaskStatus = "todo" | "doing" | "done";
export type MiddlemanTaskAssignee = "client" | "developer" | "both";

export const MIDDLEMAN_TASK_STATUSES: MiddlemanTaskStatus[] = [
    "todo",
    "doing",
    "done",
];
export const MIDDLEMAN_TASK_ASSIGNEES: MiddlemanTaskAssignee[] = [
    "client",
    "developer",
    "both",
];

export type MiddlemanTaskRecord = NonNullable<
    Awaited<ReturnType<typeof Prisma.middlemanTask.findFirst>>
>;

const normalizeStatus = (
    value: unknown,
    fallback: MiddlemanTaskStatus = "todo"
): MiddlemanTaskStatus => {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    return MIDDLEMAN_TASK_STATUSES.includes(normalized as MiddlemanTaskStatus)
        ? (normalized as MiddlemanTaskStatus)
        : fallback;
};

const normalizeAssignee = (
    value: unknown,
    fallback: MiddlemanTaskAssignee = "both"
): MiddlemanTaskAssignee => {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    return MIDDLEMAN_TASK_ASSIGNEES.includes(normalized as MiddlemanTaskAssignee)
        ? (normalized as MiddlemanTaskAssignee)
        : fallback;
};

/** Legacy docs carry no status; derive done-ness from the old checked flag. */
export const resolveTaskStatus = (task: MiddlemanTaskRecord): MiddlemanTaskStatus =>
    normalizeStatus(
        task.status,
        (Array.isArray(task.checkedByIds) && task.checkedByIds.length > 0) ||
            task.completedAt
            ? "done"
            : "todo"
    );

export type MiddlemanTaskChecklistItem = { text: string; done: boolean };

export const normalizeChecklist = (
    value: unknown
): MiddlemanTaskChecklistItem[] => {
    if (!Array.isArray(value)) return [];
    return value
        .map((item) => {
            if (!item || typeof item !== "object") return null;
            const text =
                typeof (item as any).text === "string"
                    ? (item as any).text.slice(0, 300)
                    : "";
            if (!text.trim()) return null;
            return { text, done: Boolean((item as any).done) };
        })
        .filter((v): v is MiddlemanTaskChecklistItem => Boolean(v))
        .slice(0, 50);
};

export const serializeMiddlemanTask = (
    task: MiddlemanTaskRecord,
    viewerId?: string
) => {
    const checkedByIds = Array.isArray(task.checkedByIds) ? task.checkedByIds : [];
    const assignedToIds = Array.isArray(task.assignedToIds)
        ? task.assignedToIds
        : [];
    const labels = Array.isArray((task as any).labels)
        ? ((task as any).labels as string[])
        : [];
    const checklist = normalizeChecklist((task as any).checklist);
    const status = resolveTaskStatus(task);
    return {
        id: task.id,
        caseId: task.caseId,
        title: task.title,
        description: task.description?.trim() || null,
        status,
        assignee: normalizeAssignee(task.assignee),
        assignedToIds,
        assignedToMe: viewerId ? assignedToIds.includes(viewerId) : false,
        priority: (task.priority as "low" | "normal" | "high" | null) ?? "normal",
        labels,
        checklist,
        order: typeof task.order === "number" ? task.order : 0,
        dueAt: task.dueAt ? new Date(task.dueAt).toISOString() : null,
        createdById: task.createdById,
        createdByRole: task.createdByRole,
        checked: status === "done",
        checkedByIds,
        checkedByMe: viewerId ? checkedByIds.includes(viewerId) : false,
        completedAt: task.completedAt
            ? new Date(task.completedAt).toISOString()
            : null,
        createdAt: new Date(task.createdAt).toISOString(),
        updatedAt: new Date(task.updatedAt).toISOString(),
    };
};

export type SerializedMiddlemanTask = ReturnType<typeof serializeMiddlemanTask>;

export const listMiddlemanTasks = async (caseId: string) => {
    const tasks = await Prisma.middlemanTask.findMany({ where: { caseId } });
    return tasks.sort(
        (a, b) =>
            (a.order ?? 0) - (b.order ?? 0) ||
            new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
};

export const createMiddlemanTask = async (input: {
    caseId: string;
    title: string;
    description?: string | null;
    status?: string | null;
    assignee?: string | null;
    assignedToIds?: string[];
    priority?: "low" | "normal" | "high";
    dueAt?: Date | string | null;
    labels?: string[];
    checklist?: unknown;
    createdById: string;
    createdByRole: string;
}) => {
    const last = await Prisma.middlemanTask.findFirst({
        where: { caseId: input.caseId },
        orderBy: { order: "desc" },
        select: { order: true },
    });
    const assignedToIds = Array.from(
        new Set((input.assignedToIds ?? []).map((id) => id.trim()).filter(Boolean))
    ).slice(0, 8);
    const status = normalizeStatus(input.status);
    const now = new Date();
    return Prisma.middlemanTask.create({
        data: {
            id: `task_${randomUUID()}`,
            caseId: input.caseId,
            title: input.title.trim().replace(/\s+/g, " ").slice(0, 180),
            description: input.description?.trim().slice(0, 1200) || null,
            status,
            assignee: normalizeAssignee(input.assignee),
            assignedToIds,
            priority: input.priority ?? "normal",
            labels: normalizeLabels(input.labels),
            checklist: normalizeChecklist(input.checklist),
            order: (last?.order ?? -1) + 1,
            dueAt: input.dueAt ? new Date(input.dueAt) : null,
            createdById: input.createdById,
            createdByRole: input.createdByRole,
            checkedByIds: [],
            completedAt: status === "done" ? now : null,
        },
    });
};

const LABEL_ALLOWLIST = new Set([
    "blue", "green", "amber", "red", "purple", "slate",
]);
export const normalizeLabels = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    return Array.from(
        new Set(
            value
                .filter((v): v is string => typeof v === "string")
                .map((v) => v.trim().toLowerCase())
                .filter((v) => LABEL_ALLOWLIST.has(v))
        )
    );
};

/** Full task update used by the Workspace OS board (title, description,
 *  status, assignee, priority, due, labels, checklist, and drag-drop order).
 *  Keeps completedAt/checkedByIds consistent with status transitions. */
export const updateMiddlemanTask = async (input: {
    caseId: string;
    taskId: string;
    userId: string;
    patch: {
        title?: string;
        description?: string | null;
        status?: string;
        assignee?: string;
        assignedToIds?: string[];
        priority?: "low" | "normal" | "high";
        dueAt?: Date | string | null;
        labels?: string[];
        checklist?: unknown;
        order?: number;
    };
}) => {
    const existing = await Prisma.middlemanTask.findFirst({
        where: { id: input.taskId, caseId: input.caseId },
    });
    if (!existing) return null;

    const p = input.patch;
    const data: Record<string, unknown> = {};
    if (typeof p.title === "string") {
        data.title = p.title.trim().replace(/\s+/g, " ").slice(0, 180);
    }
    if (p.description !== undefined) {
        data.description = p.description?.trim().slice(0, 1200) || null;
    }
    if (p.assignee !== undefined) data.assignee = normalizeAssignee(p.assignee);
    if (Array.isArray(p.assignedToIds)) {
        data.assignedToIds = Array.from(
            new Set(p.assignedToIds.map((id) => id.trim()).filter(Boolean))
        ).slice(0, 8);
    }
    if (p.priority !== undefined) {
        data.priority = ["low", "normal", "high"].includes(p.priority)
            ? p.priority
            : "normal";
    }
    if (p.dueAt !== undefined) {
        data.dueAt = p.dueAt ? new Date(p.dueAt) : null;
    }
    if (p.labels !== undefined) data.labels = normalizeLabels(p.labels);
    if (p.checklist !== undefined) {
        data.checklist = normalizeChecklist(p.checklist);
    }
    if (typeof p.order === "number" && Number.isFinite(p.order)) {
        data.order = Math.round(p.order);
    }
    if (p.status !== undefined) {
        const status = normalizeStatus(p.status, resolveTaskStatus(existing));
        data.status = status;
        const checked = new Set(
            Array.isArray(existing.checkedByIds) ? existing.checkedByIds : []
        );
        if (status === "done") checked.add(input.userId);
        else checked.delete(input.userId);
        data.checkedByIds = Array.from(checked);
        data.completedAt =
            status === "done" ? (existing.completedAt ?? new Date()) : null;
    }

    if (!Object.keys(data).length) return existing;
    return Prisma.middlemanTask.update({
        where: { id: existing.id },
        data,
    });
};

export const setMiddlemanTaskStatus = async (input: {
    caseId: string;
    taskId: string;
    userId: string;
    status: string;
}) => {
    const existing = await Prisma.middlemanTask.findFirst({
        where: { id: input.taskId, caseId: input.caseId },
    });
    if (!existing) return null;

    const status = normalizeStatus(input.status, resolveTaskStatus(existing));
    const checked = new Set(
        Array.isArray(existing.checkedByIds) ? existing.checkedByIds : []
    );
    if (status === "done") checked.add(input.userId);
    else checked.delete(input.userId);

    return Prisma.middlemanTask.update({
        where: { id: existing.id },
        data: {
            status,
            checkedByIds: Array.from(checked),
            completedAt: status === "done" ? (existing.completedAt ?? new Date()) : null,
        },
    });
};

/** Legacy checkbox path: checked maps onto the done/todo statuses. */
export const setMiddlemanTaskChecked = async (input: {
    caseId: string;
    taskId: string;
    userId: string;
    checked: boolean;
}) =>
    setMiddlemanTaskStatus({
        caseId: input.caseId,
        taskId: input.taskId,
        userId: input.userId,
        status: input.checked ? "done" : "todo",
    });

export const deleteMiddlemanTask = async (input: {
    caseId: string;
    taskId: string;
}) => {
    const existing = await Prisma.middlemanTask.findFirst({
        where: { id: input.taskId, caseId: input.caseId },
    });
    if (!existing) return null;
    await Prisma.middlemanTask.delete({ where: { id: existing.id } });
    return existing;
};
