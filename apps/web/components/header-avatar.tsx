"use client";

import { useEffect, useState } from "react";
import { FeedAvatar } from "./feed-avatar";
import { ProfileOverlay, type ProfileOverlayPerson } from "./profile-overlay";

type CachedProfileSummary = {
    name: string;
    avatarUrl: string | null;
    headline?: string | null;
    bio?: string | null;
    bannerUrl?: string | null;
    skills?: string[];
};

let cachedIdentity: CachedProfileSummary | null = null;

export function HeaderAvatar({
    userName,
    avatarUrl,
}: {
    userName?: string | null;
    avatarUrl?: string | null;
}) {
    const [open, setOpen] = useState(false);
    const [resolved, setResolved] = useState<CachedProfileSummary | null>(() => {
        if (cachedIdentity) return cachedIdentity;
        if (avatarUrl !== undefined || userName) {
            return {
                name: userName || "Account",
                avatarUrl: avatarUrl ?? null,
            };
        }
        return null;
    });

    useEffect(() => {
        const needsDetails =
            !cachedIdentity ||
            (!open && cachedIdentity.headline === undefined && !userName && avatarUrl === undefined);
        if (!needsDetails && (!open || resolved?.headline !== undefined)) {
            return;
        }
        let cancelled = false;
        void fetch("/api/view/profile", { cache: "no-store" })
            .then((res) => (res.ok ? res.json() : null))
            .then((payload) => {
                if (cancelled || payload?.kind !== "view") return;
                const summary: CachedProfileSummary = {
                    name:
                        payload.data?.identity?.displayName ||
                        payload.shell?.sessionUser?.username ||
                        userName ||
                        "Account",
                    avatarUrl:
                        payload.data?.identity?.avatarUrl ??
                        payload.shell?.sessionUser?.avatarUrl ??
                        avatarUrl ??
                        null,
                    headline: payload.data?.identity?.headline ?? null,
                    bio: payload.data?.identity?.aboutText || payload.data?.identity?.description || null,
                    bannerUrl: payload.data?.identity?.bannerUrl ?? null,
                    skills: Array.isArray(payload.data?.identity?.tags)
                        ? payload.data.identity.tags
                        : [],
                };
                cachedIdentity = summary;
                setResolved(summary);
            })
            .catch(() => null);
        return () => {
            cancelled = true;
        };
    }, [open, avatarUrl, userName, resolved?.headline]);

    const displayName = resolved?.name || userName || "Account";
    const displayAvatar =
        avatarUrl !== undefined ? avatarUrl : resolved?.avatarUrl;

    const person: ProfileOverlayPerson = {
        name: displayName,
        avatarUrl: displayAvatar || "",
        profileHref: "/profile",
        headline: resolved?.headline ?? null,
        bio: resolved?.bio ?? null,
        bannerUrl: resolved?.bannerUrl ?? null,
        skills: resolved?.skills ?? [],
        isViewer: true,
    };

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                aria-label="Open quick profile"
                aria-expanded={open}
                className="vd-avatar-link"
            >
                <FeedAvatar name={displayName} src={displayAvatar} size={34} />
            </button>
            <ProfileOverlay
                person={person}
                open={open}
                onClose={() => setOpen(false)}
            />
        </>
    );
}
