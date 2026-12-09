"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import type { HomeFeedPost } from "@contracts/home";
import { ActionButton } from "./action-button";
import { AppLink } from "./app-link";
import { FeedAvatar } from "./feed-avatar";
import { VdIcon } from "./icons";

export type ProfileOverlayPerson = HomeFeedPost["author"];

export function ProfileOverlay({
    person,
    open,
    onClose,
    followed,
    followBusy,
    onToggleFollow,
}: {
    person: ProfileOverlayPerson | null;
    open: boolean;
    onClose: () => void;
    followed?: boolean;
    followBusy?: boolean;
    onToggleFollow?: () => void;
}) {
    useEffect(() => {
        if (!open) return;
        function handleKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") onClose();
        }
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [open, onClose]);

    if (!open || !person || typeof document === "undefined") return null;

    const fullHref = person.isViewer
        ? "/profile"
        : person.portfolioSlug
          ? `/portfolios/${encodeURIComponent(person.portfolioSlug)}`
          : person.profileHref || "/portfolios";

    const primaryLabel = person.isViewer
        ? "Open full profile"
        : person.portfolioSlug
          ? "Open portfolio"
          : "Find in portfolios";

    const skills = person.skills?.filter(Boolean).slice(0, 4) ?? [];
    const followers = person.followerCount;

    return createPortal(
        <div
            className="fixed inset-0 z-[100] grid place-items-center bg-black/60 p-4 backdrop-blur-xs"
            onClick={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={`${person.name} quick profile`}
                className="vd-card relative w-full max-w-md overflow-hidden rounded-xl border border-line bg-surface shadow-2xl"
            >
                <div
                    className="relative z-0 h-20 w-full bg-gradient-to-r from-[#141d2e] via-[#172540] to-[#0e2a47]"
                    style={
                        person.bannerUrl
                            ? {
                                  backgroundImage: `url(${person.bannerUrl})`,
                                  backgroundSize: "cover",
                                  backgroundPosition: "center",
                              }
                            : undefined
                    }
                >
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close profile card"
                        className="absolute right-3 top-3 z-20 grid size-8 place-items-center rounded-full bg-black/55 text-ink transition hover:bg-black/75"
                    >
                        <svg
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                            className="size-4"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                        >
                            <path d="M6 6l12 12M18 6 6 18" />
                        </svg>
                    </button>
                </div>

                <div className="relative z-10 grid gap-3 px-5 pb-5">
                    <div className="-mt-8 flex items-end justify-between gap-3">
                        <div className="w-fit rounded-full bg-surface p-0.5 ring-4 ring-surface">
                            <FeedAvatar
                                name={person.name}
                                src={person.avatarUrl}
                                size={64}
                            />
                        </div>
                        {person.availability && (
                            <span className="rounded-full border border-line-subtle bg-canvas-subtle px-2.5 py-1 text-xs font-medium text-ink-muted">
                                {person.availability}
                            </span>
                        )}
                    </div>

                    <div className="grid gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="break-anywhere text-lg font-semibold leading-tight text-ink">
                                {person.name}
                            </h3>
                            {person.isViewer && (
                                <span className="rounded-full border border-line-subtle bg-canvas-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                                    You
                                </span>
                            )}
                        </div>
                        <p className="break-anywhere text-sm text-ink-muted">
                            {person.headline || "VinDevs builder"}
                        </p>
                    </div>

                    {(typeof followers === "number" || person.portfolioSlug) && (
                        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                            {typeof followers === "number" && (
                                <span className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-canvas-subtle px-2.5 py-1">
                                    <VdIcon name="users" size={13} />
                                    <strong className="font-semibold text-ink tabular-nums">
                                        {followers.toLocaleString("en-US")}
                                    </strong>
                                    <span>
                                        {followers === 1 ? "follower" : "followers"}
                                    </span>
                                </span>
                            )}
                            {person.portfolioSlug && (
                                <span className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle bg-canvas-subtle px-2.5 py-1">
                                    <VdIcon name="portfolios" size={13} />
                                    <span className="truncate max-w-[14rem]">
                                        {person.portfolioTitle || "Public portfolio"}
                                    </span>
                                </span>
                            )}
                        </div>
                    )}

                    {person.bio && (
                        <p className="line-clamp-3 break-anywhere text-sm leading-relaxed text-ink">
                            {person.bio}
                        </p>
                    )}

                    {skills.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                            {skills.map((skill) => (
                                <span
                                    key={skill}
                                    className="rounded-md border border-line-subtle bg-canvas-subtle px-2 py-0.5 text-xs text-ink-muted"
                                >
                                    {skill}
                                </span>
                            ))}
                        </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 border-t border-line-subtle pt-3">
                        <AppLink
                            href={fullHref}
                            onClick={onClose}
                            className="vd-primary inline-flex min-h-(--vd-target) flex-1 items-center justify-center gap-2 px-4 text-sm font-semibold"
                        >
                            <span>{primaryLabel}</span>
                            <VdIcon name="external" size={14} />
                        </AppLink>
                        {!person.isViewer && onToggleFollow && (
                            <ActionButton
                                type="button"
                                busy={Boolean(followBusy)}
                                pendingLabel="Saving…"
                                onClick={onToggleFollow}
                                className="vd-quiet-button"
                            >
                                {followed ? "Following" : "Follow"}
                            </ActionButton>
                        )}
                        {person.isViewer && (
                            <AppLink
                                href="/profile/settings"
                                onClick={onClose}
                                className="vd-quiet-button"
                            >
                                <VdIcon name="cpu" size={15} />
                                <span>Settings</span>
                            </AppLink>
                        )}
                    </div>
                </div>
            </div>
        </div>,
        document.body,
    );
}
