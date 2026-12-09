import type { Request, Response } from "express";
import { escapeHtml } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load, type WorkspaceTask, type WorkspaceTaskMember as Member } from "@/views/workspaces/tasks";
import { ALL_UI_ICONS } from "@/utils/streamlineIcons";
import {
    renderWorkspaceOs,
    initials,
    HQ_ICONS,
    WORKSPACES_ASSET_VERSION,
} from "./_shell";

const prioTip = (p: string) => `${p[0].toUpperCase()}${p.slice(1)} priority`;

const COLUMNS: Array<{ key: string; label: string; tone: string }> = [
    { key: "todo", label: "To do", tone: "var(--text-subtle)" },
    { key: "doing", label: "In progress", tone: "var(--accent-primary)" },
    { key: "done", label: "Done", tone: "var(--ds-success, #4ade9d)" },
];

const LABEL_COLORS: Record<string, string> = {
    blue: "oklch(63% 0.19 260)",
    green: "var(--ds-success, #4ade9d)",
    amber: "var(--ds-warning, #f5a524)",
    red: "var(--ds-danger, #ff6b6b)",
    purple: "oklch(64% 0.19 300)",
    slate: "oklch(70% 0.02 252)",
};

const fmtDue = (iso: string | null) => {
    if (!iso) return null;
    const t = new Date(iso).getTime();
    if (!Number.isFinite(t)) return null;
    const overdue = t < Date.now();
    return {
        overdue,
        label: new Date(t).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
        }),
    };
};

const avatarInner = (m: Member | undefined) => {
    if (!m) return "";
    return m.avatarUrl
        ? `<img src="${escapeHtml(m.avatarUrl)}" alt="${escapeHtml(m.name)}" loading="lazy" />`
        : escapeHtml(initials(m.name));
};

const cardMarkup = (
    task: WorkspaceTask,
    members: Map<string, Member>,
    opts: { draggable: boolean }
) => {
    const workspaceBadge = (task as WorkspaceTask & { _ws?: string })
        ._ws;
    const due = fmtDue(task.dueAt);
    const assignee = task.assignedToIds
        .map((id) => members.get(id))
        .find(Boolean);
    const checkTotal = task.checklist.length;
    const checkDone = task.checklist.filter((c) => c.done).length;
    const labels = task.labels
        .map(
            (l) =>
                `<span class="tb-label" style="--label-color:${LABEL_COLORS[l] ?? "var(--accent-primary)"}"></span>`
        )
        .join("");
    return `
    <button class="tb-card" type="button" data-task-id="${escapeHtml(task.id)}" data-status="${task.status}"${opts.draggable ? ' draggable="true"' : ""}>
        ${labels ? `<div class="tb-card__labels">${labels}</div>` : ""}
        <div class="tb-card__title">${escapeHtml(task.title)}</div>
        <div class="tb-card__meta">
            ${task.priority && task.priority !== "normal" ? `<span class="tb-card__prio tb-prio-${task.priority}" data-vd-tip="${escapeHtml(prioTip(task.priority))}"></span>` : ""}
            ${workspaceBadge ? `<span>${escapeHtml(workspaceBadge)}</span>` : ""}
            ${due ? `<span class="tb-card__due${due.overdue ? " is-overdue" : ""}" data-vd-tip="${due.overdue ? "Overdue" : "Due date"}">${ALL_UI_ICONS.calendar}${escapeHtml(due.label)}</span>` : ""}
            ${checkTotal ? `<span class="tb-card__check" data-vd-tip="Checklist">${ALL_UI_ICONS.check}${checkDone}/${checkTotal}</span>` : ""}
            ${assignee ? `<span class="tb-card__assignee" data-vd-tip="${escapeHtml(assignee.name)}">${avatarInner(assignee)}</span>` : ""}
        </div>
    </button>`;
};

const boardMarkup = (
    tasks: WorkspaceTask[],
    members: Map<string, Member>,
    canWrite: boolean
) =>
    `<div class="tb-board" data-tb-board>${COLUMNS.map((col) => {
        const colTasks = tasks
            .filter((t) => t.status === col.key)
            .sort((a, b) => a.order - b.order);
        return `
        <div class="tb-col" data-col="${col.key}" style="--col-tone:${col.tone}">
            <div class="tb-col__head">
                <span class="tb-col__dot"></span>
                <span class="tb-col__title">${col.label}</span>
                <span class="tb-col__count" data-col-count>${colTasks.length}</span>
                ${canWrite ? `<button class="vd-iconbtn vd-iconbtn--sm tb-col__add" type="button" data-add-col="${col.key}" aria-label="Add task" data-vd-tip="Add task">${ALL_UI_ICONS.plus}</button>` : ""}
            </div>
            <div class="tb-col__list" data-col-list="${col.key}">
                ${colTasks.map((t) => cardMarkup(t, members, { draggable: canWrite })).join("")}
            </div>
            ${canWrite ? `<button class="tb-col__new" type="button" data-add-col="${col.key}" aria-label="Add task" data-vd-tip="Add task">${ALL_UI_ICONS.plus}</button>` : ""}
        </div>`;
    }).join("")}</div>`;

const listMarkup = (
    tasks: WorkspaceTask[],
    members: Map<string, Member>
) => {
    const rows = [...tasks]
        .sort(
            (a, b) =>
                COLUMNS.findIndex((c) => c.key === a.status) -
                    COLUMNS.findIndex((c) => c.key === b.status) ||
                a.order - b.order
        )
        .map((t) => {
            const due = fmtDue(t.dueAt);
            const assignee = t.assignedToIds
                .map((id) => members.get(id))
                .find(Boolean);
            const colLabel =
                COLUMNS.find((c) => c.key === t.status)?.label ?? t.status;
            return `
            <button class="tb-list__row" type="button" data-task-id="${escapeHtml(t.id)}" data-status="${t.status}">
                <span class="tb-list__title">${escapeHtml(t.title)}</span>
                <span class="tb-status-pill">${escapeHtml(colLabel)}</span>
                <span class="tb-hide-sm">${assignee ? escapeHtml(assignee.name) : "—"}</span>
                <span class="tb-hide-sm">${due ? escapeHtml(due.label) : "—"}</span>
                <span>${t.priority && t.priority !== "normal" ? `<span class="tb-card__prio tb-prio-${t.priority}" data-vd-tip="${escapeHtml(prioTip(t.priority))}"></span>` : "—"}</span>
            </button>`;
        })
        .join("");
    return `
    <div class="tb-list">
        <div class="tb-list__row is-head">
            <span>Task</span><span>Status</span>
            <span class="tb-hide-sm">Assignee</span>
            <span class="tb-hide-sm">Due</span><span>Priority</span>
        </div>
        ${rows}
    </div>`;
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { workspaces, activeWorkspace, view, tasks, canWrite, memberList, csrfToken } } = result.envelope;
    const members = new Map(memberList.map((member) => [member.id, member]));

    const config = {
        caseId: activeWorkspace ? activeWorkspace.id : null,
        canWrite,
        members: memberList,
        labels: Object.keys(LABEL_COLORS),
        columns: COLUMNS,
        tasks,
    };

    const scopeLabel = activeWorkspace
        ? activeWorkspace.title
        : `All workspaces - ${tasks.length} task${tasks.length === 1 ? "" : "s"}`;

    const baseHref = activeWorkspace
        ? `/workspaces/tasks?w=${encodeURIComponent(activeWorkspace.id)}`
        : "/workspaces/tasks";
    const viewToggle = `
        <div class="vd-seg" role="group" aria-label="Task view">
            <a href="${baseHref}${activeWorkspace ? "&" : "?"}view=board" class="${view === "board" ? "is-active" : ""}"${view === "board" ? ' aria-current="page"' : ""}>${ALL_UI_ICONS.board}<span class="vd-seg__label">Board</span></a>
            <a href="${baseHref}${activeWorkspace ? "&" : "?"}view=list" class="${view === "list" ? "is-active" : ""}"${view === "list" ? ' aria-current="page"' : ""}>${ALL_UI_ICONS.list}<span class="vd-seg__label">List</span></a>
        </div>`;

    const bodyMain =
        !activeWorkspace && !tasks.length
            ? `<div class="hq-empty">
                    <strong>No tasks yet</strong>
                    <p>Pick a workspace from the switcher to open its board, then distribute work into To&nbsp;do, In&nbsp;progress, and Done. Assign teammates, set priorities and due dates, and track checklists.</p>
                    <a class="apply-button button-primary" href="/marketplace">Browse marketplace</a>
                </div>`
            : view === "list"
              ? listMarkup(tasks, members)
              : boardMarkup(tasks, members, canWrite);

    const main = `
        <div class="hq-head">
            <div>
                <span class="hq-head__eyebrow">Tasks</span>
                <h1>Task distributor</h1>
                <p>${activeWorkspace ? "Distribute and track work across your board, drag to move, click to open." : "Every task across your workspaces. Open a workspace to create and assign."}</p>
            </div>
            ${activeWorkspace && canWrite ? `<button class="apply-button button-primary" type="button" data-tb-new>${HQ_ICONS.plus}<span>New task</span></button>` : ""}
        </div>
        <div class="tb-toolbar">
            ${viewToggle}
            <span class="tb-scope">${escapeHtml(scopeLabel)}</span>
        </div>
        ${bodyMain}
        <script type="application/json" data-tb-config>${JSON.stringify(config)
            .replace(/</g, "\\u003c")
            .replace(/>/g, "\\u003e")
            .replace(/&/g, "\\u0026")}</script>
        <div class="tb-detail-scrim" data-tb-scrim></div>
        <aside class="tb-detail" data-tb-detail aria-hidden="true"></aside>
        <script src="/ux/workspace-tasks.js?v=${WORKSPACES_ASSET_VERSION}" defer></script>
    `;

    return res.send(
        renderWorkspaceOs({
            activeSection: "tasks",
            sessionUser: shell.sessionUser,
            workspaces,
            activeWorkspaceId: activeWorkspace ? activeWorkspace.id : null,
            title: shell.title,
            description: shell.description,
            main,
            csrfToken,
        })
    );
}
