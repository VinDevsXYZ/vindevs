"use client";

import { useEffect, useRef, useState } from "react";

type Notification = {
    id: string;
    title: string;
    body: string;
    targetHref?: string | null;
    createdAt: string;
    readAt?: string | null;
};

const relative = (iso: string) => {
    const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
    if (!Number.isFinite(minutes)) return "";
    if (minutes < 1) return "now";
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h`;
    return `${Math.floor(hours / 24)}d`;
};

/**
 * The count is server-rendered so the badge is correct on first paint; the list
 * itself is only fetched when the panel opens, because most visits never open
 * it and the list is the expensive half.
 */
export function NotificationBell({ unread }: { unread: number }) {
    const [open, setOpen] = useState(false);
    const [count, setCount] = useState(unread);
    const [items, setItems] = useState<Notification[] | null>(null);
    const [error, setError] = useState("");
    const panel = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") setOpen(false);
        };
        const onClick = (event: MouseEvent) => {
            if (!panel.current?.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener("keydown", onKey);
        document.addEventListener("mousedown", onClick);
        return () => {
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("mousedown", onClick);
        };
    }, [open]);

    useEffect(() => {
        if (!open || items) return;
        let cancelled = false;
        void fetch("/api/notifications?limit=12")
            .then((response) => response.json())
            .then((payload) => {
                if (cancelled) return;
                if (!payload?.success)
                    throw new Error(payload?.error ?? "Could not load these.");
                setItems(payload.items ?? []);
                // Opening the panel is the act of reading them.
                if (payload.unread > 0) {
                    setCount(0);
                    void fetch("/api/notifications", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({}),
                    }).catch(() => null);
                }
            })
            .catch((cause: Error) => !cancelled && setError(cause.message));
        return () => {
            cancelled = true;
        };
    }, [open, items]);

    return (
        <div ref={panel} className="relative">
            <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                aria-expanded={open}
                aria-label={
                    count > 0
                        ? `Notifications, ${count} unread`
                        : "Notifications"
                }
                className="legal-link relative grid size-(--vd-target) place-items-center rounded-sm"
            >
                <svg
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    className="size-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                >
                    <path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6M13.7 20a2 2 0 0 1-3.4 0" />
                </svg>
                {count > 0 && (
                    <span className="absolute right-1 top-1 min-w-4 rounded-full bg-(--vd-danger-solid) px-1 text-[10px] font-bold leading-4 text-(--vd-danger-on-solid)">
                        {count > 99 ? "99+" : count}
                    </span>
                )}
            </button>

            {open && (
                <div
                    role="dialog"
                    aria-label="Notifications"
                    className="absolute right-0 z-50 mt-1 grid max-h-[70dvh] w-[min(22rem,calc(100vw-2rem))] gap-1 overflow-y-auto rounded-lg border border-line bg-surface p-2 shadow-(--vd-shadow-overlay)"
                >
                    <p className="px-2 py-1 text-sm font-semibold">
                        Notifications
                    </p>
                    {error && (
                        <p role="alert" className="px-2 py-2 text-sm text-(--vd-danger-text)">
                            {error}
                        </p>
                    )}
                    {!items && !error && (
                        <p className="px-2 py-2 text-sm text-ink-muted">
                            Loading…
                        </p>
                    )}
                    {items?.length === 0 && (
                        <p className="px-2 py-2 text-sm text-ink-muted">
                            Nothing yet.
                        </p>
                    )}
                    {items?.map((item) => {
                        const inner = (
                            <>
                                <span className="grid min-w-0 gap-0.5">
                                    <strong className="break-anywhere text-sm">
                                        {item.title}
                                    </strong>
                                    <span className="break-anywhere text-xs text-ink-muted">
                                        {item.body}
                                    </span>
                                </span>
                                <time
                                    dateTime={item.createdAt}
                                    className="shrink-0 text-xs text-ink-muted"
                                >
                                    {relative(item.createdAt)}
                                </time>
                            </>
                        );
                        const shared = `legal-link grid min-h-(--vd-target) grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-sm px-2 py-2 ${item.readAt ? "" : "bg-canvas-subtle"}`;
                        return item.targetHref ? (
                            <a key={item.id} href={item.targetHref} className={shared}>
                                {inner}
                            </a>
                        ) : (
                            <div key={item.id} className={shared}>
                                {inner}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
