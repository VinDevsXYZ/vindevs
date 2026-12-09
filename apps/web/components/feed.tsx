"use client";

import {
    Fragment,
    useMemo,
    useRef,
    useState,
    useTransition,
    type ChangeEvent,
} from "react";
import type { FeedReplyView, HomeFeedPost, HomeViewData } from "@contracts/home";
import {
    MODEL_ACCEPT,
    PHOTO_ACCEPT,
    uploadStandardFile,
} from "../lib/media-upload";
import { ActionButton } from "./action-button";
import { FeedAvatar } from "./feed-avatar";
import { VdIcon } from "./icons";
import {
    ModelCommenter,
    parseModelPins,
    parseSingleModelPin,
} from "./model-commenter";
import { ProfileOverlay } from "./profile-overlay";

type Viewer = NonNullable<HomeViewData["viewer"]>;

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
function since(iso: string) {
    const ms = Date.now() - Date.parse(iso);
    if (!Number.isFinite(ms)) return "";
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 1) return "now";
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d`;
    if (days < 31) return `${Math.floor(days / 7)}w`;
    return dateFormat.format(new Date(iso));
}

function toMentionHandle(name: string) {
    return name.trim().replace(/\s+/g, "");
}

function renderMentionText(text: string) {
    const parts = text.split(/(@[A-Za-z0-9_.-]{2,32}\b)/g);
    return parts.map((part, index) =>
        part.startsWith("@") && part.length > 2 ? (
            <span key={index} className="vd-mention">
                {part}
            </span>
        ) : (
            <Fragment key={index}>{part}</Fragment>
        ),
    );
}

type ParsedVideo =
    | { kind: "youtube"; embedUrl: string; sourceUrl: string }
    | { kind: "vimeo"; embedUrl: string; sourceUrl: string }
    | { kind: "streamable"; embedUrl: string; sourceUrl: string }
    | { kind: "x"; sourceUrl: string };

function parseVideoInText(text: string): ParsedVideo | null {
    const urls = text.match(/https?:\/\/[^\s)]+/gi);
    if (!urls) return null;
    for (const raw of urls) {
        try {
            const url = new URL(raw);
            const host = url.hostname.toLowerCase();
            if (host === "youtu.be") {
                const id = url.pathname.replace(/^\/+/, "").split("/")[0];
                if (id && /^[A-Za-z0-9_-]{6,16}$/.test(id)) {
                    return {
                        kind: "youtube",
                        embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
                        sourceUrl: raw,
                    };
                }
            }
            if (host === "www.youtube.com" || host === "youtube.com" || host === "m.youtube.com") {
                const v = url.searchParams.get("v");
                const shorts = url.pathname.match(/^\/(?:shorts|embed)\/([A-Za-z0-9_-]{6,16})/);
                const id = v || shorts?.[1];
                if (id && /^[A-Za-z0-9_-]{6,16}$/.test(id)) {
                    return {
                        kind: "youtube",
                        embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
                        sourceUrl: raw,
                    };
                }
            }
            if (host === "vimeo.com" || host === "www.vimeo.com") {
                const id = url.pathname.replace(/^\/+/, "").split("/")[0];
                if (id && /^\d{5,14}$/.test(id)) {
                    return {
                        kind: "vimeo",
                        embedUrl: `https://player.vimeo.com/video/${id}`,
                        sourceUrl: raw,
                    };
                }
            }
            if (host === "streamable.com" || host === "www.streamable.com") {
                const id = url.pathname.replace(/^\/+/, "").split("/")[0];
                if (id && /^[A-Za-z0-9]{4,12}$/.test(id)) {
                    return {
                        kind: "streamable",
                        embedUrl: `https://streamable.com/e/${id}`,
                        sourceUrl: raw,
                    };
                }
            }
            if (
                (host === "x.com" || host === "www.x.com" || host === "twitter.com" || host === "www.twitter.com") &&
                /\/status\/\d+/.test(url.pathname)
            ) {
                return { kind: "x", sourceUrl: raw };
            }
        } catch {
            continue;
        }
    }
    return null;
}

function parseImagesInText(text: string): string[] {
    const matches =
        text.match(
            /(?:https?:\/\/|\/(?:api\/)?media\/)[^\s)]+\.(?:png|jpe?g|webp|gif)(?:\?[^\s)]*)?/gi,
        ) ?? [];
    return [...new Set(matches)].slice(0, 3);
}

function parseModelInText(text: string): string | null {
    const match = text.match(
        /(?:https?:\/\/|\/(?:api\/)?media\/)[^\s)]+\.(?:glb|gltf|obj|fbx|stl|ply)(?:\?[^\s)]*)?/i,
    );
    return match ? match[0] : null;
}

function stripEmbeddedMediaUrls(text: string): string {
    return text
        .replace(
            /(?:https?:\/\/|\/(?:api\/)?media\/)[^\s)]+\.(?:png|jpe?g|webp|gif|glb|gltf|obj|fbx|stl|ply)(?:\?[^\s)]*)?/gi,
            "",
        )
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

const Icon = ({ d }: { d: string }) => (
    <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="size-[18px] shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
    >
        <path d={d} />
    </svg>
);
const LIKE = "M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3Zm0 0 4.5-7.5a2 2 0 0 1 3.6 1.6L14 9h4.6a2 2 0 0 1 2 2.5l-1.7 7A2 2 0 0 1 17 20H7";
const COMMENT = "M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.9-.9L3 20.5l1.6-4.6A8.4 8.4 0 0 1 3.6 11.5a8.4 8.4 0 0 1 9-8.4 8.4 8.4 0 0 1 8.4 8.4Z";
const TRASH = "M4 7h16M10 11v6M14 11v6M5 7l1 13a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-13M9 7V4h6v3";

const action =
    "legal-link inline-flex min-h-(--vd-target) flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-sm px-3 text-sm font-medium text-ink-muted";

async function send(path: string, body: unknown, csrfToken: string, method = "POST") {
    const response = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok)
        throw new Error(payload?.error ?? "That did not go through. Try again.");
    return payload;
}

async function read(path: string) {
    const response = await fetch(path, { cache: "no-store" });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload)
        throw new Error(payload?.error ?? "Could not load this. Try again.");
    return payload;
}

const feedPath = (following: boolean) => following ? "/api/feed?following=1" : "/api/feed";

function MentionSuggestions({
    value,
    candidates,
    onPick,
}: {
    value: string;
    candidates: string[];
    onPick: (nextValue: string) => void;
}) {
    const match = value.match(/(?:^|\s)@([A-Za-z0-9_.-]{0,24})$/);
    if (!match) return null;
    const query = (match[1] ?? "").toLowerCase();
    const filtered = candidates
        .filter((name) => {
            const handle = toMentionHandle(name).toLowerCase();
            return handle.length >= 2 && (!query || handle.includes(query) || name.toLowerCase().includes(query));
        })
        .slice(0, 5);
    if (!filtered.length) return null;

    return (
        <div
            role="listbox"
            aria-label="Mention someone"
            className="grid gap-1 rounded-md border border-line bg-surface p-1 shadow-lg"
        >
            {filtered.map((name) => {
                const handle = toMentionHandle(name);
                return (
                    <button
                        key={name}
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => {
                            const replaced = value.replace(
                                /(^|\s)@[A-Za-z0-9_.-]{0,24}$/,
                                `$1@${handle} `,
                            );
                            onPick(replaced);
                        }}
                        className="legal-link flex min-h-(--vd-target) items-center justify-between rounded-sm px-3 text-left text-sm"
                    >
                        <span className="font-medium text-ink">{name}</span>
                        <span className="text-xs text-ink-muted">@{handle}</span>
                    </button>
                );
            })}
        </div>
    );
}

function Replies({
    id,
    postId,
    replies,
    viewer,
    mentionCandidates,
    onChange,
    onShowPinInModel,
}: {
    id: string;
    postId: string;
    replies: FeedReplyView[];
    viewer: Viewer | null;
    mentionCandidates: string[];
    onChange: (value: FeedReplyView[]) => void;
    onShowPinInModel?: (replyId: string) => void;
}) {
    const [body, setBody] = useState("");
    const [replyingTo, setReplyingTo] = useState<{ id: string; authorName: string } | null>(null);
    const [selectedAuthor, setSelectedAuthor] = useState<FeedReplyView["author"] | null>(null);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState<string | null>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);

    const { topLevel, childrenByParent } = useMemo(() => {
        const ids = new Set(replies.map((r) => r.id));
        const byParent = new Map<string, FeedReplyView[]>();
        const roots: FeedReplyView[] = [];
        for (const reply of replies) {
            const parentId = reply.parentReplyId;
            if (parentId && ids.has(parentId)) {
                const list = byParent.get(parentId) ?? [];
                list.push(reply);
                byParent.set(parentId, list);
            } else {
                roots.push(reply);
            }
        }
        return { topLevel: roots, childrenByParent: byParent };
    }, [replies]);

    const localCandidates = useMemo(() => {
        const names = new Set(mentionCandidates);
        for (const reply of replies) {
            if (reply.author.name && !reply.author.isViewer) {
                names.add(reply.author.name);
            }
        }
        return [...names];
    }, [mentionCandidates, replies]);

    function startReplyTo(reply: FeedReplyView, rootId: string) {
        const handle = toMentionHandle(reply.author.name);
        setReplyingTo({ id: rootId, authorName: reply.author.name });
        setBody((current) =>
            current.trim() ? current : `@${handle} `,
        );
        requestAnimationFrame(() => inputRef.current?.focus());
    }

    async function change(replyId?: string) {
        if (!viewer || busy) return;
        setBusy(replyId ?? "post");
        setError("");
        try {
            if (replyId) {
                await send("/api/feed/replies", { postId, replyId }, viewer.csrfToken, "DELETE");
                onChange(replies.filter((reply) => reply.id !== replyId));
            } else {
                const result = await send(
                    "/api/feed/replies",
                    {
                        postId,
                        body,
                        parentReplyId: replyingTo?.id ?? null,
                    },
                    viewer.csrfToken,
                );
                onChange(result.replies);
                setBody("");
                setReplyingTo(null);
            }
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Try again.");
        } finally {
            setBusy(null);
        }
    }

    function renderReplyRow(reply: FeedReplyView, rootId: string, nested = false) {
        const pin = parseSingleModelPin(reply.body);
        const replyDisplayText = pin ? pin.text : reply.body;
        return (
            <div
                key={reply.id}
                className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 ${nested ? "py-2" : "py-3"}`}
            >
                <button
                    type="button"
                    onClick={() => setSelectedAuthor(reply.author)}
                    aria-label={`View ${reply.author.name} quick profile`}
                    className="grid min-h-9 min-w-9 place-items-center rounded-full transition hover:opacity-85"
                >
                    <FeedAvatar
                        name={reply.author.name}
                        src={reply.author.avatarUrl}
                        size={nested ? 28 : 32}
                    />
                </button>
                <div className="grid min-w-0 gap-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                        <button
                            type="button"
                            onClick={() => setSelectedAuthor(reply.author)}
                            className="inline-flex min-h-9 items-center font-semibold text-ink hover:underline"
                        >
                            {reply.author.name}
                        </button>
                        <time className="text-ink-muted" dateTime={reply.createdAt}>
                            {since(reply.createdAt)}
                        </time>
                        {pin && (
                            <span className="rounded-full border border-line-subtle bg-canvas-subtle px-2 py-0.5 text-[11px] text-accent-text">
                                3D comment
                            </span>
                        )}
                    </div>
                    <p className="whitespace-pre-wrap break-anywhere text-sm">
                        {renderMentionText(replyDisplayText)}
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                        {pin && onShowPinInModel && (
                            <button
                                type="button"
                                onClick={() => onShowPinInModel(reply.id)}
                                className="legal-link inline-flex min-h-(--vd-target) w-fit items-center gap-1.5 rounded-sm px-2 text-xs font-medium text-accent-text"
                            >
                                <VdIcon name="model3d" size={13} />
                                <span>Show in model</span>
                            </button>
                        )}
                        {viewer && (
                            <button
                                type="button"
                                onClick={() => startReplyTo(reply, rootId)}
                                className="legal-link min-h-(--vd-target) w-fit rounded-sm px-2 text-xs font-medium text-ink-muted"
                            >
                                Reply
                            </button>
                        )}
                        {reply.canDelete && (
                            <ActionButton
                                className="legal-link min-h-(--vd-target) w-fit rounded-sm px-2 text-xs"
                                type="button"
                                busy={busy === reply.id}
                                disabled={busy !== null}
                                pendingLabel="Removing…"
                                onClick={() => void change(reply.id)}
                            >
                                Remove
                            </ActionButton>
                        )}
                    </div>
                </div>
            </div>
        );
    }

    return (
        <section id={id} aria-label="Replies" className="grid min-w-0 gap-3 border-t border-line-subtle pt-3">
            {topLevel.length ? (
                <ul className="grid divide-y divide-line-subtle">
                    {topLevel.map((reply) => {
                        const children = childrenByParent.get(reply.id) ?? [];
                        return (
                            <li key={reply.id} className="grid">
                                {renderReplyRow(reply, reply.id)}
                                {children.length > 0 && (
                                    <div className="ml-4 grid border-l border-line-subtle pl-4">
                                        {children.map((child) =>
                                            renderReplyRow(child, reply.id, true),
                                        )}
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            ) : <p className="text-sm text-ink-muted">No replies yet.</p>}
            {viewer ? (
                <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); void change(); }}>
                    {replyingTo && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-line-subtle bg-canvas-subtle px-3 py-1.5 text-xs">
                            <span className="text-ink-muted">
                                Replying to <strong className="text-ink">@{toMentionHandle(replyingTo.authorName)}</strong>
                            </span>
                            <button
                                type="button"
                                onClick={() => setReplyingTo(null)}
                                className="legal-link rounded-sm px-2 py-1 text-xs"
                            >
                                Cancel
                            </button>
                        </div>
                    )}
                    <label className="grid gap-1 text-sm">
                        Write a reply (use @ to mention someone)
                        <textarea
                            ref={inputRef}
                            className="auth-field w-full min-w-0 border border-control-line bg-canvas px-3 py-2 text-base"
                            value={body}
                            onChange={(event) => setBody(event.target.value)}
                            maxLength={3000}
                            rows={2}
                            placeholder="Write a reply or type @ to mention"
                            required
                        />
                    </label>
                    <MentionSuggestions
                        value={body}
                        candidates={localCandidates}
                        onPick={setBody}
                    />
                    <ActionButton className="vd-quiet-button" busy={busy === "post"} disabled={busy !== null || !body.trim()} pendingLabel="Posting…" type="submit">
                        Post reply
                    </ActionButton>
                </form>
            ) : <a className="legal-link w-fit text-sm underline" href={`/login?redirect=${encodeURIComponent(`/#post-${postId}`)}`}>Sign in to reply</a>}
            {error && <p role="alert" className="text-sm text-(--vd-danger-text)">{error}</p>}
            <ProfileOverlay
                person={selectedAuthor}
                open={Boolean(selectedAuthor)}
                onClose={() => setSelectedAuthor(null)}
            />
        </section>
    );
}

function ReportPost({ postId, viewer }: { postId: string; viewer: Viewer }) {
    const [reason, setReason] = useState("");
    const [busy, setBusy] = useState(false);
    const [sent, setSent] = useState(false);
    const [error, setError] = useState("");

    async function report() {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            await send("/api/feed/report", { postId, reason }, viewer.csrfToken);
            setSent(true);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not send the report.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <details className="grid gap-2">
            <summary className="legal-contents-summary min-h-(--vd-target) w-fit cursor-pointer content-center text-sm text-ink-muted">Report post</summary>
            {sent ? <p role="status" className="text-sm">Report sent to staff.</p> : (
                <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); void report(); }}>
                    <label className="grid gap-1 text-sm">
                        Why are you reporting this post?
                        <textarea className="auth-field w-full border border-control-line bg-canvas px-3 py-2 text-base" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={2} required />
                    </label>
                    <ActionButton className="vd-quiet-button" busy={busy} disabled={!reason.trim()} pendingLabel="Sending…" type="submit">
                        Send report
                    </ActionButton>
                </form>
            )}
            {error && <p className="text-sm text-(--vd-danger-text)" role="alert">{error}</p>}
        </details>
    );
}

function Post({
    post,
    viewer,
    mentionCandidates,
    onReplace,
    followingOnly,
    feedBusy,
}: {
    post: HomeFeedPost;
    viewer: Viewer | null;
    mentionCandidates: string[];
    onReplace: (posts: HomeFeedPost[]) => void;
    followingOnly: boolean;
    feedBusy: boolean;
}) {
    const [liked, setLiked] = useState(post.likedByViewer);
    const [likeCount, setLikeCount] = useState(post.likeCount);
    const [expanded, setExpanded] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [error, setError] = useState("");
    const [pending, start] = useTransition();
    const [followBusy, setFollowBusy] = useState(false);
    const [openReplies, setOpenReplies] = useState(false);
    const [replies, setReplies] = useState<FeedReplyView[]>([]);
    const [readingReplies, setReadingReplies] = useState(false);
    const [copiedLink, setCopiedLink] = useState(false);
    const [playingVideo, setPlayingVideo] = useState(false);
    const [profileOpen, setProfileOpen] = useState(false);
    const [focusedPinId, setFocusedPinId] = useState<string | null>(null);
    const modelRef = useRef<HTMLDivElement>(null);
    const repliesId = `replies-${post.id}`;
    const long = post.body.length > 320;
    const embeddedVideo = useMemo(() => parseVideoInText(post.body), [post.body]);
    const embeddedImages = useMemo(() => parseImagesInText(post.body), [post.body]);
    const embeddedModel = useMemo(() => parseModelInText(post.body), [post.body]);
    const displayBody = useMemo(() => stripEmbeddedMediaUrls(post.body), [post.body]);
    const modelPins = useMemo(() => parseModelPins(replies), [replies]);

    function copyPostLink() {
        const shareUrl = `${window.location.origin}/#post-${post.id}`;
        void navigator.clipboard?.writeText(shareUrl).then(() => {
            setCopiedLink(true);
            setTimeout(() => setCopiedLink(false), 1800);
        });
    }

    async function toggleReplies() {
        if (openReplies) { setOpenReplies(false); return; }
        setReadingReplies(true);
        setError("");
        try {
            const result = await read(`/api/feed/replies?postId=${encodeURIComponent(post.id)}`);
            setReplies(result.replies);
            setOpenReplies(true);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not load the replies.");
        } finally {
            setReadingReplies(false);
        }
    }

    async function addPinComment(formattedBody: string) {
        if (!viewer) return;
        const result = await send(
            "/api/feed/replies",
            { postId: post.id, body: formattedBody },
            viewer.csrfToken,
        );
        setReplies(result.replies);
        setOpenReplies(true);
    }

    async function follow() {
        if (!viewer || followBusy) return;
        setFollowBusy(true);
        setError("");
        try {
            const result = await send("/api/feed/follow", { postId: post.id, following: !post.followedByViewer, followingOnly }, viewer.csrfToken);
            onReplace(result.posts);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not save the follow.");
        } finally {
            setFollowBusy(false);
        }
    }

    const like = () => {
        if (!viewer) {
            window.location.href = "/login?redirect=%2F";
            return;
        }
        const next = !liked;
        setLiked(next);
        setLikeCount((count) => count + (next ? 1 : -1));
        setError("");
        void send("/api/feed/like", { postId: post.id }, viewer.csrfToken)
            .then((result) => {
                setLiked(Boolean(result?.liked));
                setLikeCount(Number(result?.likeCount ?? 0));
            })
            .catch((cause: Error) => {
                setLiked(!next);
                setLikeCount((count) => count + (next ? -1 : 1));
                setError(cause.message);
            });
    };

    const remove = () => {
        if (!viewer) return;
        start(async () => {
            await send(feedPath(followingOnly), { postId: post.id }, viewer.csrfToken, "DELETE")
                .then((result) => {
                    setConfirmDelete(false);
                    onReplace(result.posts ?? []);
                })
                .catch((cause: Error) => setError(cause.message));
        });
    };

    return (
        <article
            id={`post-${post.id}`}
            className="vd-card grid min-w-0 gap-3 overflow-hidden rounded-lg border border-line bg-surface p-4"
        >
            <header className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                <button
                    type="button"
                    onClick={() => setProfileOpen(true)}
                    aria-label={`View ${post.author.name} quick profile`}
                    className="group flex min-h-(--vd-target) w-fit max-w-full items-center gap-3 rounded-lg text-left transition hover:opacity-90"
                >
                    <FeedAvatar name={post.author.name} src={post.author.avatarUrl} />
                    <span className="grid min-w-0 gap-0.5">
                        <span className="break-anywhere font-semibold leading-tight text-ink group-hover:underline">
                            {post.author.name}
                            {post.author.isViewer && (
                                <span className="ml-2 text-xs font-normal text-ink-muted">
                                    You
                                </span>
                            )}
                        </span>
                        <span className="text-xs font-normal text-ink-muted">
                            <time dateTime={post.createdAt}>{since(post.createdAt)}</time>
                        </span>
                    </span>
                </button>
                {viewer && !post.author.isViewer && (
                    <ActionButton type="button" className="vd-quiet-button" busy={followBusy} disabled={feedBusy} pendingLabel="Saving…" aria-label={post.followedByViewer ? `Unfollow ${post.author.name}` : `Follow ${post.author.name}`} onClick={() => void follow()}>
                        {post.followedByViewer ? "Following" : "Follow"}
                    </ActionButton>
                )}
                {post.canDelete && (
                    <button
                        type="button"
                        onClick={() => setConfirmDelete((v) => !v)}
                        disabled={pending || feedBusy}
                        aria-label="Delete this post"
                        className="legal-link grid size-(--vd-target) place-items-center rounded-sm text-ink-muted"
                    >
                        <Icon d={TRASH} />
                    </button>
                )}
            </header>

            {confirmDelete && (
                <div
                    role="alertdialog"
                    aria-label="Confirm post deletion"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-(--vd-danger-border) bg-(--vd-danger-surface) px-3 py-2 text-sm"
                >
                    <span className="text-(--vd-danger-text)">
                        Delete this post? This cannot be undone.
                    </span>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            className="vd-quiet-button !min-h-9 !px-3 text-xs"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={remove}
                            disabled={pending}
                            className="inline-flex min-h-9 items-center rounded-md bg-(--vd-danger-solid) px-3 text-xs font-semibold text-(--vd-danger-on-solid)"
                        >
                            {pending ? "Deleting…" : "Delete post"}
                        </button>
                    </div>
                </div>
            )}

            {displayBody && (
                <>
                    <p
                        className={`max-w-prose whitespace-pre-line break-anywhere ${long && !expanded ? "line-clamp-4" : ""}`}
                    >
                        {renderMentionText(displayBody)}
                    </p>
                    {displayBody.length > 320 && !expanded && (
                        <button
                            type="button"
                            onClick={() => setExpanded(true)}
                            className="legal-link w-fit min-h-(--vd-target) text-sm font-medium text-ink-muted"
                        >
                            Read more
                        </button>
                    )}
                </>
            )}

            {embeddedImages.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2">
                    {embeddedImages.map((src) => (
                        <div key={src} className="vd-frame">
                            <img src={src} alt="Post attachment" loading="lazy" />
                        </div>
                    ))}
                </div>
            )}

            {embeddedModel && (
                <div ref={modelRef} className="min-w-0">
                    <ModelCommenter
                        modelUrl={embeddedModel}
                        pins={modelPins}
                        canComment={Boolean(viewer)}
                        onAddPinComment={addPinComment}
                        focusedPinId={focusedPinId}
                        onClearFocus={() => setFocusedPinId(null)}
                    />
                </div>
            )}

            {embeddedVideo && embeddedVideo.kind !== "x" && (
                playingVideo ? (
                    <div className="relative z-0 isolate aspect-video overflow-hidden rounded-lg border border-line-subtle bg-canvas">
                        <iframe
                            title="Embedded video"
                            src={embeddedVideo.embedUrl}
                            className="relative z-0 h-full w-full"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen
                        />
                    </div>
                ) : (
                    <button
                        type="button"
                        onClick={() => setPlayingVideo(true)}
                        className="group relative flex aspect-video w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-lg border border-line-subtle bg-canvas-subtle p-6 text-center transition hover:border-line hover:bg-surface-hover"
                    >
                        <span className="grid size-14 place-items-center rounded-full bg-accent text-(--vd-accent-on-solid) shadow-lg transition group-hover:scale-105 group-active:scale-95">
                            <svg
                                viewBox="0 0 24 24"
                                width={24}
                                height={24}
                                aria-hidden="true"
                                fill="currentColor"
                                className="block"
                            >
                                <path d="M8.5 6v12l10.5-6-10.5-6z" />
                            </svg>
                        </span>
                        <span className="text-sm font-semibold text-ink">
                            Play{" "}
                            {embeddedVideo.kind === "youtube"
                                ? "YouTube"
                                : embeddedVideo.kind === "vimeo"
                                  ? "Vimeo"
                                  : "Streamable"}{" "}
                            video
                        </span>
                        <span className="max-w-full truncate text-xs text-ink-muted">
                            {embeddedVideo.sourceUrl}
                        </span>
                    </button>
                )
            )}
            {embeddedVideo && embeddedVideo.kind === "x" && (
                <a
                    href={embeddedVideo.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-3 rounded-md border border-line-subtle bg-canvas-subtle px-3 py-2.5 text-sm transition hover:border-line"
                >
                    <span className="flex items-center gap-2 font-medium text-ink">
                        <VdIcon name="video" size={16} />
                        <span>Watch video post on X</span>
                    </span>
                    <span className="truncate text-xs text-ink-muted">
                        {embeddedVideo.sourceUrl}
                    </span>
                </a>
            )}

            {likeCount > 0 && (
                <p className="text-xs text-ink-muted">
                    {likeCount} {likeCount === 1 ? "reaction" : "reactions"}
                </p>
            )}

            <div className="flex flex-wrap items-center gap-1 border-t border-line-subtle pt-1">
                <button
                    type="button"
                    onClick={like}
                    aria-pressed={liked}
                    className={`${action} ${liked ? "!text-accent" : ""}`}
                >
                    <Icon d={LIKE} />
                    <span>Like</span>
                </button>
                <ActionButton type="button" busy={readingReplies} pendingLabel="Loading…" className={action} aria-expanded={openReplies} aria-controls={repliesId} onClick={() => void toggleReplies()}>
                    <span className="inline-flex items-center gap-2 whitespace-nowrap">
                        <Icon d={COMMENT} />
                        <span>Replies</span>
                    </span>
                </ActionButton>
                <button
                    type="button"
                    onClick={copyPostLink}
                    className={action}
                >
                    <VdIcon name={copiedLink ? "check" : "share"} size={17} />
                    <span>{copiedLink ? "Copied link" : "Share"}</span>
                </button>
            </div>
            <div hidden={!openReplies} id={repliesId}>
                {openReplies && (
                    <Replies
                        id={`${repliesId}-content`}
                        postId={post.id}
                        replies={replies}
                        viewer={viewer}
                        mentionCandidates={mentionCandidates}
                        onChange={setReplies}
                        onShowPinInModel={(replyId) => {
                            setFocusedPinId(replyId);
                            modelRef.current?.scrollIntoView({
                                behavior: "smooth",
                                block: "center",
                            });
                        }}
                    />
                )}
            </div>
            {viewer && !post.author.isViewer && <ReportPost postId={post.id} viewer={viewer} />}
            {error && (
                <p role="alert" className="text-sm text-(--vd-danger-text)">
                    {error}
                </p>
            )}
            <ProfileOverlay
                person={post.author}
                open={profileOpen}
                onClose={() => setProfileOpen(false)}
                followed={post.followedByViewer}
                followBusy={followBusy}
                onToggleFollow={
                    viewer && !post.author.isViewer
                        ? () => void follow()
                        : undefined
                }
            />
        </article>
    );
}

function Composer({
    viewer,
    mentionCandidates,
    onReplace,
    feedBusy,
    followingOnly,
}: {
    viewer: Viewer;
    mentionCandidates: string[];
    onReplace: (posts: HomeFeedPost[]) => void;
    feedBusy: boolean;
    followingOnly: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [showMediaImporter, setShowMediaImporter] = useState(false);
    const [mediaKind, setMediaKind] = useState<"video" | "image" | "model">("video");
    const [mediaUrl, setMediaUrl] = useState("");
    const [attachedMedia, setAttachedMedia] = useState<
        Array<{ kind: "image" | "model"; url: string; name: string }>
    >([]);
    const [uploading, setUploading] = useState(false);
    const [uploadNotice, setUploadNotice] = useState("");
    const [body, setBody] = useState("");
    const [error, setError] = useState("");
    const [pending, start] = useTransition();
    const fileInputRef = useRef<HTMLInputElement>(null);

    const submit = () => {
        const finalBody = [
            body.trim(),
            ...attachedMedia.map((item) => item.url),
        ]
            .filter(Boolean)
            .join("\n");
        if (!finalBody) return;
        setError("");
        start(async () => {
            await send(feedPath(followingOnly), { body: finalBody }, viewer.csrfToken)
                .then((result) => {
                    onReplace(result.posts ?? []);
                    setBody("");
                    setMediaUrl("");
                    setAttachedMedia([]);
                    setUploadNotice("");
                    setShowMediaImporter(false);
                    setOpen(false);
                })
                .catch((cause: Error) => setError(cause.message));
        });
    };

    async function handleFileSelected(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file || (mediaKind !== "image" && mediaKind !== "model")) return;
        setError("");
        setUploadNotice("");
        setUploading(true);
        try {
            const uploaded = await uploadStandardFile(file, mediaKind);
            setAttachedMedia((prev) => [
                ...prev,
                {
                    kind: mediaKind,
                    url: uploaded.url,
                    name: uploaded.originalName,
                },
            ]);
            setUploadNotice(`Attached ${uploaded.originalName}`);
            setShowMediaImporter(false);
        } catch (cause) {
            setError(
                cause instanceof Error
                    ? cause.message
                    : "Could not upload file. Try again.",
            );
        } finally {
            setUploading(false);
        }
    }

    function attachMediaUrl() {
        const clean = mediaUrl.trim();
        if (!clean) return;
        if (mediaKind === "video" && !parseVideoInText(clean)) {
            setError("Paste a valid YouTube, X, Vimeo, or Streamable video URL.");
            return;
        }
        if (mediaKind === "image" && !parseImagesInText(clean).length) {
            setError("Paste a direct image link ending in .png, .jpg, .webp, or .gif.");
            return;
        }
        if (mediaKind === "model" && !parseModelInText(clean)) {
            setError("Paste a 3D model link ending in .glb, .gltf, .obj, .fbx, .stl, or .ply.");
            return;
        }
        setError("");
        setBody((prev) => (prev.trim() ? `${prev.trim()}\n${clean}` : clean));
        setMediaUrl("");
        setShowMediaImporter(false);
    }

    return (
        <section
            aria-label="Write a post"
            className="vd-card grid gap-3 rounded-lg border border-line bg-surface p-4"
        >
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
                <FeedAvatar name={viewer.name} src={viewer.avatarUrl} size={40} />
                {open ? (
                    <div className="grid gap-2">
                        <label className="text-sm font-medium">
                            <span className="sr-only">What are you working on?</span>
                            <textarea
                                autoFocus
                                rows={4}
                                value={body}
                                maxLength={3000}
                                onChange={(event) => setBody(event.target.value)}
                                placeholder="What are you working on? Paste a video, image, or .glb model link, or @mention a builder"
                                className="auth-field w-full min-w-0 border border-control-line bg-canvas px-3 py-2 text-base"
                            />
                        </label>
                        <MentionSuggestions
                            value={body}
                            candidates={mentionCandidates}
                            onPick={setBody}
                        />
                        {attachedMedia.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                                {attachedMedia.map((item) => (
                                    <span
                                        key={item.url}
                                        className="inline-flex items-center gap-2 rounded-full border border-line-subtle bg-canvas-subtle px-3 py-1 text-xs text-ink"
                                    >
                                        <VdIcon
                                            name={item.kind === "image" ? "image" : "model3d"}
                                            size={13}
                                        />
                                        <span className="max-w-[14rem] truncate">
                                            {item.name}
                                        </span>
                                        <button
                                            type="button"
                                            aria-label={`Remove ${item.name}`}
                                            onClick={() =>
                                                setAttachedMedia((prev) =>
                                                    prev.filter((m) => m.url !== item.url),
                                                )
                                            }
                                            className="text-ink-muted hover:text-ink"
                                        >
                                            ×
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                ) : (
                    <button
                        type="button"
                        onClick={() => setOpen(true)}
                        className="vd-composer-trigger flex min-h-(--vd-target) items-center justify-between gap-2 px-4 text-left text-sm text-ink-muted"
                    >
                        <span>What are you working on?</span>
                        <span className="inline-flex items-center gap-2 text-xs text-ink-muted">
                            <VdIcon name="image" size={15} />
                            <VdIcon name="video" size={15} />
                            <VdIcon name="model3d" size={15} />
                        </span>
                    </button>
                )}
            </div>
            {open && showMediaImporter && (
                <div className="grid gap-3 rounded-md border border-line-subtle bg-canvas-subtle p-3">
                    <div className="vd-segmented">
                        {(
                            [
                                { id: "video", label: "Video", icon: "video" },
                                { id: "image", label: "Picture", icon: "image" },
                                { id: "model", label: "3D Model", icon: "model3d" },
                            ] as const
                        ).map((item) => (
                            <button
                                key={item.id}
                                type="button"
                                aria-pressed={mediaKind === item.id}
                                onClick={() => setMediaKind(item.id)}
                                className="vd-segmented__item gap-1.5"
                            >
                                <VdIcon name={item.icon} size={14} />
                                <span>{item.label}</span>
                            </button>
                        ))}
                    </div>
                    {(mediaKind === "image" || mediaKind === "model") && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-control-line bg-surface px-3 py-2.5">
                            <input
                                ref={fileInputRef}
                                type="file"
                                className="hidden"
                                accept={mediaKind === "image" ? PHOTO_ACCEPT : MODEL_ACCEPT}
                                onChange={(e) => void handleFileSelected(e)}
                            />
                            <div className="grid gap-0.5">
                                <span className="text-xs font-medium text-ink">
                                    {mediaKind === "image"
                                        ? "Upload photo directly (up to 10 MB free)"
                                        : "Upload 3D model directly (up to 10 MB free)"}
                                </span>
                                <span className="text-xs text-ink-muted">
                                    {mediaKind === "image"
                                        ? "PNG, JPG, WebP, or GIF"
                                        : "GLB, GLTF, OBJ, FBX, STL, or PLY"}
                                </span>
                            </div>
                            <button
                                type="button"
                                disabled={uploading || pending}
                                onClick={() => fileInputRef.current?.click()}
                                className="vd-quiet-button"
                            >
                                <VdIcon name="upload" size={15} />
                                <span>
                                    {uploading
                                        ? "Uploading…"
                                        : mediaKind === "image"
                                          ? "Choose photo"
                                          : "Choose 3D file"}
                                </span>
                            </button>
                        </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                        <input
                            type="text"
                            value={mediaUrl}
                            onChange={(e) => setMediaUrl(e.target.value)}
                            placeholder={
                                mediaKind === "video"
                                    ? "https://youtube.com/watch?v=... or https://x.com/..."
                                    : mediaKind === "image"
                                      ? "Or paste an image URL (.png, .jpg, .webp, .gif)"
                                      : "Or paste a 3D model URL (.glb, .gltf, .obj, .fbx)"
                            }
                            className="auth-field min-w-0 flex-1 px-3 text-sm"
                        />
                        <button
                            type="button"
                            onClick={attachMediaUrl}
                            disabled={!mediaUrl.trim() || uploading}
                            className="vd-quiet-button"
                        >
                            Attach
                        </button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-2.5 text-xs">
                        <span className="flex items-center gap-2 text-ink-muted">
                            <VdIcon name="upload" size={15} />
                            <span>
                                Photos & 3D models up to 10 MB upload free. Files
                                over 10 MB or direct videos (up to 500 MB) use
                                Storage Pro.
                            </span>
                        </span>
                        <a
                            href="/workspaces/consultation?topic=other"
                            className="font-medium text-(--vd-premium-text) hover:underline whitespace-nowrap"
                        >
                            Get 500 MB Storage Pro
                        </a>
                    </div>
                </div>
            )}
            {open && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                        type="button"
                        onClick={() => setShowMediaImporter((v) => !v)}
                        className="vd-quiet-button mr-auto"
                    >
                        <VdIcon name="image" size={16} />
                        <span>{showMediaImporter ? "Hide media" : "Add media"}</span>
                    </button>
                    <span className="text-xs text-ink-muted">
                        {body.length}/3000
                    </span>
                    <button
                        type="button"
                        onClick={() => {
                            setOpen(false);
                            setAttachedMedia([]);
                            setShowMediaImporter(false);
                            setError("");
                        }}
                        className="vd-quiet-button"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={submit}
                        disabled={
                            pending ||
                            feedBusy ||
                            (!body.trim() && attachedMedia.length === 0)
                        }
                        className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                    >
                        {pending ? "Posting…" : "Post"}
                    </button>
                </div>
            )}
            {error && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-(--vd-danger-text)">
                    <span>{error}</span>
                    {error.includes("Storage Pro") && (
                        <a
                            href="/workspaces/consultation?topic=other"
                            className="font-medium text-(--vd-premium-text) hover:underline whitespace-nowrap"
                        >
                            Upgrade to 500 MB Storage Pro
                        </a>
                    )}
                </div>
            )}
            {uploadNotice && !error && (
                <p role="status" className="text-xs text-(--vd-success-text)">
                    {uploadNotice}
                </p>
            )}
        </section>
    );
}

export function Feed({
    initialPosts,
    viewer,
}: {
    initialPosts: HomeFeedPost[];
    viewer: Viewer | null;
}) {
    const [posts, setPosts] = useState(initialPosts);
    const [followingOnly, setFollowingOnly] = useState(false);
    const [loading, setLoading] = useState<boolean | null>(null);
    const [error, setError] = useState("");
    const visibleMode = useRef(followingOnly);

    const mentionCandidates = useMemo(() => {
        const names = new Set<string>();
        for (const post of posts) {
            if (post.author.name && !post.author.isViewer) {
                names.add(post.author.name);
            }
        }
        return [...names];
    }, [posts]);

    const replaceVisiblePosts = (value: HomeFeedPost[]) => {
        if (visibleMode.current === followingOnly) setPosts(value);
    };
    async function showFeed(following: boolean) {
        if (following === followingOnly || loading !== null) return;
        setLoading(following);
        setError("");
        try {
            const result = await read(feedPath(following));
            visibleMode.current = following;
            setPosts(result.posts);
            setFollowingOnly(following);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not load the feed.");
        } finally {
            setLoading(null);
        }
    }
    return (
        <div className="grid min-w-0 gap-3">
            {viewer && (
                <Composer
                    viewer={viewer}
                    mentionCandidates={mentionCandidates}
                    onReplace={replaceVisiblePosts}
                    followingOnly={followingOnly}
                    feedBusy={loading !== null}
                />
            )}
            {viewer && (
                <div className="vd-segmented" role="group" aria-label="Show posts">
                    {[false, true].map((following) => (
                        <ActionButton
                            key={String(following)}
                            className="vd-segmented__item"
                            type="button"
                            busy={loading === following}
                            disabled={loading !== null}
                            pendingLabel="Loading…"
                            aria-pressed={followingOnly === following}
                            onClick={() => void showFeed(following)}
                        >
                            {following ? "Following" : "All posts"}
                        </ActionButton>
                    ))}
                </div>
            )}
            {error && <p role="alert" className="text-sm text-(--vd-danger-text)">{error}</p>}
            {followingOnly && !posts.length && <p className="rounded-lg border border-line bg-surface p-4 text-sm text-ink-muted">Follow a developer from All posts to see their updates here.</p>}
            {posts.map((post) => (
                <Post
                    key={post.id}
                    post={post}
                    viewer={viewer}
                    mentionCandidates={mentionCandidates}
                    onReplace={replaceVisiblePosts}
                    followingOnly={followingOnly}
                    feedBusy={loading !== null}
                />
            ))}
        </div>
    );
}
