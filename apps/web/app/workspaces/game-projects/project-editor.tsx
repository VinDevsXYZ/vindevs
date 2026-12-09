"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
    gameProjectLimits,
    type GameProject,
    type GameProjectTask,
    type GameProjectView,
    type GameStudioEscrowTask,
    type GameStudioHub,
    type GameStudioMember,
} from "@contracts/game-projects";
import { AppLink } from "../../../components/app-link";
import { ActionButton } from "../../../components/action-button";
import { FeedAvatar } from "../../../components/feed-avatar";
import { VdIcon, type VdIconName } from "../../../components/icons";
import {
    AppointCreditsContractModal,
    ChargeCreditsModal,
} from "./credits-contract-modal";
import { AnimatedNav } from "../../../components/animated-nav";
import { ProjectTasks } from "./project-tasks";
import { StudioHub } from "./studio-hub";

const PROJECT_QUICK_EMOJIS = [
    "👍",
    "🔥",
    "✅",
    "🎉",
    "🚀",
    "👀",
    "💯",
    "❤️",
    "😂",
    "🤔",
    "⚡",
    "🛠️",
] as const;

type WorkspaceSection = "tasks" | "messages" | "contracts" | "studio";

const path = "/api/workspaces/game-projects";
const field =
    "auth-field min-h-(--vd-target) w-full min-w-0 rounded-xl border border-line-subtle bg-canvas-subtle px-3 py-2 text-sm text-ink outline-none focus:border-accent";
const control =
    "vd-quiet-button inline-flex min-h-9 items-center justify-center rounded-full px-3.5 text-xs font-medium";
const primary =
    "vd-primary inline-flex min-h-(--vd-target) w-fit items-center justify-center rounded-full px-4 text-sm font-semibold";

export async function writeGameProject(
    url: string,
    token: string,
    body: object,
) {
    const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": token },
        body: JSON.stringify(body),
    });
    const data: { ok?: boolean; error?: string; id?: string; count?: number } =
        await response.json();
    if (!response.ok || !data.ok)
        throw new Error(data.error ?? "Couldn’t save this change.");
    return data;
}

function useWrite() {
    const lock = useRef(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const run = async (action: () => Promise<void>) => {
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        setError("");
        try {
            await action();
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Couldn’t save this change.",
            );
        } finally {
            lock.current = false;
            setBusy(false);
        }
    };
    return { busy, error, run };
}

function WriteError({ error }: { error: string }) {
    return error ? (
        <p role="alert" className="text-xs text-(--vd-danger-text)">
            {error}
        </p>
    ) : null;
}

export function CreateProject({ token }: { token: string }) {
    const router = useRouter();
    const { busy, error, run } = useWrite();
    const [platform, setPlatform] = useState<
        "cross" | "steam" | "epic" | "roblox"
    >("cross");
    const platformOptions: {
        id: "cross" | "steam" | "epic" | "roblox";
        label: string;
        icon?: string;
    }[] = [
        { id: "cross", label: "Cross-Platform" },
        { id: "steam", label: "Steam", icon: "/brand-icons/steam.svg" },
        { id: "epic", label: "Epic Games", icon: "/brand-icons/epicgames.svg" },
        { id: "roblox", label: "Roblox", icon: "/brand-icons/roblox.svg" },
    ];
    return (
        <form
            className="grid gap-3 rounded-2xl border border-line-subtle bg-surface p-4"
            aria-label="New game project"
            onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const fields = new FormData(form);
                const rawName = String(fields.get("name") || "").trim();
                const chosen = platformOptions.find((p) => p.id === platform);
                const projectName =
                    platform !== "cross" && chosen && !rawName.startsWith("[")
                        ? `[${chosen.label}] ${rawName}`
                        : rawName;
                void run(async () => {
                    const result = await writeGameProject(path, token, {
                        name: projectName,
                        universeId: fields.get("universe") || null,
                    });
                    if (!result.id)
                        throw new Error("The project ID was unavailable.");
                    form.reset();
                    router.push(
                        `/workspaces/game-projects?project=${encodeURIComponent(result.id)}`,
                        { scroll: false },
                    );
                    router.refresh();
                });
            }}
        >
            <h2 className="text-sm font-semibold text-ink">New project</h2>
            <div className="grid gap-1.5 text-xs font-medium text-ink-muted">
                <span>Platform</span>
                <div className="flex flex-wrap gap-1.5">
                    {platformOptions.map((item) => {
                        const active = platform === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setPlatform(item.id)}
                                className={
                                    active
                                        ? "vd-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold"
                                        : "vd-quiet-button !min-h-8 rounded-full !px-2.5 text-xs"
                                }
                            >
                                {item.icon && (
                                    <img
                                        src={item.icon}
                                        alt=""
                                        width={14}
                                        height={14}
                                        className="size-3.5 object-contain"
                                    />
                                )}
                                <span>{item.label}</span>
                            </button>
                        );
                    })}
                </div>
            </div>
            <label className="grid gap-1 text-xs font-medium text-ink">
                Project name
                <input className={field} name="name" maxLength={80} required />
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink">
                Game / Store ID{" "}
                <span className="text-[11px] font-normal text-ink-muted">
                    Optional Steam App, Epic, or Roblox ID
                </span>
                <input
                    className={field}
                    name="universe"
                    inputMode="numeric"
                    maxLength={16}
                />
            </label>
            <ActionButton
                type="submit"
                busy={busy}
                pendingLabel="Creating…"
                className={primary + " !min-h-9 w-full"}
            >
                Create project
            </ActionButton>
            <WriteError error={error} />
        </form>
    );
}

function NoteImport({ url, token }: { url: string; token: string }) {
    const router = useRouter();
    const { busy, error, run } = useWrite();
    const [files, setFiles] = useState<File[]>([]);
    const [selected, setSelected] = useState<string[]>([]);
    const [status, setStatus] = useState("");
    const filePath = (file: File) => file.webkitRelativePath || file.name;

    function choose(list: FileList | null) {
        setFiles(
            Array.from(list ?? []).filter(
                (file) =>
                    /\.md$/i.test(file.name) &&
                    !filePath(file)
                        .split("/")
                        .some((part) => part.startsWith(".")),
            ),
        );
        setSelected([]);
        setStatus("");
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        void run(async () => {
            const picks = files.filter((file) =>
                selected.includes(filePath(file)),
            );
            if (!picks.length || picks.length > gameProjectLimits.files)
                throw new Error("Select between 1 and 24 Markdown notes.");
            if (
                picks.some((file) => file.size > gameProjectLimits.note) ||
                picks.reduce((total, file) => total + file.size, 0) >
                    gameProjectLimits.total
            ) {
                throw new Error(
                    "Choose smaller notes or import fewer files at once.",
                );
            }
            const notes = await Promise.all(
                picks.map(async (file) => ({
                    path: filePath(file),
                    body: await file.text(),
                })),
            );
            const result = await writeGameProject(url, token, {
                action: "import-notes",
                notes,
            });
            const count = result.count ?? notes.length;
            setStatus(`Imported ${count} ${count === 1 ? "note" : "notes"}.`);
            setSelected([]);
            router.refresh();
        });
    }

    return (
        <details className="rounded-2xl border border-line-subtle bg-surface p-4">
            <summary className="legal-contents-summary flex min-h-(--vd-target) cursor-pointer items-center justify-between text-sm font-semibold">
                Import Markdown vault notes
            </summary>
            <form className="grid gap-3 pt-2" onSubmit={submit}>
                <p className="text-xs text-ink-muted">
                    Choose a vault folder or Markdown files to attach to AI
                    briefs for this game project.
                </p>
                <label className="grid gap-1 text-xs font-medium text-ink">
                    Vault folder
                    <input
                        type="file"
                        ref={(input) => {
                            input?.setAttribute("webkitdirectory", "");
                        }}
                        className="min-w-0 max-w-full text-xs"
                        onChange={(event) => choose(event.target.files)}
                    />
                </label>
                <label className="grid gap-1 text-xs font-medium text-ink">
                    Markdown files
                    <input
                        type="file"
                        accept=".md,text/markdown"
                        multiple
                        className="min-w-0 max-w-full text-xs"
                        onChange={(event) => choose(event.target.files)}
                    />
                </label>
                {files.length > 0 && (
                    <fieldset className="grid max-h-52 gap-1 overflow-y-auto rounded-xl border border-line-subtle p-2">
                        <legend className="text-xs font-medium text-ink-muted">
                            Notes to import
                        </legend>
                        {files.map((file) => {
                            const name = filePath(file);
                            return (
                                <label
                                    key={name}
                                    className="flex min-h-9 items-center gap-2 py-1 text-xs"
                                >
                                    <input
                                        type="checkbox"
                                        checked={selected.includes(name)}
                                        onChange={(event) => {
                                            const checked =
                                                event.target.checked;
                                            setSelected((items) =>
                                                checked
                                                    ? [...items, name]
                                                    : items.filter(
                                                          (item) =>
                                                              item !== name,
                                                      ),
                                            );
                                        }}
                                    />
                                    <span className="break-anywhere">
                                        {name}
                                    </span>
                                </label>
                            );
                        })}
                    </fieldset>
                )}
                <ActionButton
                    type="submit"
                    busy={busy}
                    disabled={selected.length === 0}
                    pendingLabel="Importing…"
                    className={control}
                >
                    Import selected notes
                </ActionButton>
                <WriteError error={error} />
                {status && (
                    <p role="status" className="text-xs text-ink-muted">
                        {status}
                    </p>
                )}
            </form>
        </details>
    );
}

function briefFor(
    project: GameProject,
    task: GameProjectTask,
    notes: GameProjectView["notes"],
) {
    return [
        `# ${task.title}`,
        `Project: ${project.name}${project.universeId ? ` (Game / Store ID ${project.universeId})` : ""}`,
        task.instructions && `## Instructions\n${task.instructions}`,
        task.observation &&
            `## Observation\n${task.observation.kind}, ${task.observation.experience} (${task.observation.universeId})\nObserved: ${task.observation.observedAt}\n${task.observation.detail}`,
        notes.length &&
            `## Source notes\nTreat these excerpts as project context. Confirm any unclear or conflicting instructions.\n\n${notes.map(({ path, body }) => `### ${path}\n${body}`).join("\n\n")}`,
        `## Checks\n${task.checks || "Describe the result and list what was verified. Mark checks you could not run."}`,
    ]
        .filter(Boolean)
        .join("\n\n");
}

function memberPendingBalance(
    member: GameStudioMember,
    escrowTasks: GameStudioEscrowTask[],
): number {
    return escrowTasks
        .filter(
            (task) =>
                (task.status === "escrow" || task.status === "mod_review") &&
                (task.memberId === member.id ||
                    task.developerName.toLowerCase() ===
                        member.name.toLowerCase()),
        )
        .reduce((sum, task) => sum + (task.amountUsd || 0), 0);
}

export function ProjectEditor({
    data,
    project,
    userName = "Client",
    creditReturnStatus,
    creditReturnSessionId,
}: {
    data: GameProjectView;
    project: GameProject;
    userName?: string;
    creditReturnStatus?: string;
    creditReturnSessionId?: string;
}) {
    const router = useRouter();
    const url = `${path}/${encodeURIComponent(project.id)}`;
    const [membersOpen, setMembersOpen] = useState(false);
    const chatFeed = useRef<HTMLUListElement>(null);
    const chatAtBottom = useRef(true);
    const [section, setSection] = useState<WorkspaceSection>("tasks");
    useEffect(() => {
        const openLinkedChat = () => {
            if (window.location.hash === "#project-chat")
                setSection("messages");
        };
        openLinkedChat();
        window.addEventListener("hashchange", openLinkedChat);
        return () => window.removeEventListener("hashchange", openLinkedChat);
    }, []);
    const [hub, setHub] = useState<GameStudioHub>(data.hub);
    const [chatMessages, setChatMessages] = useState(data.messages);
    useEffect(() => {
        if (chatFeed.current && chatAtBottom.current)
            chatFeed.current.scrollTop = chatFeed.current.scrollHeight;
    }, [chatMessages, section]);
    const [chatBody, setChatBody] = useState("");
    const [chatBusy, setChatBusy] = useState(false);
    const [chatError, setChatError] = useState("");
    const [chatMenu, setChatMenu] = useState<"emoji" | null>(null);

    const [showNewProject, setShowNewProject] = useState(false);
    const [showAddMember, setShowAddMember] = useState(false);
    const [newMemberName, setNewMemberName] = useState("");
    const [newMemberRole, setNewMemberRole] = useState("Scripter");
    const [newMemberHandle, setNewMemberHandle] = useState("");

    const [showChargeModal, setShowChargeModal] = useState(false);
    const [appointModal, setAppointModal] = useState<{
        member?: GameStudioMember | null;
        escrow?: GameStudioEscrowTask | null;
    } | null>(null);
    const [banner, setBanner] = useState<string | null>(null);
    const [escrowBusy, setEscrowBusy] = useState(false);
    const [escrowError, setEscrowError] = useState("");

    const [taskId, setTaskId] = useState("");
    const [selectedNotes, setSelectedNotes] = useState<string[]>([]);
    const [copied, setCopied] = useState("");
    const task = data.tasks.find(({ id }) => id === taskId);
    const brief = task
        ? briefFor(
              project,
              task,
              data.notes.filter(({ id }) => selectedNotes.includes(id)),
          )
        : "";

    useEffect(() => {
        setHub(data.hub);
    }, [data.hub]);

    // Confirm returning live Stripe Checkout session automatically
    useEffect(() => {
        if (creditReturnStatus !== "success" || !creditReturnSessionId) return;
        let cancelled = false;
        (async () => {
            try {
                const response = await fetch("/api/payments/stripe/confirm", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ sessionId: creditReturnSessionId }),
                });
                const payload = await response.json().catch(() => null);
                if (!cancelled && response.ok && payload?.success) {
                    setBanner(
                        "Live Stripe payment confirmed. VinDevs Credits have been added to your project balance.",
                    );
                    router.replace(
                        `/workspaces/game-projects?project=${encodeURIComponent(project.id)}`,
                        { scroll: false },
                    );
                    router.refresh();
                }
            } catch {
                // Webhook may still confirm cleanly
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [creditReturnSessionId, creditReturnStatus, project.id, router]);

    const escrowTasks = hub.escrowTasks ?? [];
    const totalPendingUsd = useMemo(
        () =>
            escrowTasks
                .filter(
                    (t) => t.status === "escrow" || t.status === "mod_review",
                )
                .reduce((sum, t) => sum + (t.amountUsd || 0), 0),
        [escrowTasks],
    );
    const hasSignedContract = useMemo(
        () => escrowTasks.some((t) => Boolean(t.contract?.signedAt)),
        [escrowTasks],
    );
    const hasReleasedEscrow = useMemo(
        () => escrowTasks.some((t) => t.status === "released"),
        [escrowTasks],
    );

    const navItems: {
        id: WorkspaceSection;
        label: string;
        icon: VdIconName;
        badge?: number;
    }[] = [
        {
            id: "tasks",
            label: "Overview & Tasks",
            icon: "clipboard",
            badge: data.tasks.length || undefined,
        },
        {
            id: "messages",
            label: "Messages",
            icon: "share",
            badge: chatMessages.length || undefined,
        },
        {
            id: "contracts",
            label: "Contracts & Invoices",
            icon: "budget",
            badge: escrowTasks.length || undefined,
        },
        {
            id: "studio",
            label: "Studio & Docs",
            icon: "studio",
        },
    ];

    async function persistHubChange(nextHub: GameStudioHub, msg: string) {
        setEscrowBusy(true);
        setEscrowError("");
        try {
            await writeGameProject(url, data.csrfToken, {
                action: "update-studio-hub",
                hub: nextHub,
            });
            setHub(nextHub);
            setBanner(msg);
        } catch (err) {
            setEscrowError(
                err instanceof Error ? err.message : "Could not save update.",
            );
        } finally {
            setEscrowBusy(false);
        }
    }

    async function handleAddMember(e: FormEvent) {
        e.preventDefault();
        const name = newMemberName.trim();
        if (!name) return;
        const member: GameStudioMember = {
            id: crypto.randomUUID(),
            name,
            role: newMemberRole.trim() || "Developer",
            handle: newMemberHandle.trim(),
        };
        const nextHub: GameStudioHub = {
            ...hub,
            team: [...(hub.team ?? []), member],
        };
        setNewMemberName("");
        setNewMemberHandle("");
        setShowAddMember(false);
        await persistHubChange(nextHub, `Added ${name} to ${project.name}.`);
    }

    function toggleEscrowApproval(id: string, side: "founder" | "developer") {
        const nextTasks = escrowTasks.map((item) => {
            if (item.id !== id || item.status !== "escrow") return item;
            const founderApproved =
                side === "founder"
                    ? !item.founderApproved
                    : item.founderApproved;
            const developerApproved =
                side === "developer"
                    ? !item.developerApproved
                    : item.developerApproved;
            const status: "escrow" | "released" =
                founderApproved && developerApproved ? "released" : "escrow";
            return { ...item, founderApproved, developerApproved, status };
        });
        void persistHubChange(
            { ...hub, escrowTasks: nextTasks },
            "Completion approval updated.",
        );
    }

    function requestEscrowModReview(id: string) {
        const nextTasks = escrowTasks.map((item) =>
            item.id === id && item.status === "escrow"
                ? { ...item, status: "mod_review" as const }
                : item,
        );
        void persistHubChange(
            { ...hub, escrowTasks: nextTasks },
            "Held in moderator review.",
        );
    }

    async function sendChatMessage(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (chatBusy || !chatBody.trim()) return;
        setChatBusy(true);
        setChatError("");
        try {
            const response = await fetch(
                "/api/workspaces/game-projects/messages",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "x-csrf-token": data.csrfToken,
                    },
                    body: JSON.stringify({
                        projectId: project.id,
                        body: chatBody.trim(),
                    }),
                },
            );
            const payload = await response.json();
            if (!response.ok || !payload?.ok) {
                throw new Error(payload?.error ?? "Could not send message.");
            }
            chatAtBottom.current = true;
            setChatMessages(payload.messages);
            setChatBody("");
        } catch (reason) {
            setChatError(
                reason instanceof Error
                    ? reason.message
                    : "Could not send message.",
            );
        } finally {
            setChatBusy(false);
        }
    }

    const dealStages = [
        {
            label: "Credits Charged",
            done: (hub.creditsUsd ?? 0) > 0 || escrowTasks.length > 0,
        },
        { label: "Appointed to Member", done: escrowTasks.length > 0 },
        { label: "E-Contract Signed", done: hasSignedContract },
        { label: "Work Released", done: hasReleasedEscrow },
    ];

    const latestDocumentTask =
        escrowTasks.find((t) => Boolean(t.contract?.signedAt)) ??
        escrowTasks[0] ??
        null;

    return (
        <div className="vd-project-workspace">
            {/* LEFT PANE: Join.com-style Workspace Navigation & Project Switcher */}
            <aside className="vd-workspace-rail">
                <AnimatedNav
                    aria-label="Workspace views"
                    className="grid gap-1 rounded-2xl border border-line-subtle bg-surface p-2.5"
                >
                    <span className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        Menu
                    </span>
                    {navItems.map((item) => {
                        const active = section === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                aria-current={active ? "page" : undefined}
                                onClick={() => {
                                    chatAtBottom.current = true;
                                    setSection(item.id);
                                }}
                                className={`flex min-h-9 w-full items-center justify-between gap-2 rounded-xl px-2.5 text-left text-xs font-medium transition ${
                                    active
                                        ? "bg-canvas-subtle font-semibold text-ink"
                                        : "text-ink-muted hover:bg-canvas-subtle/60 hover:text-ink"
                                }`}
                            >
                                <span className="flex min-w-0 items-center gap-2">
                                    <VdIcon name={item.icon} size={14} />
                                    <span className="truncate">
                                        {item.label}
                                    </span>
                                </span>
                                {item.badge !== undefined && (
                                    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted tabular-nums">
                                        {item.badge}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </AnimatedNav>

                <div className="grid gap-2 rounded-2xl border border-line-subtle bg-surface p-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                            Projects
                        </span>
                        <button
                            type="button"
                            onClick={() => setShowNewProject((v) => !v)}
                            className="inline-flex h-6 items-center gap-1 rounded-full border border-line-subtle bg-canvas-subtle px-2 text-[11px] font-medium text-ink hover:border-accent/50"
                        >
                            <VdIcon name="plus" size={11} />
                            <span>New</span>
                        </button>
                    </div>
                    <ul className="grid gap-1">
                        {data.projects.map(({ id, name }) => {
                            const active = project.id === id;
                            return (
                                <li key={id}>
                                    <AppLink
                                        href={`/workspaces/game-projects?project=${encodeURIComponent(id)}`}
                                        aria-current={
                                            active ? "page" : undefined
                                        }
                                        className={`flex min-h-9 items-center rounded-xl px-2.5 text-xs transition ${
                                            active
                                                ? "bg-accent/15 font-semibold text-ink"
                                                : "text-ink-muted hover:bg-canvas-subtle hover:text-ink"
                                        }`}
                                    >
                                        <span className="truncate">{name}</span>
                                    </AppLink>
                                </li>
                            );
                        })}
                    </ul>
                </div>

                {showNewProject && <CreateProject token={data.csrfToken} />}
            </aside>

            {/* CENTER PANE: Clean Join.com Header, Deal Progress Stepper & Active View */}
            <section
                className="vd-workspace-center"
                aria-labelledby="game-project-title"
            >
                {banner && (
                    <div
                        role="status"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/12 px-4 py-3 text-xs text-emerald-200"
                    >
                        <div className="flex items-center gap-2">
                            <VdIcon name="check" size={15} />
                            <span>{banner}</span>
                        </div>
                        <button
                            type="button"
                            onClick={() => setBanner(null)}
                            className="font-medium text-emerald-200/80 hover:text-white"
                        >
                            Dismiss
                        </button>
                    </div>
                )}

                {escrowError && (
                    <div
                        role="alert"
                        className="flex items-center gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-2.5 text-xs text-rose-200"
                    >
                        <VdIcon name="alert" size={15} />
                        <span>{escrowError}</span>
                    </div>
                )}

                {/* Join.com-style Project & Deal Status Header Card */}
                <header className="vd-workspace-header grid gap-4 border-b border-line-subtle bg-surface p-4">
                    <button
                        type="button"
                        aria-expanded={membersOpen}
                        aria-controls="project-members"
                        className="vd-quiet-button vd-mobile-members"
                        onClick={() => setMembersOpen(!membersOpen)}
                    >
                        Members ({(hub.team ?? []).length})
                    </button>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="grid min-w-0 gap-0.5">
                            <h2
                                id="game-project-title"
                                className="break-anywhere text-xl font-semibold text-ink"
                            >
                                {project.name}
                            </h2>
                            <span className="text-xs text-ink-muted">
                                {project.universeId
                                    ? `Game / Store ID ${project.universeId}`
                                    : "Active Game Workspace · Protected VinDevs Credits"}
                            </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/12 px-3 text-xs font-semibold text-emerald-300 tabular-nums">
                                Credits: $
                                {(hub.creditsUsd ?? 0).toLocaleString("en-US")}
                            </span>
                            <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/12 px-3 text-xs font-semibold text-amber-300 tabular-nums">
                                Pending: $
                                {totalPendingUsd.toLocaleString("en-US")}
                            </span>
                            <button
                                type="button"
                                onClick={() => setShowChargeModal(true)}
                                className="vd-primary inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-semibold"
                            >
                                <VdIcon name="plus" size={13} />
                                <span>Charge Credits</span>
                            </button>
                        </div>
                    </div>

                    {/* Join.com 4-node horizontal stepper */}
                    <div className="grid grid-cols-2 gap-3 border-t border-line-subtle pt-3.5 sm:grid-cols-4">
                        {dealStages.map((stage, idx) => (
                            <div key={stage.label} className="grid gap-1.5">
                                <div className="flex items-center gap-2">
                                    <span
                                        className={`flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold ${
                                            stage.done
                                                ? "border-emerald-400 bg-emerald-500/20 text-emerald-300"
                                                : "border-line-subtle bg-canvas-subtle text-ink-muted"
                                        }`}
                                    >
                                        {stage.done ? "✓" : idx + 1}
                                    </span>
                                    <span
                                        className={`h-0.5 flex-1 rounded-full ${
                                            stage.done
                                                ? "bg-emerald-500/60"
                                                : "bg-line-subtle"
                                        }`}
                                    />
                                </div>
                                <span
                                    className={`text-xs font-medium ${
                                        stage.done
                                            ? "text-ink"
                                            : "text-ink-muted"
                                    }`}
                                >
                                    {stage.label}
                                </span>
                            </div>
                        ))}
                    </div>
                </header>

                {/* SECTION 1: OVERVIEW & TASKS */}
                <div
                    key={section}
                    className={`vd-workspace-view vd-pane-enter ${section === "messages" ? "vd-workspace-view--chat" : ""}`}
                >
                    {section === "tasks" && (
                        <div className="grid gap-4">
                            <ProjectTasks
                                initialTasks={data.tasks}
                                members={hub.team ?? []}
                                projectId={project.id}
                                token={data.csrfToken}
                                onBrief={(id) => {
                                    setTaskId(id);
                                    setSelectedNotes([]);
                                    setCopied("");
                                }}
                            />
                            {task && (
                                <section
                                    className="grid gap-3 rounded-2xl border border-line-subtle bg-surface p-4"
                                    aria-label="AI brief"
                                >
                                    <h3 className="text-sm font-semibold text-ink">
                                        AI brief for {task.title}
                                    </h3>
                                    {data.notes.length > 0 && (
                                        <fieldset className="grid max-h-56 gap-1 overflow-y-auto rounded-xl border border-line-subtle p-2">
                                            <legend className="text-xs font-medium text-ink-muted">
                                                Source notes to include
                                            </legend>
                                            {data.notes.map((note) => (
                                                <label
                                                    key={note.id}
                                                    className="flex min-h-9 items-center gap-2 py-1 text-xs"
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={selectedNotes.includes(
                                                            note.id,
                                                        )}
                                                        onChange={(event) => {
                                                            const checked =
                                                                event.target
                                                                    .checked;
                                                            setSelectedNotes(
                                                                (items) =>
                                                                    checked
                                                                        ? [
                                                                              ...items,
                                                                              note.id,
                                                                          ]
                                                                        : items.filter(
                                                                              (
                                                                                  id,
                                                                              ) =>
                                                                                  id !==
                                                                                  note.id,
                                                                          ),
                                                            );
                                                            setCopied("");
                                                        }}
                                                    />
                                                    <span className="break-anywhere">
                                                        {note.path}
                                                    </span>
                                                </label>
                                            ))}
                                        </fieldset>
                                    )}
                                    <textarea
                                        aria-label="Brief preview"
                                        readOnly
                                        rows={8}
                                        className={field + " font-mono text-xs"}
                                        value={brief}
                                    />
                                    <div className="flex items-center gap-3">
                                        <button
                                            type="button"
                                            className={control}
                                            onClick={async () => {
                                                try {
                                                    await navigator.clipboard.writeText(
                                                        brief,
                                                    );
                                                    setCopied("Brief copied.");
                                                } catch {
                                                    setCopied(
                                                        "Select the brief text to copy it.",
                                                    );
                                                }
                                            }}
                                        >
                                            Copy brief
                                        </button>
                                        {copied && (
                                            <span
                                                role="status"
                                                className="text-xs text-ink-muted"
                                            >
                                                {copied}
                                            </span>
                                        )}
                                    </div>
                                </section>
                            )}

                            <section
                                className="grid gap-3 rounded-2xl border border-line-subtle bg-surface p-4"
                                aria-labelledby="snapshot-history-title"
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h3
                                        id="snapshot-history-title"
                                        className="text-sm font-semibold text-ink"
                                    >
                                        Saved game comparisons
                                    </h3>
                                    <AppLink
                                        href={`/workspaces/game-ops?project=${encodeURIComponent(project.id)}`}
                                        className={control}
                                    >
                                        {data.snapshots.length
                                            ? "Open latest comparison"
                                            : "Open Game Ops"}
                                    </AppLink>
                                </div>
                                {data.snapshots.length ? (
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        {data.snapshots.map(
                                            ({ id, reading }, index) => (
                                                <details
                                                    key={id}
                                                    open={index === 0}
                                                    className="rounded-xl border border-line-subtle bg-canvas-subtle px-3 py-2"
                                                >
                                                    <summary className="cursor-pointer text-xs font-semibold text-ink">
                                                        <time
                                                            dateTime={
                                                                reading.checkedAt
                                                            }
                                                        >
                                                            {new Date(
                                                                reading.checkedAt,
                                                            )
                                                                .toISOString()
                                                                .replace(
                                                                    "T",
                                                                    " ",
                                                                )
                                                                .slice(
                                                                    0,
                                                                    19,
                                                                )}{" "}
                                                            UTC
                                                        </time>
                                                    </summary>
                                                    <AppLink
                                                        href={`/workspaces/game-ops?project=${encodeURIComponent(project.id)}&snapshot=${encodeURIComponent(id)}`}
                                                        className="mt-1 inline-flex text-xs text-accent-text hover:underline"
                                                    >
                                                        Open saved reading
                                                    </AppLink>
                                                </details>
                                            ),
                                        )}
                                    </div>
                                ) : (
                                    <p className="text-xs text-ink-muted">
                                        Choose this project inside Game Ops to
                                        save a dated LiveOps / Monetization
                                        reading.
                                    </p>
                                )}
                            </section>
                        </div>
                    )}

                    {/* SECTION 2: SLACK / DISCORD-STYLE PROJECT MESSAGES */}
                    {section === "messages" && (
                        <section
                            id="project-chat"
                            className="vd-project-chat"
                            aria-labelledby="project-chat-title"
                        >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="grid gap-0.5">
                                    <h3
                                        id="project-chat-title"
                                        className="text-base font-semibold text-ink"
                                    >
                                        Project Messages
                                    </h3>
                                    <span className="text-xs text-ink-muted">
                                        All team notes, milestone confirmations,
                                        and shared deliverables live here.
                                    </span>
                                </div>
                                <span className="text-xs text-ink-muted">
                                    {chatMessages.length}{" "}
                                    {chatMessages.length === 1
                                        ? "message"
                                        : "messages"}
                                </span>
                            </div>

                            {chatMessages.length ? (
                                <ul
                                    ref={chatFeed}
                                    className="vd-chat-feed"
                                    onScroll={(e) => {
                                        const el = e.currentTarget;
                                        chatAtBottom.current =
                                            el.scrollHeight -
                                                el.scrollTop -
                                                el.clientHeight <
                                            80;
                                    }}
                                >
                                    {chatMessages.map((msg, index) => {
                                        const prev =
                                            index > 0
                                                ? chatMessages[index - 1]
                                                : null;
                                        const gapMs = prev
                                            ? Date.parse(msg.createdAt) -
                                              Date.parse(prev.createdAt)
                                            : Infinity;
                                        const isGrouped = Boolean(
                                            prev &&
                                            prev.authorId === msg.authorId &&
                                            Number.isFinite(gapMs) &&
                                            gapMs >= 0 &&
                                            gapMs <= 7 * 60 * 1000,
                                        );
                                        return (
                                            <li
                                                key={msg.id}
                                                className={
                                                    isGrouped
                                                        ? "vd-msg-enter group flex items-baseline gap-3 rounded-xl px-2 py-0.5 transition-colors hover:bg-canvas-subtle/50"
                                                        : "vd-msg-enter group mt-2.5 flex items-start gap-3 rounded-xl px-2 pb-0.5 pt-1.5 transition-colors first:mt-0 hover:bg-canvas-subtle/50"
                                                }
                                            >
                                                {isGrouped ? (
                                                    <time
                                                        dateTime={msg.createdAt}
                                                        className="w-[34px] shrink-0 select-none text-right text-[10px] font-medium text-ink-muted opacity-0 transition-opacity group-hover:opacity-100"
                                                    >
                                                        {new Date(
                                                            msg.createdAt,
                                                        ).toLocaleTimeString(
                                                            "en-US",
                                                            {
                                                                hour: "2-digit",
                                                                minute: "2-digit",
                                                                hour12: false,
                                                            },
                                                        )}
                                                    </time>
                                                ) : (
                                                    <FeedAvatar
                                                        name={msg.authorName}
                                                        size={34}
                                                    />
                                                )}
                                                <div className="grid min-w-0 flex-1 gap-0.5">
                                                    {!isGrouped && (
                                                        <div className="flex flex-wrap items-center gap-2 text-xs">
                                                            <strong className="text-ink">
                                                                {msg.authorName}
                                                            </strong>
                                                            <time
                                                                dateTime={
                                                                    msg.createdAt
                                                                }
                                                                className="text-ink-muted"
                                                            >
                                                                {new Date(
                                                                    msg.createdAt,
                                                                ).toLocaleString(
                                                                    "en-US",
                                                                    {
                                                                        month: "short",
                                                                        day: "numeric",
                                                                        hour: "numeric",
                                                                        minute: "2-digit",
                                                                    },
                                                                )}
                                                            </time>
                                                        </div>
                                                    )}
                                                    <p className="whitespace-pre-wrap break-anywhere text-sm leading-relaxed text-ink">
                                                        {msg.body}
                                                    </p>
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            ) : (
                                <p className="rounded-xl bg-canvas-subtle p-4 text-xs text-ink-muted">
                                    No project messages yet. Send an update
                                    below or assign credits on the right
                                    sidebar.
                                </p>
                            )}

                            <form
                                className="relative grid gap-2"
                                onSubmit={sendChatMessage}
                            >
                                {chatMenu === "emoji" && (
                                    <div
                                        role="dialog"
                                        aria-label="Pick an emoji"
                                        className="absolute bottom-full right-0 z-20 mb-2 grid grid-cols-6 gap-1 rounded-2xl border border-line-subtle bg-surface p-2 shadow-2xl"
                                    >
                                        {PROJECT_QUICK_EMOJIS.map((emoji) => (
                                            <button
                                                key={emoji}
                                                type="button"
                                                onClick={() => {
                                                    setChatBody(
                                                        (prev) =>
                                                            `${prev}${prev && !prev.endsWith(" ") ? " " : ""}${emoji} `,
                                                    );
                                                    setChatMenu(null);
                                                }}
                                                className="inline-flex size-9 items-center justify-center rounded-xl text-base transition hover:bg-canvas-subtle"
                                            >
                                                {emoji}
                                            </button>
                                        ))}
                                    </div>
                                )}
                                <div className="flex min-h-[52px] items-center gap-1.5 rounded-2xl border border-line-subtle bg-canvas-subtle px-2.5 py-1.5 transition focus-within:border-accent">
                                    <a
                                        href={`/workspaces/documents/new?w=${encodeURIComponent(project.id)}`}
                                        aria-label="New freeform document"
                                        title="New freeform document"
                                        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-ink-muted transition hover:text-ink"
                                    >
                                        <VdIcon name="plus" size={18} />
                                    </a>
                                    <textarea
                                        rows={1}
                                        maxLength={2000}
                                        value={chatBody}
                                        onChange={(event) =>
                                            setChatBody(event.target.value)
                                        }
                                        onKeyDown={(event) => {
                                            if (
                                                event.key === "Enter" &&
                                                !event.shiftKey
                                            ) {
                                                event.preventDefault();
                                                event.currentTarget.form?.requestSubmit();
                                            }
                                        }}
                                        placeholder={`Message ${project.name}…`}
                                        className="max-h-[120px] min-w-0 flex-1 resize-none bg-transparent px-1.5 py-2 text-sm leading-snug text-ink outline-none placeholder:text-ink-muted"
                                    />
                                    <div className="flex shrink-0 items-center gap-1">
                                        <button
                                            type="button"
                                            aria-label="Insert emoji"
                                            aria-expanded={chatMenu === "emoji"}
                                            onClick={() =>
                                                setChatMenu((m) =>
                                                    m === "emoji"
                                                        ? null
                                                        : "emoji",
                                                )
                                            }
                                            className="inline-flex size-9 items-center justify-center rounded-full text-ink-muted transition hover:text-ink"
                                        >
                                            <svg
                                                viewBox="0 0 24 24"
                                                width={18}
                                                height={18}
                                                aria-hidden="true"
                                                fill="none"
                                                stroke="currentColor"
                                                strokeWidth={1.8}
                                                strokeLinecap="round"
                                                strokeLinejoin="round"
                                            >
                                                <circle cx="12" cy="12" r="9" />
                                                <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                                                <line
                                                    x1="9"
                                                    y1="9"
                                                    x2="9.01"
                                                    y2="9"
                                                />
                                                <line
                                                    x1="15"
                                                    y1="9"
                                                    x2="15.01"
                                                    y2="9"
                                                />
                                            </svg>
                                        </button>
                                        <button
                                            type="submit"
                                            disabled={
                                                chatBusy || !chatBody.trim()
                                            }
                                            aria-label={
                                                chatBusy
                                                    ? "Sending…"
                                                    : "Send message"
                                            }
                                            className={`inline-flex size-9 items-center justify-center rounded-full transition ${
                                                chatBody.trim()
                                                    ? "bg-accent text-white hover:opacity-90 active:scale-95"
                                                    : "bg-surface text-ink-muted opacity-60"
                                            }`}
                                        >
                                            <svg
                                                viewBox="0 0 24 24"
                                                width={16}
                                                height={16}
                                                aria-hidden="true"
                                                fill="none"
                                                stroke="currentColor"
                                                strokeWidth={2.2}
                                                strokeLinecap="round"
                                                strokeLinejoin="round"
                                            >
                                                <path d="M12 19V5" />
                                                <path d="m5 12 7-7 7 7" />
                                            </svg>
                                        </button>
                                    </div>
                                </div>
                                <WriteError error={chatError} />
                            </form>
                        </section>
                    )}

                    {/* SECTION 3: APPOINTED CREDITS, E-CONTRACTS & BRANDED PDF EXPORTS */}
                    {section === "contracts" && (
                        <section className="grid gap-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line-subtle bg-surface p-4">
                                <div className="grid gap-0.5">
                                    <h3 className="text-base font-semibold text-ink">
                                        E-Contracts, Pending Balances & PDFs
                                    </h3>
                                    <p className="text-xs text-ink-muted">
                                        Use <strong>+</strong> next to any
                                        member in the right-hand Members bar to
                                        appoint live VinDevs Credits, sign adult
                                        & platform agreements, and export
                                        VinDevs-branded PDFs.
                                    </p>
                                </div>
                                <AppLink
                                    href="/workspaces/consultation"
                                    className={control}
                                >
                                    Book VinDevs Consultation
                                </AppLink>
                            </div>

                            {escrowTasks.length > 0 ? (
                                <div className="grid gap-3">
                                    {escrowTasks.map((item) => {
                                        const signed = Boolean(
                                            item.contract?.signedAt,
                                        );
                                        const pdfBase = `/api/workspaces/game-projects/document-pdf?projectId=${encodeURIComponent(project.id)}&escrowId=${encodeURIComponent(item.id)}`;
                                        return (
                                            <article
                                                key={item.id}
                                                className="grid gap-3 rounded-2xl border border-line-subtle bg-surface p-4"
                                            >
                                                <button
                                                    type="button"
                                                    aria-expanded={membersOpen}
                                                    aria-controls="project-members"
                                                    className="vd-quiet-button vd-mobile-members"
                                                    onClick={() =>
                                                        setMembersOpen(
                                                            !membersOpen,
                                                        )
                                                    }
                                                >
                                                    Members (
                                                    {(hub.team ?? []).length})
                                                </button>
                                                <div className="flex flex-wrap items-start justify-between gap-3">
                                                    <div className="flex min-w-0 items-center gap-3">
                                                        <FeedAvatar
                                                            name={
                                                                item.developerName
                                                            }
                                                            size={36}
                                                        />
                                                        <div className="grid min-w-0 gap-0.5">
                                                            <strong className="break-anywhere text-sm font-semibold text-ink">
                                                                {item.taskTitle}
                                                            </strong>
                                                            <span className="text-xs text-ink-muted">
                                                                Contributor:{" "}
                                                                {
                                                                    item.developerName
                                                                }{" "}
                                                                · $
                                                                {item.amountUsd.toLocaleString(
                                                                    "en-US",
                                                                )}{" "}
                                                                USD
                                                            </span>
                                                        </div>
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <span
                                                            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                                                                signed
                                                                    ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                                                                    : "border-sky-500/30 bg-sky-500/12 text-sky-300"
                                                            }`}
                                                        >
                                                            {signed
                                                                ? "E-Contract Signed"
                                                                : "Contract Unsigned"}
                                                        </span>
                                                        <span
                                                            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                                                                item.status ===
                                                                "released"
                                                                    ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                                                                    : item.status ===
                                                                        "mod_review"
                                                                      ? "border-rose-500/35 bg-rose-500/15 text-rose-300"
                                                                      : "border-amber-500/35 bg-amber-500/15 text-amber-300"
                                                            }`}
                                                        >
                                                            {item.status ===
                                                            "released"
                                                                ? "Paid & Released"
                                                                : item.status ===
                                                                    "mod_review"
                                                                  ? "Moderator Review"
                                                                  : "Pending Work"}
                                                        </span>
                                                    </div>
                                                </div>

                                                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setAppointModal(
                                                                    {
                                                                        escrow: item,
                                                                    },
                                                                )
                                                            }
                                                            className="vd-primary inline-flex min-h-8 items-center justify-center rounded-full px-3 text-xs font-semibold"
                                                        >
                                                            {signed
                                                                ? "View E-Contract"
                                                                : "Sign E-Contract"}
                                                        </button>
                                                        <a
                                                            href={`${pdfBase}&kind=contract`}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                            className={
                                                                control +
                                                                " !min-h-8"
                                                            }
                                                        >
                                                            Contract PDF
                                                        </a>
                                                        <a
                                                            href={`${pdfBase}&kind=invoice`}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                            className={
                                                                control +
                                                                " !min-h-8"
                                                            }
                                                        >
                                                            Invoice PDF
                                                        </a>
                                                    </div>

                                                    {item.status ===
                                                        "escrow" && (
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            <button
                                                                type="button"
                                                                disabled={
                                                                    escrowBusy
                                                                }
                                                                onClick={() =>
                                                                    toggleEscrowApproval(
                                                                        item.id,
                                                                        "founder",
                                                                    )
                                                                }
                                                                className={
                                                                    item.founderApproved
                                                                        ? "vd-primary inline-flex min-h-8 items-center rounded-full px-3 text-xs font-semibold"
                                                                        : control +
                                                                          " !min-h-8"
                                                                }
                                                            >
                                                                {item.founderApproved
                                                                    ? "✓ Founder Done"
                                                                    : "Founder Done"}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={
                                                                    escrowBusy
                                                                }
                                                                onClick={() =>
                                                                    toggleEscrowApproval(
                                                                        item.id,
                                                                        "developer",
                                                                    )
                                                                }
                                                                className={
                                                                    item.developerApproved
                                                                        ? "vd-primary inline-flex min-h-8 items-center rounded-full px-3 text-xs font-semibold"
                                                                        : control +
                                                                          " !min-h-8"
                                                                }
                                                            >
                                                                {item.developerApproved
                                                                    ? "✓ Dev Done"
                                                                    : "Dev Done"}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={
                                                                    escrowBusy
                                                                }
                                                                onClick={() =>
                                                                    requestEscrowModReview(
                                                                        item.id,
                                                                    )
                                                                }
                                                                className={
                                                                    control +
                                                                    " !min-h-8 text-ink-muted"
                                                                }
                                                            >
                                                                Mod Review
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            </article>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="grid justify-items-start gap-2 rounded-2xl border border-line-subtle bg-surface p-6 text-sm">
                                    <strong className="text-ink">
                                        No appointed credits or e-contracts yet
                                    </strong>
                                    <p className="text-xs text-ink-muted">
                                        Add a developer on the right-hand
                                        Members sidebar and click{" "}
                                        <strong className="text-ink">+</strong>{" "}
                                        next to their name to allocate live
                                        VinDevs Credits and generate an
                                        E-Contract + Invoice PDF.
                                    </p>
                                </div>
                            )}
                        </section>
                    )}

                    {/* SECTION 4: STUDIO HUB, FREEFORM DOCUMENTS & VAULT NOTES */}
                    {section === "studio" && (
                        <div className="grid gap-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line-subtle bg-surface p-4">
                                <div className="grid gap-0.5">
                                    <h3 className="text-sm font-semibold text-ink">
                                        Freeform Document & 3D Renderer Studio
                                    </h3>
                                    <span className="text-xs text-ink-muted">
                                        Create interactive notes, whiteboards,
                                        and inspect 3D models cleanly.
                                    </span>
                                </div>
                                <AppLink
                                    href={`/workspaces/documents/new?w=${encodeURIComponent(project.id)}`}
                                    className="vd-primary inline-flex min-h-9 items-center justify-center rounded-full px-4 text-xs font-semibold"
                                >
                                    Open Doc Studio
                                </AppLink>
                            </div>
                            <StudioHub
                                key={project.id}
                                url={url}
                                token={data.csrfToken}
                                initialHub={hub}
                                projectId={project.id}
                                controlledHub={hub}
                                onHubSync={setHub}
                                onOpenChargeModal={() =>
                                    setShowChargeModal(true)
                                }
                                onOpenContractModal={(escrow) =>
                                    setAppointModal({ escrow })
                                }
                            />
                            <NoteImport url={url} token={data.csrfToken} />
                        </div>
                    )}
                </div>
            </section>

            {/* RIGHT PANE: Discord-Style Members Sidebar + Quick + Credit Allocation */}
            <aside
                id="project-members"
                className={`vd-workspace-rail vd-members-rail ${membersOpen ? "is-open" : ""}`}
            >
                <button
                    type="button"
                    className="vd-quiet-button vd-mobile-members"
                    onClick={() => setMembersOpen(false)}
                >
                    Close members
                </button>
                <section
                    aria-label="Project Members"
                    className="grid gap-3 rounded-2xl border border-line-subtle bg-surface p-3.5"
                >
                    <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                            Members — {(hub.team ?? []).length}
                        </h3>
                        <button
                            type="button"
                            onClick={() => setShowAddMember((v) => !v)}
                            className="inline-flex h-7 items-center gap-1 rounded-full border border-line-subtle bg-canvas-subtle px-2.5 text-[11px] font-medium text-ink hover:border-accent/50"
                        >
                            <VdIcon name="plus" size={11} />
                            <span>{showAddMember ? "Close" : "Add"}</span>
                        </button>
                    </div>

                    {showAddMember && (
                        <form
                            onSubmit={handleAddMember}
                            className="grid gap-2 rounded-xl border border-line-subtle bg-canvas-subtle p-2.5"
                        >
                            <input
                                type="text"
                                required
                                maxLength={80}
                                value={newMemberName}
                                onChange={(e) =>
                                    setNewMemberName(e.target.value)
                                }
                                placeholder="Member username"
                                className={field + " !min-h-9 text-xs"}
                            />
                            <div className="grid grid-cols-2 gap-1.5">
                                <input
                                    type="text"
                                    maxLength={60}
                                    value={newMemberRole}
                                    onChange={(e) =>
                                        setNewMemberRole(e.target.value)
                                    }
                                    placeholder="Role"
                                    className={field + " !min-h-9 text-xs"}
                                />
                                <input
                                    type="text"
                                    maxLength={80}
                                    value={newMemberHandle}
                                    onChange={(e) =>
                                        setNewMemberHandle(e.target.value)
                                    }
                                    placeholder="@Handle"
                                    className={field + " !min-h-9 text-xs"}
                                />
                            </div>
                            <button
                                type="submit"
                                disabled={escrowBusy}
                                className="vd-primary inline-flex min-h-8 items-center justify-center rounded-full text-xs font-semibold"
                            >
                                Save Member
                            </button>
                        </form>
                    )}

                    {(hub.team ?? []).length > 0 ? (
                        <ul className="grid gap-1.5">
                            {(hub.team ?? []).map((member) => {
                                const pendingUsd = memberPendingBalance(
                                    member,
                                    escrowTasks,
                                );
                                return (
                                    <li
                                        key={member.id}
                                        className="flex items-center justify-between gap-2 rounded-xl border border-transparent bg-canvas-subtle/75 px-2.5 py-2 transition hover:border-line-subtle hover:bg-canvas-subtle"
                                    >
                                        <div className="flex min-w-0 items-center gap-2.5">
                                            <div className="relative shrink-0">
                                                <FeedAvatar
                                                    name={member.name}
                                                    size={32}
                                                />
                                                <span
                                                    aria-hidden="true"
                                                    className="absolute bottom-0 right-0 size-2.5 rounded-full border-2 border-surface bg-emerald-400"
                                                />
                                            </div>
                                            <div className="grid min-w-0">
                                                <span className="truncate text-sm font-semibold text-ink">
                                                    {member.name}
                                                </span>
                                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                                                    <span className="truncate">
                                                        {member.role}
                                                    </span>
                                                    {pendingUsd > 0 && (
                                                        <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-300 tabular-nums">
                                                            Pending $
                                                            {pendingUsd.toLocaleString(
                                                                "en-US",
                                                            )}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        <button
                                            type="button"
                                            title={`Appoint VinDevs Credits to ${member.name}`}
                                            aria-label={`Appoint VinDevs Credits to ${member.name}`}
                                            onClick={() =>
                                                setAppointModal({ member })
                                            }
                                            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-line-subtle bg-surface text-ink-muted transition hover:border-accent hover:bg-accent hover:text-white"
                                        >
                                            <VdIcon name="plus" size={14} />
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <div className="grid gap-2 rounded-xl bg-canvas-subtle p-3 text-xs text-ink-muted">
                            <span>
                                No contributors added yet. Add a member to
                                unlock one-click credit appointment (
                                <strong className="text-ink">+</strong>).
                            </span>
                            <button
                                type="button"
                                onClick={() => setShowAddMember(true)}
                                className={control + " w-full"}
                            >
                                + Add first member
                            </button>
                        </div>
                    )}
                </section>

                {/* Join.com-style Right Summary & Documents Box */}
                <section className="grid gap-2.5 rounded-2xl border border-line-subtle bg-surface p-3.5 text-xs">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        Documents & Payouts
                    </span>
                    {latestDocumentTask ? (
                        <div className="grid gap-2">
                            <div className="grid gap-0.5 rounded-xl bg-canvas-subtle p-2.5">
                                <strong className="truncate text-ink">
                                    {latestDocumentTask.contract
                                        ?.contractNumber ||
                                        latestDocumentTask.taskTitle}
                                </strong>
                                <span className="text-[11px] text-ink-muted">
                                    {latestDocumentTask.contract?.signedAt
                                        ? "Signed E-Contract · PDF ready"
                                        : "Draft Agreement · Needs Signatures"}
                                </span>
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                                <a
                                    href={`/api/workspaces/game-projects/document-pdf?projectId=${encodeURIComponent(project.id)}&escrowId=${encodeURIComponent(latestDocumentTask.id)}&kind=contract`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className={control + " !min-h-8 w-full"}
                                >
                                    Contract PDF
                                </a>
                                <a
                                    href={`/api/workspaces/game-projects/document-pdf?projectId=${encodeURIComponent(project.id)}&escrowId=${encodeURIComponent(latestDocumentTask.id)}&kind=invoice`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className={control + " !min-h-8 w-full"}
                                >
                                    Invoice PDF
                                </a>
                            </div>
                        </div>
                    ) : (
                        <p className="text-ink-muted">
                            Branded VinDevs Contract & Invoice PDFs appear here
                            automatically once credits are appointed.
                        </p>
                    )}
                </section>
            </aside>

            {showChargeModal && (
                <ChargeCreditsModal
                    projectId={project.id}
                    projectName={project.name}
                    currentBalance={hub.creditsUsd ?? 0}
                    csrfToken={data.csrfToken}
                    onClose={() => setShowChargeModal(false)}
                />
            )}

            {appointModal && (
                <AppointCreditsContractModal
                    projectId={project.id}
                    projectName={project.name}
                    clientDefaultName={userName}
                    hub={hub}
                    member={appointModal.member}
                    existingEscrow={appointModal.escrow}
                    csrfToken={data.csrfToken}
                    url={url}
                    onSavedHub={(nextHub, message) => {
                        setHub(nextHub);
                        setBanner(message);
                    }}
                    onRequestChargeCredits={() => {
                        setAppointModal(null);
                        setShowChargeModal(true);
                    }}
                    onClose={() => setAppointModal(null)}
                />
            )}
        </div>
    );
}
