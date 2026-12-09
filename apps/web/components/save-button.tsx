"use client";

import { useRef, useState } from "react";

export function SaveButton({
    id,
    initial,
    csrfToken,
    likes,
}: {
    id: string;
    initial: boolean;
    csrfToken?: string;
    likes?: number;
}) {
    const [saved, setSaved] = useState(initial);
    const [count, setCount] = useState(likes);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");
    const running = useRef(false);
    const isLike = likes !== undefined;

    async function toggle() {
        if (running.current) return;
        running.current = true;
        setBusy(true);
        setNotice("");
        try {
            const response = await fetch(
                isLike
                    ? `/api/portfolios/${encodeURIComponent(id)}/like`
                    : "/api/marketplace/bookmarks",
                {
                    method: !isLike && saved ? "DELETE" : "POST",
                    headers: {
                        "Content-Type": "application/json",
                        ...(csrfToken ? { "x-csrf-token": csrfToken } : {}),
                    },
                    body: JSON.stringify(isLike ? {} : { postId: id }),
                },
            );
            const result: {
                success?: boolean;
                bookmarked?: boolean;
                liked?: boolean;
                likes?: number;
                error?: string;
            } = await response.json();
            if (!response.ok || !result.success) {
                setNotice(
                    response.status === 401
                        ? "Sign in again to save your changes."
                        : (result.error ??
                              "Couldn’t save your change. Try again."),
                );
                return;
            }
            setSaved(Boolean(isLike ? result.liked : result.bookmarked));
            if (typeof result.likes === "number") setCount(result.likes);
        } catch {
            setNotice("Couldn’t save your change. Try again.");
        } finally {
            setBusy(false);
            running.current = false;
        }
    }

    const pillClass = saved
        ? isLike
            ? "border-rose-500/35 bg-rose-500/12 text-rose-400 hover:bg-rose-500/18"
            : "border-accent/40 bg-accent/12 text-accent-text hover:bg-accent/18"
        : "border-line-subtle bg-canvas-subtle text-ink hover:bg-surface-hover";

    return (
        <div className="grid justify-items-start gap-1">
            <button
                type="button"
                onClick={toggle}
                aria-pressed={saved}
                disabled={busy}
                className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-all active:scale-[0.98] disabled:opacity-75 ${pillClass}`}
            >
                {isLike ? (
                    <svg
                        viewBox="0 0 24 24"
                        width={16}
                        height={16}
                        aria-hidden="true"
                        fill={saved ? "currentColor" : "none"}
                        stroke="currentColor"
                        strokeWidth={1.75}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="shrink-0"
                    >
                        <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
                    </svg>
                ) : (
                    <svg
                        viewBox="0 0 24 24"
                        width={16}
                        height={16}
                        aria-hidden="true"
                        fill={saved ? "currentColor" : "none"}
                        stroke="currentColor"
                        strokeWidth={1.75}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="shrink-0"
                    >
                        <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                    </svg>
                )}
                <span>
                    {busy
                        ? "Saving…"
                        : isLike
                          ? saved
                              ? "Liked"
                              : "Like"
                          : saved
                            ? "Saved"
                            : "Save listing"}
                </span>
                {isLike && typeof count === "number" && (
                    <span className="rounded-full bg-white/8 px-2 py-0.5 text-xs tabular-nums">
                        {count}
                    </span>
                )}
            </button>
            {notice && (
                <p role="alert" className="text-sm text-(--vd-danger-text)">
                    {notice}
                </p>
            )}
        </div>
    );
}
