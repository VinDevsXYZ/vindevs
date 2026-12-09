"use client";

import {
    useEffect,
    useRef,
    useState,
    type FormEvent,
    type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type {
    GameProjectTask,
    GameTaskStatus,
    GameTaskPriority,
    GameStudioMember,
} from "@contracts/game-projects";
import { ActionButton } from "../../../components/action-button";
import { AnimatedNav } from "../../../components/animated-nav";
import { VdIcon } from "../../../components/icons";
import { SelectField } from "../../../components/select-field";
import { FeedAvatar } from "../../../components/feed-avatar";
import { moveWork } from "../../../lib/motion";

const stages: {
    value: GameTaskStatus;
    label: string;
    icon: "clipboard" | "workspace" | "check";
}[] = [
    { value: "todo", label: "To do", icon: "clipboard" },
    { value: "doing", label: "In progress", icon: "workspace" },
    { value: "done", label: "Done", icon: "check" },
];
const templates = [
    {
        label: "Build a feature",
        icon: "code" as const,
        title: "",
        instructions: "What should the player be able to do?\n",
        checks: "Works on desktop and mobile\nHandles errors and edge cases",
    },
    {
        label: "Fix a bug",
        icon: "shield" as const,
        title: "Fix: ",
        instructions:
            "Steps to reproduce:\n\nExpected behavior:\n\nActual behavior:",
        checks: "Original issue no longer occurs\nExisting behavior still works",
    },
    {
        label: "Create an asset",
        icon: "cube" as const,
        title: "",
        instructions:
            "Asset requirements:\n\nReference or style:\n\nDelivery format:",
        checks: "Source files included\nReviewed in the game",
    },
];
const input = "auth-field w-full min-h-(--vd-target) px-3 py-2 text-sm";
const today = () =>
    new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kuala_Lumpur",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date());

export function ProjectTasks({
    initialTasks,
    members,
    projectId,
    token,
    onBrief,
}: {
    initialTasks: GameProjectTask[];
    members: GameStudioMember[];
    projectId: string;
    token: string;
    onBrief: (id: string) => void;
}) {
    const router = useRouter();
    const [tasks, setTasks] = useState(initialTasks);
    const [view, setView] = useState<"board" | "list">("board");
    const [filter, setFilter] = useState("all");
    const [query, setQuery] = useState("");
    const [expanded, setExpanded] = useState(false);
    const [title, setTitle] = useState("");
    const [instructions, setInstructions] = useState("");
    const [checks, setChecks] = useState("");
    const [priority, setPriority] = useState<GameTaskPriority>("normal");
    const [assigneeId, setAssignee] = useState("");
    const [dueDate, setDueDate] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [selected, setSelected] = useState<string | null>(null);
    const [editing, setEditing] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [dragging, setDragging] = useState<string | null>(null);
    const [dropLane, setDropLane] = useState<string | null>(null);
    const titleRef = useRef<HTMLInputElement>(null);
    const lock = useRef(false);
    useEffect(() => {
        setTasks(initialTasks);
    }, [initialTasks]);
    useEffect(() => {
        if (!selected) return;
        const previousFocus = document.activeElement as HTMLElement | null;
        const close = (e: KeyboardEvent) => {
            if (e.key === "Escape") setSelected(null);
        };
        window.addEventListener("keydown", close);
        return () => {
            window.removeEventListener("keydown", close);
            previousFocus?.focus({ preventScroll: true });
        };
    }, [selected]);
    async function write(body: object) {
        const response = await fetch(
            `/api/workspaces/game-projects/${encodeURIComponent(projectId)}`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": token,
                },
                body: JSON.stringify(body),
            },
        );
        const data = await response.json();
        if (!response.ok || !data.ok)
            throw new Error(data.error || "Couldn’t save the task. Try again.");
        return data as { id?: string; task?: GameProjectTask };
    }
    async function create(event: FormEvent) {
        event.preventDefault();
        if (lock.current || !title.trim()) return;
        lock.current = true;
        setBusy(true);
        setError("");
        try {
            const result = await write({
                action: "create-task",
                title: title.trim(),
                instructions,
                checks,
                priority,
                assigneeId,
                dueDate,
            });
            if (result.task)
                moveWork(() =>
                    setTasks((previous) => [result.task!, ...previous]),
                );
            setTitle("");
            setInstructions("");
            setChecks("");
            setAssignee("");
            setDueDate("");
            setPriority("normal");
            setExpanded(false);
            setNotice("Task added to To do.");
            titleRef.current?.focus();
            router.refresh();
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Couldn’t save the task.",
            );
        } finally {
            lock.current = false;
            setBusy(false);
        }
    }
    async function changeStatus(task: GameProjectTask, status: GameTaskStatus) {
        if (lock.current || status === task.status) return;
        lock.current = true;
        setError("");
        moveWork(() =>
            setTasks((previous) =>
                previous.map((item) =>
                    item.id === task.id
                        ? { ...item, status, done: status === "done" }
                        : item,
                ),
            ),
        );
        try {
            await write({
                action: "set-task-status",
                taskId: task.id,
                taskStatus: status,
            });
            setNotice(
                `${task.title} moved to ${stages.find((stage) => stage.value === status)?.label}.`,
            );
            router.refresh();
        } catch (reason) {
            moveWork(() =>
                setTasks((previous) =>
                    previous.map((item) => (item.id === task.id ? task : item)),
                ),
            );
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Couldn’t update this task.",
            );
        } finally {
            lock.current = false;
        }
    }
    async function saveDetails(
        event: FormEvent<HTMLFormElement>,
        task: GameProjectTask,
    ) {
        event.preventDefault();
        if (lock.current) return;
        const fields = new FormData(event.currentTarget);
        const next = {
            ...task,
            title: String(fields.get("title") || ""),
            instructions: String(fields.get("instructions") || ""),
            checks: String(fields.get("checks") || ""),
            priority: String(fields.get("priority")) as GameTaskPriority,
            assigneeId: String(fields.get("assigneeId") || "") || null,
            dueDate: String(fields.get("dueDate") || "") || null,
        };
        lock.current = true;
        setBusy(true);
        setError("");
        try {
            await write({
                action: "update-task",
                taskId: task.id,
                ...next,
                taskStatus: task.status,
            });
            moveWork(() =>
                setTasks((previous) =>
                    previous.map((item) => (item.id === task.id ? next : item)),
                ),
            );
            setEditing(false);
            setNotice("Task updated.");
            router.refresh();
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Couldn’t update this task.",
            );
        } finally {
            lock.current = false;
            setBusy(false);
        }
    }
    async function removeTask(task: GameProjectTask) {
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        setError("");
        try {
            await write({ action: "delete-task", taskId: task.id });
            setSelected(null);
            moveWork(() =>
                setTasks((previous) =>
                    previous.filter((item) => item.id !== task.id),
                ),
            );
            setNotice("Task deleted.");
            router.refresh();
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Couldn’t delete this task.",
            );
        } finally {
            lock.current = false;
            setBusy(false);
        }
    }
    const completed = tasks.filter((task) => task.done).length;
    const visible = tasks.filter(
        (task) =>
            (filter === "all" ||
                (filter === "overdue"
                    ? task.dueDate && task.dueDate < today() && !task.done
                    : filter === "unassigned"
                      ? !task.assigneeId
                      : task.status === filter)) &&
            `${task.title} ${task.instructions}`
                .toLowerCase()
                .includes(query.toLowerCase()),
    );
    const activeTask = tasks.find((task) => task.id === selected);
    const member = (task: GameProjectTask) =>
        members.find((person) => person.id === task.assigneeId);
    function card(task: GameProjectTask) {
        const person = member(task),
            overdue = task.dueDate && task.dueDate < today() && !task.done;
        return (
            <article
                key={task.id}
                className={`vd-task-card ${task.done ? "is-done" : ""} ${dragging === task.id ? "is-dragging" : ""}`}
                style={
                    {
                        viewTransitionName: `task-${task.id.replace(/[^a-zA-Z0-9_-]/g, "")}`,
                    } as CSSProperties
                }
                draggable
                onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", task.id);
                    event.dataTransfer.effectAllowed = "move";
                    setDragging(task.id);
                }}
                onDragEnd={() => {
                    setDragging(null);
                    setDropLane(null);
                }}
            >
                <div className="vd-task-card-top">
                    <span
                        className={`vd-task-priority vd-task-priority--${task.priority}`}
                    >
                        {task.priority === "normal"
                            ? "Task"
                            : task.priority === "high"
                              ? "High priority"
                              : "Urgent"}
                    </span>
                    <button
                        type="button"
                        className="vd-task-check"
                        aria-label={
                            task.done
                                ? `Reopen ${task.title}`
                                : `Complete ${task.title}`
                        }
                        aria-pressed={task.done}
                        onClick={() =>
                            void changeStatus(task, task.done ? "todo" : "done")
                        }
                    >
                        <VdIcon name="check" size={14} />
                    </button>
                </div>
                <button
                    type="button"
                    className="vd-task-open"
                    onClick={() => {
                        setEditing(false);
                        setConfirmDelete(false);
                        setSelected(task.id);
                    }}
                >
                    <strong>{task.title}</strong>
                    {task.instructions && <span>{task.instructions}</span>}
                </button>
                {task.observation && (
                    <span className="text-xs text-ink-muted">
                        {task.observation.kind} · {task.observation.experience}
                    </span>
                )}
                <div className="vd-task-card-bottom">
                    <span
                        className={`vd-task-date ${overdue ? "is-overdue" : ""}`}
                    >
                        {task.dueDate ? (
                            <>
                                <VdIcon name="calendar" size={12} />
                                {new Intl.DateTimeFormat("en", {
                                    month: "short",
                                    day: "numeric",
                                    timeZone: "UTC",
                                }).format(new Date(task.dueDate))}
                                {overdue ? " · Overdue" : ""}
                            </>
                        ) : (
                            "No due date"
                        )}
                    </span>
                    {person ? (
                        <span className="vd-task-owner">
                            <FeedAvatar name={person.name} size={20} />
                            <span>{person.name}</span>
                        </span>
                    ) : (
                        <span className="text-xs text-ink-muted">
                            Unassigned
                        </span>
                    )}
                </div>
                <div
                    className="vd-task-moves"
                    aria-label={`Move ${task.title}`}
                >
                    {stages
                        .filter((stage) => stage.value !== task.status)
                        .map((stage) => (
                            <button
                                type="button"
                                key={stage.value}
                                onClick={() =>
                                    void changeStatus(task, stage.value)
                                }
                            >
                                Move to {stage.label}
                            </button>
                        ))}
                </div>
            </article>
        );
    }
    return (
        <section className="vd-task-workbench" aria-label="Project tasks">
            <header className="vd-task-heading">
                <div>
                    <h3>Make the next move.</h3>
                    <p>Turn the plan into work your team can follow.</p>
                </div>
                <div className="vd-task-completion">
                    <svg viewBox="0 0 36 36" aria-hidden="true">
                        <circle cx="18" cy="18" r="15" />
                        <circle
                            cx="18"
                            cy="18"
                            r="15"
                            pathLength="100"
                            strokeDasharray={`${tasks.length ? (completed / tasks.length) * 100 : 0} 100`}
                        />
                    </svg>
                    <span>
                        <strong>
                            {completed}
                            <span> / {tasks.length}</span>
                        </strong>
                        <small>completed</small>
                    </span>
                </div>
            </header>
            <form
                onSubmit={create}
                className={`vd-task-composer ${expanded ? "is-expanded" : ""}`}
                aria-label="New project task"
            >
                <div className="vd-task-quick">
                    <VdIcon name="plus" size={20} />
                    <input
                        ref={titleRef}
                        aria-label="Task title"
                        placeholder="What needs to happen next?"
                        value={title}
                        onChange={(event) => setTitle(event.target.value)}
                        maxLength={160}
                        required
                    />
                    <button
                        type="button"
                        className="vd-quiet-button"
                        aria-expanded={expanded}
                        aria-controls="task-create-details"
                        onClick={() => setExpanded(!expanded)}
                    >
                        <VdIcon name="filters" size={14} />
                        <span>Details</span>
                    </button>
                    <ActionButton
                        type="submit"
                        busy={busy}
                        disabled={!title.trim()}
                        pendingLabel="Adding…"
                        className="vd-primary px-4 min-h-11"
                    >
                        Add task
                    </ActionButton>
                </div>
                {expanded && (
                    <div
                        id="task-create-details"
                        className="vd-task-create-details vd-pane-enter"
                    >
                        <div className="vd-task-templates">
                            <span>Start with</span>
                            {templates.map((template) => (
                                <button
                                    type="button"
                                    key={template.label}
                                    onClick={() => {
                                        setTitle(template.title);
                                        setInstructions(template.instructions);
                                        setChecks(template.checks);
                                        titleRef.current?.focus();
                                    }}
                                >
                                    <VdIcon name={template.icon} size={14} />
                                    {template.label}
                                </button>
                            ))}
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <label className="grid gap-2 text-sm">
                                What should get done?
                                <textarea
                                    className={input}
                                    rows={3}
                                    value={instructions}
                                    maxLength={4000}
                                    onChange={(event) =>
                                        setInstructions(event.target.value)
                                    }
                                />
                            </label>
                            <label className="grid gap-2 text-sm">
                                Definition of done
                                <textarea
                                    className={input}
                                    rows={3}
                                    value={checks}
                                    maxLength={2400}
                                    onChange={(event) =>
                                        setChecks(event.target.value)
                                    }
                                />
                            </label>
                        </div>
                        <div className="vd-task-fields">
                            <SelectField
                                name="assigneeId"
                                label="Owner"
                                value={assigneeId}
                                onChange={setAssignee}
                                options={[
                                    { value: "", label: "Unassigned" },
                                    ...members.map((person) => ({
                                        value: person.id,
                                        label: person.name,
                                    })),
                                ]}
                            />
                            <SelectField
                                name="priority"
                                label="Priority"
                                value={priority}
                                onChange={(value) =>
                                    setPriority(value as GameTaskPriority)
                                }
                                options={[
                                    { value: "normal", label: "Normal" },
                                    { value: "high", label: "High priority" },
                                    { value: "urgent", label: "Urgent" },
                                ]}
                            />
                            <label className="grid gap-2 text-sm">
                                Due date
                                <input
                                    type="date"
                                    className={input}
                                    value={dueDate}
                                    onChange={(event) =>
                                        setDueDate(event.target.value)
                                    }
                                />
                            </label>
                        </div>
                    </div>
                )}
            </form>
            {error && (
                <p role="alert" className="text-sm text-(--vd-danger-text)">
                    {error}
                </p>
            )}
            <p role="status" className="sr-only">
                {notice}
            </p>
            <div className="vd-task-toolbar">
                <div className="vd-task-search">
                    <VdIcon name="search" size={16} />
                    <input
                        aria-label="Search tasks"
                        placeholder="Find a task…"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                    />
                </div>
                <AnimatedNav
                    aria-label="Task view"
                    className="vd-task-view-tabs"
                >
                    {(["board", "list"] as const).map((item) => (
                        <button
                            type="button"
                            key={item}
                            aria-pressed={view === item}
                            onClick={() => moveWork(() => setView(item))}
                        >
                            <VdIcon
                                name={item === "board" ? "apps" : "clipboard"}
                                size={14}
                            />
                            {item === "board" ? "Board" : "List"}
                        </button>
                    ))}
                </AnimatedNav>
            </div>
            <AnimatedNav aria-label="Filter tasks" className="vd-task-filters">
                {[
                    { id: "all", label: "All tasks" },
                    { id: "doing", label: "In progress" },
                    { id: "overdue", label: "Overdue" },
                    { id: "unassigned", label: "Unassigned" },
                ].map((item) => (
                    <button
                        type="button"
                        key={item.id}
                        aria-pressed={filter === item.id}
                        onClick={() => moveWork(() => setFilter(item.id))}
                    >
                        {item.label}
                    </button>
                ))}
            </AnimatedNav>
            {!tasks.length ? (
                <div className="vd-task-empty">
                    <div className="vd-task-empty-mark">
                        <VdIcon name="clipboard" size={24} />
                    </div>
                    <h4>A clear board. A fresh start.</h4>
                    <p>
                        Add your first task above, or use a starting point to
                        turn an idea into a clear deliverable.
                    </p>
                    <button
                        type="button"
                        className="vd-quiet-button"
                        onClick={() => {
                            setExpanded(true);
                            titleRef.current?.focus();
                        }}
                    >
                        Explore task templates <VdIcon name="plus" size={14} />
                    </button>
                </div>
            ) : view === "board" ? (
                <div className="vd-task-board">
                    {stages.map((stage) => (
                        <section
                            key={stage.value}
                            className={`vd-task-lane ${dropLane === stage.value ? "is-drop-target" : ""}`}
                            aria-label={`${stage.label} tasks`}
                            onDragOver={(event) => {
                                event.preventDefault();
                                event.dataTransfer.dropEffect = "move";
                                setDropLane(stage.value);
                            }}
                            onDragLeave={() => setDropLane(null)}
                            onDrop={(event) => {
                                event.preventDefault();
                                const task = tasks.find(
                                    (item) =>
                                        item.id ===
                                        event.dataTransfer.getData(
                                            "text/plain",
                                        ),
                                );
                                setDropLane(null);
                                setDragging(null);
                                if (task) void changeStatus(task, stage.value);
                            }}
                        >
                            <header>
                                <span>
                                    <VdIcon name={stage.icon} size={14} />
                                    {stage.label}
                                </span>
                                <span>
                                    {
                                        visible.filter(
                                            (task) =>
                                                task.status === stage.value,
                                        ).length
                                    }
                                </span>
                            </header>
                            <div className="vd-task-stack">
                                {visible
                                    .filter(
                                        (task) => task.status === stage.value,
                                    )
                                    .map(card)}
                                {!visible.some(
                                    (task) => task.status === stage.value,
                                ) && (
                                    <p className="vd-task-lane-empty">
                                        {query || filter !== "all"
                                            ? "No matching tasks"
                                            : stage.value === "todo"
                                              ? "Ready for the next idea"
                                              : stage.value === "doing"
                                                ? "Move a task here to get started"
                                                : "Your finished work lands here"}
                                    </p>
                                )}
                            </div>
                        </section>
                    ))}
                </div>
            ) : (
                <div className="vd-task-list">
                    {visible.map(card)}
                    {!visible.length && (
                        <p className="text-sm text-ink-muted p-4">
                            No matching tasks. Try another search or filter.
                        </p>
                    )}
                </div>
            )}
            {activeTask &&
                createPortal(
                    <div
                        className="vd-task-detail-backdrop"
                        onClick={(event) => {
                            if (event.target === event.currentTarget)
                                setSelected(null);
                        }}
                    >
                        <section
                            className="vd-task-detail vd-pane-enter"
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby="task-detail-title"
                            onKeyDown={(event) => {
                                if (event.key !== "Tab") return;
                                const items = [
                                    ...event.currentTarget.querySelectorAll<HTMLElement>(
                                        'button,input,textarea,[tabindex="0"]',
                                    ),
                                ];
                                const first = items[0],
                                    last = items.at(-1);
                                if (
                                    event.shiftKey &&
                                    document.activeElement === first
                                ) {
                                    event.preventDefault();
                                    last?.focus();
                                } else if (
                                    !event.shiftKey &&
                                    document.activeElement === last
                                ) {
                                    event.preventDefault();
                                    first?.focus();
                                }
                            }}
                        >
                            <header>
                                <span className="text-xs text-ink-muted">
                                    Task details
                                </span>
                                <button
                                    type="button"
                                    autoFocus
                                    className="vd-quiet-button"
                                    onClick={() => setSelected(null)}
                                >
                                    Close
                                </button>
                            </header>
                            <h3 id="task-detail-title">{activeTask.title}</h3>
                            {error && (
                                <p
                                    role="alert"
                                    className="text-sm text-(--vd-danger-text)"
                                >
                                    {error}
                                </p>
                            )}
                            {editing ? (
                                <form
                                    key={activeTask.id}
                                    onSubmit={(event) =>
                                        void saveDetails(event, activeTask)
                                    }
                                    className="grid gap-4"
                                    aria-label="Edit task"
                                >
                                    <label className="grid gap-2 text-sm">
                                        Task name
                                        <input
                                            name="title"
                                            className={input}
                                            defaultValue={activeTask.title}
                                            maxLength={160}
                                            required
                                        />
                                    </label>
                                    <label className="grid gap-2 text-sm">
                                        What should get done?
                                        <textarea
                                            name="instructions"
                                            className={input}
                                            rows={4}
                                            defaultValue={
                                                activeTask.instructions
                                            }
                                            maxLength={4000}
                                        />
                                    </label>
                                    <label className="grid gap-2 text-sm">
                                        Definition of done
                                        <textarea
                                            name="checks"
                                            className={input}
                                            rows={3}
                                            defaultValue={activeTask.checks}
                                            maxLength={2400}
                                        />
                                    </label>
                                    <SelectField
                                        name="assigneeId"
                                        label="Owner"
                                        value={activeTask.assigneeId ?? ""}
                                        options={[
                                            { value: "", label: "Unassigned" },
                                            ...members.map((person) => ({
                                                value: person.id,
                                                label: person.name,
                                            })),
                                        ]}
                                    />
                                    <SelectField
                                        name="priority"
                                        label="Priority"
                                        value={activeTask.priority}
                                        options={[
                                            {
                                                value: "normal",
                                                label: "Normal",
                                            },
                                            {
                                                value: "high",
                                                label: "High priority",
                                            },
                                            {
                                                value: "urgent",
                                                label: "Urgent",
                                            },
                                        ]}
                                    />
                                    <label className="grid gap-2 text-sm">
                                        Due date
                                        <input
                                            type="date"
                                            name="dueDate"
                                            className={input}
                                            defaultValue={
                                                activeTask.dueDate ?? ""
                                            }
                                        />
                                    </label>
                                    <div className="flex gap-2">
                                        <ActionButton
                                            type="submit"
                                            busy={busy}
                                            pendingLabel="Saving…"
                                            className="vd-primary px-4 min-h-11"
                                        >
                                            Save task
                                        </ActionButton>
                                        <button
                                            type="button"
                                            className="vd-quiet-button"
                                            onClick={() => setEditing(false)}
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </form>
                            ) : (
                                <button
                                    type="button"
                                    className="vd-quiet-button"
                                    onClick={() => setEditing(true)}
                                >
                                    Edit task
                                </button>
                            )}

                            <div className="vd-task-detail-status">
                                {stages.map((stage) => (
                                    <button
                                        type="button"
                                        key={stage.value}
                                        aria-pressed={
                                            activeTask.status === stage.value
                                        }
                                        onClick={() =>
                                            void changeStatus(
                                                activeTask,
                                                stage.value,
                                            )
                                        }
                                    >
                                        <VdIcon name={stage.icon} size={14} />
                                        {stage.label}
                                    </button>
                                ))}
                            </div>
                            <dl className="vd-task-detail-meta">
                                <div>
                                    <dt>Owner</dt>
                                    <dd>
                                        {member(activeTask)?.name ||
                                            "Unassigned"}
                                    </dd>
                                </div>
                                <div>
                                    <dt>Priority</dt>
                                    <dd>{activeTask.priority}</dd>
                                </div>
                                <div>
                                    <dt>Due date</dt>
                                    <dd>
                                        {activeTask.dueDate || "No due date"}
                                    </dd>
                                </div>
                            </dl>
                            <h4>What should get done</h4>
                            <p className="whitespace-pre-wrap text-sm text-ink-muted">
                                {activeTask.instructions ||
                                    "No extra details yet."}
                            </p>
                            <h4>Definition of done</h4>
                            <p className="whitespace-pre-wrap text-sm text-ink-muted">
                                {activeTask.checks ||
                                    "No acceptance checks added."}
                            </p>
                            <button
                                type="button"
                                className="vd-quiet-button"
                                onClick={() => {
                                    onBrief(activeTask.id);
                                    setSelected(null);
                                }}
                            >
                                <VdIcon name="sparkles" size={14} />
                                Build AI brief
                            </button>
                            <div className="grid gap-2 border-t border-line-subtle pt-4">
                                {confirmDelete ? (
                                    <>
                                        <p className="text-sm">
                                            Delete this task? This removes its
                                            details and checks.
                                        </p>
                                        <div className="flex gap-2">
                                            <ActionButton
                                                type="button"
                                                busy={busy}
                                                pendingLabel="Deleting…"
                                                className="vd-quiet-button text-(--vd-danger-text)"
                                                onClick={() =>
                                                    void removeTask(activeTask)
                                                }
                                            >
                                                Delete task
                                            </ActionButton>
                                            <button
                                                type="button"
                                                className="vd-quiet-button"
                                                onClick={() =>
                                                    setConfirmDelete(false)
                                                }
                                            >
                                                Keep task
                                            </button>
                                        </div>
                                    </>
                                ) : (
                                    <button
                                        type="button"
                                        className="vd-quiet-button"
                                        onClick={() => setConfirmDelete(true)}
                                    >
                                        Delete task…
                                    </button>
                                )}
                            </div>
                        </section>
                    </div>,
                    document.body,
                )}
        </section>
    );
}
