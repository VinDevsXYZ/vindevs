"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { WorkspaceMessages } from "@contracts/workspaces";
import { FeedAvatar } from "../../../components/feed-avatar";
import { VdIcon } from "../../../components/icons";
import { ModelCommenter } from "../../../components/model-commenter";
import {
    ProfileOverlay,
    type ProfileOverlayPerson,
} from "../../../components/profile-overlay";
import { mediaUrl } from "../../../lib/media-url";

const dateTime = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
});

const shortTime = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
});

const GROUP_WINDOW_MS = 7 * 60 * 1000;

const QUICK_REACTIONS = ["👍", "🔥", "✅"] as const;

export type MessageReplyTarget = {
    messageId: string;
    authorName: string;
    excerpt: string;
};

type ParsedOffer = {
    title: string;
    role?: string;
    applicant?: string;
    budget?: string;
    deadline?: string;
    policy?: string;
};

function parseStructuredOffer(text: string): ParsedOffer | null {
    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (lines.length < 3) return null;
    const isOfferLike =
        lines.some((l) => /^Linked from listing:/i.test(l)) ||
        (lines.some((l) => /^Offer:/i.test(l)) &&
            lines.some((l) => /^(?:Budget|Details|Applicant):/i.test(l)));
    if (!isOfferLike) return null;

    let title = "";
    let role: string | undefined;
    let applicant: string | undefined;
    let budget: string | undefined;
    let deadline: string | undefined;
    let policy: string | undefined;

    for (const line of lines) {
        if (/^Linked from listing:/i.test(line)) {
            const raw = line.replace(/^Linked from listing:\s*/i, "");
            title = raw.replace(/\s*\(\d{6,}\)\s*$/, "").trim();
        } else if (/^Offer:/i.test(line)) {
            title = line.replace(/^Offer:\s*/i, "").trim() || title;
        } else if (/^Details:/i.test(line)) {
            const detail = line.replace(/^Details:\s*/i, "").trim();
            role = detail.replace(/^Requested role:\s*/i, "").trim();
        } else if (/^Requested role:/i.test(line)) {
            role = line.replace(/^Requested role:\s*/i, "").trim();
        } else if (/^Applicant:/i.test(line)) {
            applicant = line.replace(/^Applicant:\s*/i, "").trim();
        } else if (/^Budget:/i.test(line)) {
            budget = line.replace(/^Budget:\s*/i, "").trim();
        } else if (/^Preferred deadline:/i.test(line)) {
            deadline = line.replace(/^Preferred deadline:\s*/i, "").trim();
        } else if (/^Policy:/i.test(line)) {
            policy = line.replace(/^Policy:\s*/i, "").trim();
        }
    }

    if (!title) return null;
    return { title, role, applicant, budget, deadline, policy };
}

function getFileExtension(name: string, url: string): string {
    const cleanUrl = url.split(/[?#]/, 1)[0] ?? "";
    const match = (name || cleanUrl).match(/\.([a-zA-Z0-9]{1,8})$/);
    return match ? match[1]!.toUpperCase() : "FILE";
}

function classifyAttachment(name: string, url: string) {
    const target = `${name} ${url}`.split(/[?#]/, 1)[0]?.toLowerCase() ?? "";
    if (/\.(png|jpe?g|webp|gif|avif)$/i.test(target)) return "image";
    if (/\.(glb|gltf|obj|fbx|stl|ply)$/i.test(target)) return "model3d";
    if (/\.(mp4|webm|mov|m4v)$/i.test(target)) return "video";
    if (/\.(mp3|ogg|wav|m4a|aac|flac)$/i.test(target)) return "audio";
    if (/\.pdf$/i.test(target)) return "pdf";
    return "file";
}

function extractYoutubeEmbed(text: string): {
    embedUrl: string;
    sourceUrl: string;
} | null {
    const urls = text.match(/https?:\/\/[^\s)]+/gi);
    if (!urls) return null;
    for (const raw of urls) {
        try {
            const url = new URL(raw);
            const host = url.hostname.toLowerCase();
            if (host === "youtu.be") {
                const id = url.pathname.replace(/^\/+/, "").split("/")[0];
                if (id) {
                    return {
                        embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
                        sourceUrl: raw,
                    };
                }
            }
            if (host === "www.youtube.com" || host === "youtube.com") {
                const id =
                    url.searchParams.get("v") ||
                    url.pathname.match(
                        /^\/(?:shorts|embed)\/([A-Za-z0-9_-]+)/,
                    )?.[1];
                if (id) {
                    return {
                        embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
                        sourceUrl: raw,
                    };
                }
            }
        } catch {
            continue;
        }
    }
    return null;
}

export function MessageHistory({
    thread,
    viewerId,
    fullChat,
    caseId,
    csrfToken,
    onReply,
    fillHeight = false,
}: {
    thread: NonNullable<WorkspaceMessages["thread"]>;
    viewerId: string;
    fullChat?: string;
    caseId?: string;
    csrfToken?: string;
    onReply?: (target: MessageReplyTarget) => void;
    fillHeight?: boolean;
}) {
    const authors = new Map(thread.authors);
    const feed = useRef<HTMLOListElement>(null);
    const latest = thread.messages.at(-1)?.id;
    const followLatest = useRef(true);
    const [selectedPerson, setSelectedPerson] =
        useState<ProfileOverlayPerson | null>(null);
    const [previewPdfIds, setPreviewPdfIds] = useState<Record<string, boolean>>(
        {},
    );
    const [playingVideos, setPlayingVideos] = useState<Record<string, boolean>>(
        {},
    );
    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [reactionMap, setReactionMap] = useState<
        Record<string, { emoji: string; count: number; mine?: boolean }[]>
    >(() =>
        Object.fromEntries(
            thread.messages.map((m) => [m.id, m.reactions ?? []]),
        ),
    );

    useEffect(() => {
        setReactionMap(
            Object.fromEntries(
                thread.messages.map((m) => [m.id, m.reactions ?? []]),
            ),
        );
    }, [thread.messages]);

    useLayoutEffect(() => {
        if (feed.current && followLatest.current)
            feed.current.scrollTop = feed.current.scrollHeight;
    }, [latest]);

    async function handleToggleReaction(messageId: string, emoji: string) {
        if (!caseId || !csrfToken) return;
        try {
            const response = await fetch(
                `/api/middleman/case/${encodeURIComponent(caseId)}/reaction`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "x-csrf-token": csrfToken,
                    },
                    body: JSON.stringify({ messageId, emoji }),
                },
            );
            const result: {
                success?: boolean;
                reactions?: { emoji: string; count: number; mine?: boolean }[];
            } = await response.json();
            if (
                response.ok &&
                result.success &&
                Array.isArray(result.reactions)
            ) {
                setReactionMap((prev) => ({
                    ...prev,
                    [messageId]: result.reactions!,
                }));
            }
        } catch {
            // ignore transient reaction failure
        }
    }

    function openAuthorOverlay(authorId: string, displayName: string) {
        const entry = authors.get(authorId);
        setSelectedPerson({
            name: displayName,
            avatarUrl: entry?.avatarUrl ?? "",
            headline: authorId === viewerId ? "You" : "Project collaborator",
            isViewer: authorId === viewerId,
        });
    }

    return (
        <>
            {thread.messages.length ? (
                <ol
                    ref={feed}
                    onScroll={(event) => {
                        const el = event.currentTarget;
                        followLatest.current =
                            el.scrollHeight - el.clientHeight - el.scrollTop <
                            80;
                    }}
                    tabIndex={0}
                    aria-label="Message history"
                    className={
                        fillHeight
                            ? "min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-4 sm:px-4"
                            : "max-h-[58dvh] overflow-y-auto overscroll-contain rounded-2xl border border-line-subtle bg-surface px-2 py-3"
                    }
                >
                    {thread.messages.map(
                        ({ id, authorId, createdAt, payload }, index) => {
                            const prev =
                                index > 0 ? thread.messages[index - 1] : null;
                            const entry = authors.get(authorId);
                            const authorName =
                                authorId === viewerId
                                    ? entry?.username || "You"
                                    : (entry?.username ?? "Project member");
                            const parsedOffer = payload.text
                                ? parseStructuredOffer(payload.text)
                                : null;
                            const prevOffer = prev?.payload.text
                                ? parseStructuredOffer(prev.payload.text)
                                : null;
                            const gapMs = prev
                                ? Date.parse(createdAt) -
                                  Date.parse(prev.createdAt)
                                : Infinity;
                            const isGrouped = Boolean(
                                prev &&
                                prev.authorId === authorId &&
                                Number.isFinite(gapMs) &&
                                gapMs >= 0 &&
                                gapMs <= GROUP_WINDOW_MS &&
                                !parsedOffer &&
                                !prevOffer &&
                                !payload.replyTo?.excerpt,
                            );
                            const videoEmbed =
                                !parsedOffer && payload.text
                                    ? extractYoutubeEmbed(payload.text)
                                    : null;
                            const reactions = reactionMap[id] ?? [];

                            const related = [
                                payload.paymentCard && {
                                    label:
                                        payload.paymentCard.title ||
                                        "Payment details",
                                    href: fullChat,
                                },
                                payload.docEmbed && {
                                    label:
                                        payload.docEmbed.title ||
                                        "Shared document",
                                    href:
                                        mediaUrl(payload.docEmbed.sourceHref) ||
                                        fullChat,
                                },
                                payload.modelReview && {
                                    label:
                                        payload.modelReview.fileName ||
                                        "Model review",
                                    href: fullChat,
                                },
                            ];
                            const sketch = payload.concept;
                            const sketchUrl = mediaUrl(
                                sketch?.imageUrl ?? null,
                            );

                            return (
                                <li
                                    key={id}
                                    className={
                                        isGrouped
                                            ? "vd-msg-enter group relative grid grid-cols-[36px_minmax(0,1fr)] items-baseline gap-3 rounded-xl px-3 py-0.5 transition-colors duration-150 hover:bg-canvas-subtle/50"
                                            : "vd-msg-enter group relative mt-3.5 grid grid-cols-[36px_minmax(0,1fr)] items-start gap-3 rounded-xl px-3 pb-0.5 pt-1.5 transition-colors duration-150 first:mt-0 hover:bg-canvas-subtle/50"
                                    }
                                >
                                    {isGrouped ? (
                                        <time
                                            dateTime={createdAt}
                                            className="select-none text-right text-[10px] font-medium text-ink-muted opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                                        >
                                            {shortTime.format(
                                                new Date(createdAt),
                                            )}
                                        </time>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() =>
                                                openAuthorOverlay(
                                                    authorId,
                                                    authorName,
                                                )
                                            }
                                            aria-label={`View ${authorName} profile`}
                                            className="rounded-full transition hover:opacity-85"
                                        >
                                            <FeedAvatar
                                                name={authorName}
                                                src={entry?.avatarUrl}
                                                size={36}
                                            />
                                        </button>
                                    )}

                                    <div className="grid min-w-0 gap-1.5">
                                        {!isGrouped && (
                                            <div className="flex flex-wrap items-baseline gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        openAuthorOverlay(
                                                            authorId,
                                                            authorName,
                                                        )
                                                    }
                                                    className="break-anywhere text-sm font-semibold text-ink hover:underline"
                                                >
                                                    {authorName}
                                                    {authorId === viewerId && (
                                                        <span className="ml-1.5 text-xs font-normal text-ink-muted">
                                                            You
                                                        </span>
                                                    )}
                                                </button>
                                                <time
                                                    dateTime={createdAt}
                                                    className="text-xs text-ink-muted"
                                                >
                                                    {dateTime.format(
                                                        new Date(createdAt),
                                                    )}{" "}
                                                    UTC
                                                </time>
                                            </div>
                                        )}

                                        {/* Floating Hover Quick Actions Bar */}
                                        <div className="pointer-events-none absolute -top-3.5 right-3 z-10 flex translate-y-1 items-center gap-1 rounded-full border border-line-subtle bg-surface px-1.5 py-0.5 opacity-0 shadow-lg transition-all duration-150 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 focus-within:pointer-events-auto focus-within:translate-y-0 focus-within:opacity-100">
                                            {caseId &&
                                                csrfToken &&
                                                QUICK_REACTIONS.map((emoji) => (
                                                    <button
                                                        key={emoji}
                                                        type="button"
                                                        aria-label={`React ${emoji}`}
                                                        onClick={() =>
                                                            void handleToggleReaction(
                                                                id,
                                                                emoji,
                                                            )
                                                        }
                                                        className="inline-flex size-7 items-center justify-center rounded-full text-xs hover:bg-surface-hover"
                                                    >
                                                        {emoji}
                                                    </button>
                                                ))}
                                            {onReply && (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        onReply({
                                                            messageId: id,
                                                            authorName,
                                                            excerpt: (
                                                                parsedOffer?.title ||
                                                                payload.text ||
                                                                "Attachment"
                                                            ).slice(0, 110),
                                                        })
                                                    }
                                                    className="inline-flex h-7 items-center rounded-full px-2 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-ink"
                                                >
                                                    Reply
                                                </button>
                                            )}
                                            {payload.text && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        void navigator.clipboard
                                                            ?.writeText(
                                                                payload.text,
                                                            )
                                                            .then(() => {
                                                                setCopiedId(id);
                                                                setTimeout(
                                                                    () =>
                                                                        setCopiedId(
                                                                            null,
                                                                        ),
                                                                    1500,
                                                                );
                                                            });
                                                    }}
                                                    className="inline-flex h-7 items-center rounded-full px-2 text-xs font-medium text-ink-muted hover:bg-surface-hover hover:text-ink"
                                                >
                                                    {copiedId === id
                                                        ? "Copied"
                                                        : "Copy"}
                                                </button>
                                            )}
                                        </div>

                                        {payload.replyTo?.excerpt && (
                                            <blockquote className="break-anywhere rounded-lg border-l-2 border-accent bg-canvas-subtle px-3 py-1.5 text-xs text-ink-muted">
                                                {payload.replyTo.authorName && (
                                                    <strong className="mr-1.5 text-ink">
                                                        {
                                                            payload.replyTo
                                                                .authorName
                                                        }
                                                    </strong>
                                                )}
                                                {payload.replyTo.excerpt}
                                            </blockquote>
                                        )}

                                        {parsedOffer ? (
                                            <div className="grid gap-2.5 rounded-xl border border-line bg-canvas-subtle p-3.5">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                                                        <VdIcon
                                                            name="budget"
                                                            size={16}
                                                        />
                                                        <span>
                                                            {parsedOffer.title}
                                                        </span>
                                                    </span>
                                                    {parsedOffer.role && (
                                                        <span className="rounded-full border border-accent-line bg-accent-surface px-2.5 py-0.5 text-xs font-medium text-accent-text">
                                                            {parsedOffer.role}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex flex-wrap gap-3 text-xs">
                                                    {parsedOffer.applicant && (
                                                        <span className="text-ink-muted">
                                                            Applicant:{" "}
                                                            <strong className="text-ink">
                                                                {
                                                                    parsedOffer.applicant
                                                                }
                                                            </strong>
                                                        </span>
                                                    )}
                                                    {parsedOffer.budget && (
                                                        <span className="text-ink-muted">
                                                            Budget:{" "}
                                                            <strong className="text-ink">
                                                                {
                                                                    parsedOffer.budget
                                                                }
                                                            </strong>
                                                        </span>
                                                    )}
                                                    {parsedOffer.deadline && (
                                                        <span className="text-ink-muted">
                                                            Deadline:{" "}
                                                            <strong className="text-ink">
                                                                {
                                                                    parsedOffer.deadline
                                                                }
                                                            </strong>
                                                        </span>
                                                    )}
                                                </div>
                                                {parsedOffer.policy && (
                                                    <p className="border-t border-line-subtle pt-2 text-xs text-ink-muted">
                                                        {parsedOffer.policy}
                                                    </p>
                                                )}
                                            </div>
                                        ) : payload.text ? (
                                            <p className="break-anywhere whitespace-pre-wrap text-sm leading-relaxed text-ink">
                                                {payload.text}
                                            </p>
                                        ) : null}

                                        {videoEmbed &&
                                            (playingVideos[id] ? (
                                                <div className="relative z-0 isolate aspect-video max-w-lg overflow-hidden rounded-lg border border-line-subtle bg-canvas">
                                                    <iframe
                                                        title="Embedded video"
                                                        src={
                                                            videoEmbed.embedUrl
                                                        }
                                                        className="h-full w-full"
                                                        allowFullScreen
                                                    />
                                                </div>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setPlayingVideos(
                                                            (prev) => ({
                                                                ...prev,
                                                                [id]: true,
                                                            }),
                                                        )
                                                    }
                                                    className="group/vid flex max-w-lg flex-col items-center justify-center gap-2 rounded-lg border border-line-subtle bg-canvas-subtle p-5 text-center transition hover:bg-surface-hover"
                                                >
                                                    <span className="grid size-12 place-items-center rounded-full bg-accent text-(--vd-accent-on-solid) shadow transition group-hover/vid:scale-105">
                                                        <svg
                                                            viewBox="0 0 24 24"
                                                            width={20}
                                                            height={20}
                                                            aria-hidden="true"
                                                            fill="currentColor"
                                                        >
                                                            <path d="M8.5 6v12l10.5-6-10.5-6z" />
                                                        </svg>
                                                    </span>
                                                    <span className="text-xs font-semibold text-ink">
                                                        Play YouTube video
                                                    </span>
                                                </button>
                                            ))}

                                        {sketch &&
                                            (sketchUrl ? (
                                                <figure className="vd-nest [--vd-inset:2px] grid min-w-0 max-w-md gap-1 border border-line-subtle bg-canvas-subtle">
                                                    <a
                                                        href={sketchUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="min-w-0"
                                                    >
                                                        <img
                                                            src={sketchUrl}
                                                            alt={
                                                                sketch.title ||
                                                                "Concept sketch"
                                                            }
                                                            width={
                                                                sketch.width ??
                                                                undefined
                                                            }
                                                            height={
                                                                sketch.height ??
                                                                undefined
                                                            }
                                                            loading="lazy"
                                                            className="vd-concentric h-auto max-h-80 w-full border border-line object-contain"
                                                        />
                                                    </a>
                                                    <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                                                        <span className="break-anywhere">
                                                            {sketch.title ||
                                                                "Concept sketch"}
                                                        </span>
                                                    </figcaption>
                                                </figure>
                                            ) : null)}

                                        {(payload.attachments.length > 0 ||
                                            related.some(Boolean)) && (
                                            <div className="grid gap-2">
                                                {payload.attachments.map(
                                                    (file, index) => {
                                                        const href = mediaUrl(
                                                            file.url,
                                                        );
                                                        if (!href) return null;
                                                        const fileName =
                                                            file.name ||
                                                            "Attachment";
                                                        const kind =
                                                            classifyAttachment(
                                                                fileName,
                                                                href,
                                                            );
                                                        const pdfKey = `${id}-${index}`;

                                                        if (kind === "image") {
                                                            return (
                                                                <a
                                                                    key={index}
                                                                    href={href}
                                                                    target="_blank"
                                                                    rel="noreferrer"
                                                                    className="block max-w-md overflow-hidden rounded-lg border border-line-subtle bg-canvas-subtle"
                                                                >
                                                                    <img
                                                                        src={
                                                                            href
                                                                        }
                                                                        alt={
                                                                            fileName
                                                                        }
                                                                        loading="lazy"
                                                                        className="max-h-72 w-full object-contain"
                                                                    />
                                                                </a>
                                                            );
                                                        }

                                                        if (
                                                            kind === "model3d"
                                                        ) {
                                                            return (
                                                                <div
                                                                    key={index}
                                                                    className="max-w-lg"
                                                                >
                                                                    <ModelCommenter
                                                                        modelUrl={
                                                                            href
                                                                        }
                                                                        pins={[]}
                                                                        canComment={
                                                                            false
                                                                        }
                                                                        onAddPinComment={async () => {}}
                                                                    />
                                                                </div>
                                                            );
                                                        }

                                                        if (kind === "video") {
                                                            return (
                                                                <video
                                                                    key={index}
                                                                    src={href}
                                                                    controls
                                                                    className="max-h-72 w-full max-w-lg rounded-lg border border-line-subtle bg-canvas"
                                                                />
                                                            );
                                                        }

                                                        if (kind === "audio") {
                                                            return (
                                                                <div
                                                                    key={index}
                                                                    className="grid max-w-md gap-1 rounded-lg border border-line-subtle bg-canvas-subtle p-3"
                                                                >
                                                                    <span className="truncate text-xs font-medium text-ink">
                                                                        {
                                                                            fileName
                                                                        }
                                                                    </span>
                                                                    <audio
                                                                        src={
                                                                            href
                                                                        }
                                                                        controls
                                                                        className="w-full"
                                                                    />
                                                                </div>
                                                            );
                                                        }

                                                        const ext =
                                                            getFileExtension(
                                                                fileName,
                                                                href,
                                                            );
                                                        const isPdf =
                                                            kind === "pdf";
                                                        const showingPdf =
                                                            Boolean(
                                                                previewPdfIds[
                                                                    pdfKey
                                                                ],
                                                            );

                                                        return (
                                                            <div
                                                                key={index}
                                                                className="grid max-w-xl gap-2 rounded-xl border border-line bg-canvas-subtle p-3"
                                                            >
                                                                <div className="flex flex-wrap items-center justify-between gap-3">
                                                                    <div className="flex min-w-0 items-center gap-2.5">
                                                                        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line-subtle bg-surface text-accent-text">
                                                                            <VdIcon
                                                                                name="clipboard"
                                                                                size={
                                                                                    16
                                                                                }
                                                                            />
                                                                        </span>
                                                                        <div className="grid min-w-0">
                                                                            <span className="truncate text-sm font-medium text-ink">
                                                                                {
                                                                                    fileName
                                                                                }
                                                                            </span>
                                                                            <span className="text-[11px] font-medium text-ink-muted">
                                                                                {
                                                                                    ext
                                                                                }{" "}
                                                                                Document
                                                                            </span>
                                                                        </div>
                                                                    </div>
                                                                    <div className="flex items-center gap-1.5">
                                                                        {isPdf && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() =>
                                                                                    setPreviewPdfIds(
                                                                                        (
                                                                                            prev,
                                                                                        ) => ({
                                                                                            ...prev,
                                                                                            [pdfKey]:
                                                                                                !prev[
                                                                                                    pdfKey
                                                                                                ],
                                                                                        }),
                                                                                    )
                                                                                }
                                                                                className="vd-quiet-button !min-h-8 !rounded-full !px-3 text-xs"
                                                                            >
                                                                                {showingPdf
                                                                                    ? "Hide preview"
                                                                                    : "Preview"}
                                                                            </button>
                                                                        )}
                                                                        <a
                                                                            href={
                                                                                href
                                                                            }
                                                                            target="_blank"
                                                                            rel="noreferrer"
                                                                            className="vd-quiet-button !min-h-8 !rounded-full !px-3 text-xs"
                                                                        >
                                                                            <VdIcon
                                                                                name="external"
                                                                                size={
                                                                                    13
                                                                                }
                                                                            />
                                                                            <span>
                                                                                Open
                                                                            </span>
                                                                        </a>
                                                                    </div>
                                                                </div>
                                                                {isPdf &&
                                                                    showingPdf && (
                                                                        <iframe
                                                                            title={
                                                                                fileName
                                                                            }
                                                                            src={
                                                                                href
                                                                            }
                                                                            className="h-96 w-full rounded-lg border border-line-subtle bg-white"
                                                                        />
                                                                    )}
                                                            </div>
                                                        );
                                                    },
                                                )}

                                                {related.some(Boolean) && (
                                                    <div className="flex flex-wrap gap-2">
                                                        {related.map(
                                                            (item, index) =>
                                                                item?.href ? (
                                                                    <a
                                                                        key={
                                                                            index
                                                                        }
                                                                        href={
                                                                            item.href
                                                                        }
                                                                        className="vd-quiet-button !min-h-8 !rounded-full !px-3 text-xs"
                                                                    >
                                                                        <VdIcon
                                                                            name="link"
                                                                            size={
                                                                                13
                                                                            }
                                                                        />
                                                                        <span>
                                                                            {
                                                                                item.label
                                                                            }
                                                                        </span>
                                                                    </a>
                                                                ) : null,
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {reactions.length > 0 && (
                                            <div
                                                aria-label="Reactions"
                                                className="flex flex-wrap gap-1.5 pt-0.5"
                                            >
                                                {reactions.map(
                                                    ({
                                                        emoji,
                                                        count,
                                                        mine,
                                                    }) => (
                                                        <button
                                                            key={emoji}
                                                            type="button"
                                                            disabled={
                                                                !caseId ||
                                                                !csrfToken
                                                            }
                                                            onClick={() =>
                                                                void handleToggleReaction(
                                                                    id,
                                                                    emoji,
                                                                )
                                                            }
                                                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                                                                mine
                                                                    ? "border-accent-line bg-accent-surface text-accent-text"
                                                                    : "border-line-subtle bg-canvas-subtle text-ink-muted hover:text-ink"
                                                            }`}
                                                        >
                                                            <span>{emoji}</span>
                                                            <span className="tabular-nums">
                                                                {count}
                                                            </span>
                                                        </button>
                                                    ),
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </li>
                            );
                        },
                    )}
                </ol>
            ) : (
                <div
                    className={
                        fillHeight
                            ? "grid min-h-0 flex-1 place-items-center p-6 text-center text-sm text-ink-muted"
                            : "rounded-2xl border border-line-subtle bg-surface p-6 text-center text-sm text-ink-muted"
                    }
                >
                    No messages yet. Say hello or share files below.
                </div>
            )}

            <ProfileOverlay
                person={selectedPerson}
                open={Boolean(selectedPerson)}
                onClose={() => setSelectedPerson(null)}
            />
        </>
    );
}
