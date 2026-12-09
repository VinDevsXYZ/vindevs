"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppLink } from "./app-link";
import { AppBadgeIcon, VdIcon } from "./icons";
import {
    APPS_EVENT,
    APPS_STORAGE_KEY,
    DEFAULT_INSTALLED_APPS,
    MODULAR_APPS,
    ROLE_PRESETS,
    type ModularAppId,
} from "../lib/apps-catalog";

function readInstalled(): ModularAppId[] {
    if (typeof window === "undefined") return DEFAULT_INSTALLED_APPS;
    try {
        const raw = window.localStorage.getItem(APPS_STORAGE_KEY);
        if (!raw) return DEFAULT_INSTALLED_APPS;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return DEFAULT_INSTALLED_APPS;
        const valid = new Set(MODULAR_APPS.map((a) => a.id));
        return parsed.filter((id): id is ModularAppId => valid.has(id));
    } catch {
        return DEFAULT_INSTALLED_APPS;
    }
}

function saveInstalled(ids: ModularAppId[]) {
    try {
        window.localStorage.setItem(APPS_STORAGE_KEY, JSON.stringify(ids));
        window.dispatchEvent(new Event(APPS_EVENT));
    } catch {
        // ignore storage errors
    }
}

export function AppLauncher({ pathname }: { pathname: string }) {
    const [installed, setInstalled] = useState<ModularAppId[]>(
        DEFAULT_INSTALLED_APPS,
    );
    const [open, setOpen] = useState(false);
    const panelRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        setInstalled(readInstalled());
        const sync = () => setInstalled(readInstalled());
        window.addEventListener(APPS_EVENT, sync);
        return () => window.removeEventListener(APPS_EVENT, sync);
    }, []);

    useEffect(() => {
        if (!open) return;
        const previousFocus = document.activeElement as HTMLElement | null;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        panelRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Tab") {
                const items = [
                    ...(panelRef.current?.querySelectorAll<HTMLElement>(
                        'button:not(:disabled), a[href], [tabindex="0"]',
                    ) ?? []),
                ];
                const first = items[0],
                    last = items.at(-1);
                if (e.shiftKey && document.activeElement === first) {
                    e.preventDefault();
                    last?.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first?.focus();
                }
            }
            if (e.key === "Escape") setOpen(false);
        };
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("keydown", onKey);
            document.body.style.overflow = previousOverflow;
            previousFocus?.focus({ preventScroll: true });
        };
    }, [open]);

    const visibleApps = MODULAR_APPS.filter((app) =>
        installed.includes(app.id),
    );

    function toggleApp(id: ModularAppId) {
        const next = installed.includes(id)
            ? installed.filter((item) => item !== id)
            : [...installed, id];
        setInstalled(next);
        saveInstalled(next);
    }

    function applyRole(apps: ModularAppId[]) {
        setInstalled(apps);
        saveInstalled(apps);
    }

    return (
        <>
            {visibleApps.map((app) => (
                <AppLink
                    key={app.id}
                    className="inline-flex min-h-(--vd-target) items-center gap-2 whitespace-nowrap px-2.5 text-sm font-medium sm:px-3"
                    href={app.href}
                    aria-current={
                        pathname === app.href ||
                        (app.href !== "/" &&
                            pathname.startsWith(`${app.href}/`))
                            ? "page"
                            : undefined
                    }
                >
                    <VdIcon name={app.icon} size={16} />
                    <span>{app.label}</span>
                </AppLink>
            ))}
            <button
                type="button"
                onClick={() => setOpen(true)}
                aria-haspopup="dialog"
                aria-expanded={open}
                className="inline-flex min-h-(--vd-target) items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-sm font-medium text-ink-muted transition hover:bg-surface-hover hover:text-ink"
            >
                <VdIcon name="apps" size={16} />
                <span>Apps</span>
            </button>

            {open &&
                typeof document !== "undefined" &&
                createPortal(
                    <div
                        className="vd-palette-backdrop"
                        role="dialog"
                        aria-modal="true"
                        aria-label="Configure your VinDevs apps"
                        onClick={(e) => {
                            if (e.target === e.currentTarget) setOpen(false);
                        }}
                    >
                        <div
                            ref={panelRef}
                            className="vd-palette-panel vd-apps-panel max-w-2xl"
                        >
                            <header>
                                <div className="grid gap-1">
                                    <h2 className="!text-xl">
                                        Your VinDevs Apps
                                    </h2>
                                    <p className="text-sm text-ink-muted">
                                        Feed, News, and Profile are always
                                        pinned. Pick a role preset or add only
                                        the tools you use.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setOpen(false)}
                                    className="vd-quiet-button shrink-0"
                                >
                                    Done
                                </button>
                            </header>
                            <div className="vd-apps-scroll">
                                <div className="grid gap-2">
                                    <span className="text-center text-xs font-semibold uppercase tracking-wide text-ink-muted sm:text-left">
                                        Quick setup by role
                                    </span>
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        {ROLE_PRESETS.map((preset) => {
                                            const active =
                                                preset.apps.length ===
                                                    installed.length &&
                                                preset.apps.every((id) =>
                                                    installed.includes(id),
                                                );
                                            return (
                                                <button
                                                    key={preset.id}
                                                    type="button"
                                                    onClick={() =>
                                                        applyRole(preset.apps)
                                                    }
                                                    className={`vd-card flex h-full flex-col items-center justify-center gap-2.5 p-4 text-center transition ${active ? "border-accent-line bg-accent-surface" : "hover:bg-surface-hover"}`}
                                                >
                                                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line-subtle bg-canvas-subtle text-accent-text">
                                                        <VdIcon
                                                            name={preset.icon}
                                                            size={20}
                                                        />
                                                    </span>
                                                    <span className="grid justify-items-center gap-1">
                                                        <strong className="text-sm text-ink">
                                                            {preset.label}
                                                        </strong>
                                                        <span className="max-w-[24ch] text-xs leading-relaxed text-ink-muted">
                                                            {preset.description}
                                                        </span>
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className="grid gap-2">
                                    <span className="text-center text-xs font-semibold uppercase tracking-wide text-ink-muted sm:text-left">
                                        Modular apps (pin or unpin tabs)
                                    </span>
                                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                        {MODULAR_APPS.map((app) => {
                                            const pinned = installed.includes(
                                                app.id,
                                            );
                                            return (
                                                <div
                                                    key={app.id}
                                                    className="vd-card flex h-full flex-col items-center justify-between gap-3 p-4 text-center"
                                                >
                                                    <AppLink
                                                        href={app.href}
                                                        onClick={() =>
                                                            setOpen(false)
                                                        }
                                                        className="flex flex-col items-center gap-2 text-center"
                                                    >
                                                        <AppBadgeIcon
                                                            id={app.id}
                                                        />
                                                        <strong className="text-sm font-semibold text-ink">
                                                            {app.label}
                                                        </strong>
                                                        <span className="text-xs leading-relaxed text-ink-muted">
                                                            {app.summary}
                                                        </span>
                                                    </AppLink>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            toggleApp(app.id)
                                                        }
                                                        aria-pressed={pinned}
                                                        className={
                                                            pinned
                                                                ? "vd-primary inline-flex min-h-9 items-center justify-center gap-1.5 !rounded-full px-4 text-xs font-semibold"
                                                                : "vd-quiet-button !min-h-9 justify-center !rounded-full !px-4 text-xs font-semibold"
                                                        }
                                                    >
                                                        <VdIcon
                                                            name={
                                                                pinned
                                                                    ? "check"
                                                                    : "plus"
                                                            }
                                                            size={14}
                                                        />
                                                        <span>
                                                            {pinned
                                                                ? "Added"
                                                                : "Add"}
                                                        </span>
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>,
                    document.body,
                )}
        </>
    );
}
