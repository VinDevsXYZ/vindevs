"use client";

import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type MouseEvent,
} from "react";
import type { WorkspaceMessages } from "@contracts/workspaces";
import { FeedAvatar } from "../../../components/feed-avatar";
import { VdIcon } from "../../../components/icons";
import { casePath, projectQuery } from "../_components/frame";
import { Composer } from "./composer";
import { MessageHistory, type MessageReplyTarget } from "./history";

const path = "/workspaces/messages";
type Pane = {
    project: string | null;
    data: WorkspaceMessages | null;
    loading: boolean;
    error: boolean;
};

export function Conversations({
    initial,
    initialProject,
}: {
    initial: WorkspaceMessages;
    initialProject: string | null;
}) {
    const [pane, setPane] = useState<Pane>({
        project: initialProject,
        data: initial,
        loading: false,
        error: false,
    });
    const [rooms, setRooms] = useState(initial.workspaces);
    const gameProjects = pane.data?.gameProjects ?? initial.gameProjects ?? [];
    const [replyTo, setReplyTo] = useState<MessageReplyTarget | null>(null);
    const [hasSwitched, setHasSwitched] = useState(false);
    const requested = useRef(initialProject);
    const pending = useRef<AbortController | null>(null);

    const load = useCallback(
        async (project: string | null, refresh = false) => {
            pending.current?.abort();
            const controller = new AbortController();
            pending.current = controller;
            requested.current = project;
            setPane((previous) => ({
                project,
                data: refresh ? previous.data : null,
                loading: true,
                error: false,
            }));
            try {
                const response = await fetch(
                    `/api/view${path}${projectQuery(project ?? undefined)}`,
                    {
                        cache: "no-store",
                        signal: controller.signal,
                    },
                );
                if (!response.ok) throw new Error("Could not load messages");
                const reply:
                    | { kind: "view"; data: WorkspaceMessages }
                    | { kind: "redirect" } = await response.json();
                if (controller.signal.aborted) return;
                if (reply.kind === "redirect") {
                    window.location.assign(
                        `/login/start?redirect=${encodeURIComponent(path + projectQuery(project ?? undefined))}`,
                    );
                    return;
                }
                if (reply.kind !== "view" || !reply.data)
                    throw new Error("Invalid messages response");
                setRooms(reply.data.workspaces);
                setPane({
                    project,
                    data: reply.data,
                    loading: false,
                    error: false,
                });
            } catch {
                if (!controller.signal.aborted)
                    setPane((previous) => ({
                        ...previous,
                        loading: false,
                        error: true,
                    }));
            }
        },
        [],
    );

    useEffect(() => {
        function restore() {
            if (window.location.pathname !== path) return;
            const project = new URLSearchParams(window.location.search).get(
                "w",
            );
            if (project === requested.current) return;
            setHasSwitched(true);
            void load(project);
        }
        window.addEventListener("popstate", restore);
        return () => {
            window.removeEventListener("popstate", restore);
            pending.current?.abort();
        };
    }, [load]);

    function open(event: MouseEvent<HTMLAnchorElement>, project: string) {
        if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
        )
            return;
        event.preventDefault();
        if (project === requested.current && !pane.error) return;
        if (project !== requested.current)
            window.history.pushState(null, "", path + projectQuery(project));
        setReplyTo(null);
        setHasSwitched(true);
        void load(project);
    }

    const active = pane.data?.active;
    const displayedProject = pane.project ?? active?.id ?? rooms[0]?.id;
    const selected = rooms.find(({ id }) => id === displayedProject);
    const title = active?.title ?? selected?.title;
    const fullChat = active && casePath(active.id);
    const showSkeleton = pane.loading && !pane.data;
    const ready = pane.data && active && fullChat && pane.data.thread;

    return (
        <div className="vd-conversations">
            {(rooms.length > 0 || gameProjects.length > 0) && (
                <nav
                    aria-label="Project conversations"
                    className="grid min-w-0 gap-3 rounded-lg border border-line bg-surface p-3"
                >
                    {rooms.length > 0 && (
                        <div>
                            <p className="px-2 pb-2 text-sm font-semibold">
                                Deal chats
                            </p>
                            <ul className="grid max-h-48 gap-1.5 overflow-y-auto md:max-h-[42dvh]">
                                {rooms.map((room) => {
                                    const avatarUrl =
                                        room.developerAvatar ||
                                        room.clientAvatar;
                                    const partnerName =
                                        room.developerName ||
                                        room.clientName ||
                                        room.title;
                                    const activeRoom =
                                        room.id === displayedProject;
                                    return (
                                        <li key={room.id} className="min-w-0">
                                            <a
                                                href={
                                                    path + projectQuery(room.id)
                                                }
                                                onClick={(event) =>
                                                    open(event, room.id)
                                                }
                                                aria-current={
                                                    activeRoom
                                                        ? "true"
                                                        : undefined
                                                }
                                                className={`vd-app-link flex min-h-(--vd-target) items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                                                    activeRoom
                                                        ? "bg-accent text-(--vd-accent-on-solid)"
                                                        : "hover:bg-surface-hover"
                                                }`}
                                            >
                                                <FeedAvatar
                                                    name={partnerName}
                                                    src={avatarUrl}
                                                    size={32}
                                                />
                                                <div className="grid min-w-0 flex-1 gap-0.5">
                                                    <span className="truncate font-semibold">
                                                        {room.title}
                                                    </span>
                                                    <span
                                                        className={`truncate text-xs ${
                                                            activeRoom
                                                                ? "text-white/80"
                                                                : "text-ink-muted"
                                                        }`}
                                                    >
                                                        {room.caseStatus}
                                                        {room.dealValue
                                                            ? ` · ${room.dealValue}`
                                                            : ""}
                                                    </span>
                                                </div>
                                                {room.unreadMessages > 0 && (
                                                    <span className="rounded-full bg-white/15 px-2 py-0.5 text-xs tabular-nums">
                                                        {room.unreadMessages}
                                                    </span>
                                                )}
                                            </a>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    )}
                    {gameProjects.length > 0 && (
                        <div
                            className={
                                rooms.length > 0
                                    ? "border-t border-line pt-3"
                                    : ""
                            }
                        >
                            <p className="px-2 pb-2 text-sm font-semibold">
                                Game project chats
                            </p>
                            <ul className="grid max-h-40 gap-1 overflow-y-auto md:max-h-[30dvh]">
                                {gameProjects.map((proj) => (
                                    <li key={proj.id} className="min-w-0">
                                        <a
                                            href={`/workspaces/game-projects?project=${encodeURIComponent(proj.id)}#project-chat`}
                                            className="flex min-h-(--vd-target) items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition hover:bg-surface-hover"
                                        >
                                            <span className="grid size-8 shrink-0 place-items-center rounded-full border border-line-subtle bg-canvas-subtle text-accent-text">
                                                <VdIcon
                                                    name="gameOps"
                                                    size={15}
                                                />
                                            </span>
                                            <span className="truncate">
                                                {proj.name}
                                            </span>
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </nav>
            )}
            <section className="vd-conversation-pane" aria-label="Conversation">
                {title && (
                    <header className="flex min-h-(--vd-target) flex-wrap items-center justify-between gap-2">
                        <h2 className="break-anywhere">{title}</h2>
                        {fullChat && (
                            <a
                                href={fullChat}
                                className="vd-quiet-button !min-h-9 !rounded-full !px-3.5 text-xs font-medium"
                            >
                                <VdIcon name="external" size={14} />
                                <span>Open deal room</span>
                            </a>
                        )}
                    </header>
                )}
                <div role="status" className="sr-only">
                    {showSkeleton
                        ? "Loading messages…"
                        : hasSwitched && ready
                          ? `Opened ${title}`
                          : ""}
                </div>
                {pane.error && (
                    <div className="grid gap-2 rounded-lg border border-line bg-surface p-4">
                        <p role="alert">
                            {pane.data
                                ? "Couldn’t refresh messages."
                                : "Couldn’t open this conversation."}
                        </p>
                        <button
                            type="button"
                            onClick={() =>
                                void load(pane.project, Boolean(pane.data))
                            }
                            className="legal-link min-h-(--vd-target) w-fit border border-control-line px-3 text-sm"
                        >
                            Try again
                        </button>
                    </div>
                )}
                {showSkeleton && (
                    <div
                        aria-hidden="true"
                        className="grid min-h-48 content-start gap-4 rounded-lg border border-line bg-surface p-4"
                    >
                        <span className="vd-loading-block w-1/4" />
                        <span className="vd-loading-block w-3/4" />
                        <span className="vd-loading-block mt-4 w-1/4" />
                        <span className="vd-loading-block w-1/2" />
                    </div>
                )}
                {pane.data && active && fullChat && pane.data.thread ? (
                    <div
                        key={active.id}
                        className={`vd-conversation-thread ${hasSwitched ? "vd-pane-enter" : ""}`}
                    >
                        <MessageHistory
                            fillHeight
                            thread={pane.data.thread}
                            viewerId={pane.data.viewerId}
                            fullChat={fullChat}
                            caseId={active.id}
                            csrfToken={pane.data.csrfToken}
                            onReply={setReplyTo}
                        />
                        {pane.data.posting.canPost ? (
                            <Composer
                                caseId={active.id}
                                csrfToken={pane.data.csrfToken}
                                placeholder={`Message ${title || "this deal"}…`}
                                replyTo={replyTo}
                                onClearReply={() => setReplyTo(null)}
                                onSent={() => {
                                    if (requested.current === pane.project)
                                        void load(pane.project, true);
                                }}
                            />
                        ) : (
                            <p className="text-sm text-ink-muted">
                                {pane.data.posting.blockReason ||
                                    "You can read this conversation."}
                            </p>
                        )}
                    </div>
                ) : (
                    !pane.loading &&
                    !pane.error && (
                        <div className="grid gap-3 rounded-lg border border-line bg-surface p-4">
                            <p>
                                {rooms.length
                                    ? "Pick a project to see its messages."
                                    : gameProjects.length
                                      ? "Select a game project chat on the left, or start a deal to open a client-developer deal room."
                                      : "No project chats yet. Create a game project or start a deal to open a project chat."}
                            </p>
                            {!rooms.length && (
                                <div className="flex flex-wrap gap-2">
                                    <a
                                        href="/workspaces/game-projects"
                                        className="vd-quiet-button"
                                    >
                                        Open game projects
                                    </a>
                                    <a
                                        href="/workspaces/game-projects"
                                        className="vd-quiet-button"
                                    >
                                        Start a deal
                                    </a>
                                </div>
                            )}
                        </div>
                    )
                )}
            </section>
        </div>
    );
}
