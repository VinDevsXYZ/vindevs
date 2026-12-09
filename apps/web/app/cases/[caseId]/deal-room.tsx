"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { DealCaseViewData } from "@contracts/workspaces";
import { AppLink } from "../../../components/app-link";
import { FeedAvatar } from "../../../components/feed-avatar";
import { VdIcon } from "../../../components/icons";
import { Composer } from "../../workspaces/messages/composer";
import {
    MessageHistory,
    type MessageReplyTarget,
} from "../../workspaces/messages/history";

const DEAL_STAGES = [
    { key: "offer", label: "Offer" },
    { key: "agreement", label: "Agreement" },
    { key: "working", label: "Working" },
    { key: "delivery", label: "Delivery" },
    { key: "release", label: "Release" },
    { key: "completed", label: "Completed" },
] as const;

function resolveStageIndex(caseStatus: string): number {
    const s = caseStatus.toLowerCase();
    if (s.includes("completed") || s.includes("closed")) return 5;
    if (s.includes("release") || s.includes("payout")) return 4;
    if (s.includes("delivery") || s.includes("review")) return 3;
    if (
        s.includes("working") ||
        s.includes("progress") ||
        s.includes("securing")
    )
        return 2;
    if (s.includes("agreement") || s.includes("accepted")) return 1;
    return 0;
}

export function DealRoom({ data }: { data: DealCaseViewData }) {
    const router = useRouter();
    const [participantsOpen, setParticipantsOpen] = useState(false);
    const [replyTo, setReplyTo] = useState<MessageReplyTarget | null>(null);
    const activeStage = resolveStageIndex(data.caseStatus);

    return (
        <div className="vd-deal-room">
            {/* Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <AppLink
                        href={`/workspaces/messages?w=${encodeURIComponent(data.id)}`}
                        className="vd-quiet-button !min-h-9 !rounded-full !px-3.5 text-xs"
                    >
                        <span>← Messages</span>
                    </AppLink>
                    <AppLink
                        href="/workspaces/projects"
                        className="vd-quiet-button !min-h-9 !rounded-full !px-3.5 text-xs"
                    >
                        <span>All deals</span>
                    </AppLink>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-full border border-line-subtle bg-canvas-subtle px-3 py-1 text-xs font-medium text-ink">
                        {data.dealValue}
                    </span>
                    <span className="inline-flex items-center rounded-full border border-accent-line bg-accent-surface px-3 py-1 text-xs font-semibold text-accent-text">
                        {data.caseStatus}
                    </span>
                </div>
            </div>

            <button
                type="button"
                className="vd-quiet-button vd-mobile-members"
                aria-expanded={participantsOpen}
                aria-controls="deal-participants"
                onClick={() => setParticipantsOpen(!participantsOpen)}
            >
                Participants & files
            </button>
            {/* Header & Progress Stepper */}
            <section className="vd-deal-header grid gap-3 border-b border-line-subtle pb-4">
                <div className="grid gap-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                        Protected Deal Room
                    </span>
                    <h1 className="break-anywhere !text-2xl font-bold text-ink">
                        {data.title}
                    </h1>
                </div>

                <ol
                    aria-label="Deal progress"
                    className="grid grid-cols-6 gap-1"
                >
                    {DEAL_STAGES.map((stage, index) => {
                        const complete = index < activeStage;
                        const current = index === activeStage;
                        return (
                            <li
                                key={stage.key}
                                className={`flex flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 text-center text-xs font-medium ${
                                    current
                                        ? "border-accent-line bg-accent-surface text-accent-text"
                                        : complete
                                          ? "border-(--vd-success-border) bg-(--vd-success-surface) text-(--vd-success-text)"
                                          : "border-line-subtle bg-canvas-subtle text-ink-muted"
                                }`}
                            >
                                <span className="grid size-6 place-items-center rounded-full border border-current/30 text-[11px] font-bold">
                                    {complete ? "✓" : index + 1}
                                </span>
                                <span className="truncate max-w-full">
                                    {stage.label}
                                </span>
                            </li>
                        );
                    })}
                </ol>
            </section>

            {/* Main Grid: Messages + Overview Sidebar */}
            <div className="vd-deal-body">
                <section
                    aria-label="Deal messages"
                    className="vd-conversation-thread"
                >
                    <MessageHistory
                        fillHeight
                        thread={data.thread}
                        viewerId={data.viewerId}
                        caseId={data.id}
                        csrfToken={data.csrfToken}
                        onReply={setReplyTo}
                    />
                    {data.posting.canPost ? (
                        <Composer
                            caseId={data.id}
                            csrfToken={data.csrfToken}
                            placeholder={`Message ${data.title}…`}
                            replyTo={replyTo}
                            onClearReply={() => setReplyTo(null)}
                            onSent={() => router.refresh()}
                        />
                    ) : (
                        <p className="rounded-xl border border-line bg-surface p-4 text-sm text-ink-muted">
                            {data.posting.blockReason ||
                                "This deal thread is read-only."}
                        </p>
                    )}
                </section>

                <aside
                    id="deal-participants"
                    className={`vd-deal-sidebar ${participantsOpen ? "is-open" : ""}`}
                >
                    <button
                        type="button"
                        className="vd-quiet-button vd-mobile-members"
                        onClick={() => setParticipantsOpen(false)}
                    >
                        Close participants
                    </button>
                    <div className="vd-card grid gap-4 p-4">
                        <h2 className="!text-base font-semibold text-ink">
                            Participants
                        </h2>
                        <ul className="grid gap-3">
                            <li className="flex items-center gap-3">
                                <FeedAvatar
                                    name={data.client.username}
                                    src={data.client.avatarUrl}
                                    size={36}
                                />
                                <div className="grid min-w-0">
                                    <strong className="truncate text-sm text-ink">
                                        {data.client.username}
                                    </strong>
                                    <span className="text-xs text-ink-muted">
                                        Client
                                    </span>
                                </div>
                            </li>
                            <li className="flex items-center gap-3">
                                <FeedAvatar
                                    name={data.developer.username}
                                    src={data.developer.avatarUrl}
                                    size={36}
                                />
                                <div className="grid min-w-0">
                                    <strong className="truncate text-sm text-ink">
                                        {data.developer.username}
                                    </strong>
                                    <span className="text-xs text-ink-muted">
                                        Developer
                                    </span>
                                </div>
                            </li>
                        </ul>

                        <dl className="grid gap-2 border-t border-line-subtle pt-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                                <dt className="text-ink-muted">Next step</dt>
                                <dd className="font-medium text-ink">
                                    {data.nextAction}
                                </dd>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                                <dt className="text-ink-muted">Budget</dt>
                                <dd className="font-medium text-ink">
                                    {data.dealValue}
                                </dd>
                            </div>
                        </dl>

                        <div className="grid gap-2 border-t border-line-subtle pt-3">
                            <AppLink
                                href={`/workspaces/tasks?w=${encodeURIComponent(data.id)}`}
                                className="vd-quiet-button !min-h-9 w-full justify-center text-xs"
                            >
                                <VdIcon name="check" size={14} />
                                <span>Open tasks</span>
                            </AppLink>
                            <AppLink
                                href={`/workspaces/documents?w=${encodeURIComponent(data.id)}`}
                                className="vd-quiet-button !min-h-9 w-full justify-center text-xs"
                            >
                                <VdIcon name="clipboard" size={14} />
                                <span>Open documents</span>
                            </AppLink>
                        </div>
                    </div>

                    {data.files.length > 0 && (
                        <div className="vd-card grid gap-2.5 p-4">
                            <h2 className="!text-base font-semibold text-ink">
                                Shared files ({data.files.length})
                            </h2>
                            <ul className="grid gap-1.5">
                                {data.files.slice(0, 8).map((file) => (
                                    <li key={file.id} className="min-w-0">
                                        <a
                                            href={file.url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="flex items-center justify-between gap-2 rounded-lg border border-line-subtle bg-canvas-subtle px-3 py-2 text-xs text-ink hover:bg-surface-hover"
                                        >
                                            <span className="truncate">
                                                {file.fileName}
                                            </span>
                                            <VdIcon name="external" size={13} />
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </aside>
            </div>
        </div>
    );
}
