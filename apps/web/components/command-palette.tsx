"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type CommandItem = {
    label: string;
    detail: string;
    href: string;
    keywords: string;
};

const COMMANDS: readonly CommandItem[] = [
    {
        label: "Developer feed",
        detail: "Updates and posts from Roblox developers",
        href: "/",
        keywords: "home feed posts",
    },
    {
        label: "Workspace overview",
        detail: "Active deals, priorities, and project tools",
        href: "/workspaces",
        keywords: "workspace os dashboard",
    },
    {
        label: "Game Ops",
        detail: "LiveOps readings, pricing comparison, and security review queue",
        href: "/workspaces/game-ops",
        keywords: "game ops liveops analytics monetization secops",
    },
    {
        label: "Game projects",
        detail: "Manage linked Roblox places and project records",
        href: "/workspaces/game-projects",
        keywords: "games places projects roblox",
    },
    {
        label: "Tasks",
        detail: "Track workspace deliverables and status",
        href: "/workspaces/tasks",
        keywords: "tasks todo checklist",
    },
    {
        label: "Documents",
        detail: "Project briefs, specs, and notes",
        href: "/workspaces/documents",
        keywords: "docs documents notes",
    },
    {
        label: "Messages",
        detail: "Direct and project conversations",
        href: "/workspaces/messages",
        keywords: "chat messages inbox",
    },
    {
        label: "Marketplace",
        detail: "Browse listings, freelance jobs, and studios",
        href: "/marketplace",
        keywords: "marketplace hire jobs studios",
    },
    {
        label: "Roblox assets",
        detail: "Browse models, scripts, UI kits, and maps",
        href: "/marketplace/assets",
        keywords: "assets kits models scripts",
    },
    {
        label: "Creator portfolios",
        detail: "Inspect shipped builds, code, and interface work",
        href: "/portfolios",
        keywords: "portfolios creators work",
    },
    {
        label: "Developer news",
        detail: "Release notes and platform announcements",
        href: "/news",
        keywords: "news updates changelog",
    },
    {
        label: "Guild network",
        detail: "Connected Discord communities and partner servers",
        href: "/network",
        keywords: "network guilds servers community",
    },
    {
        label: "Skills",
        detail: "Developer skill roles and tracks",
        href: "/skills",
        keywords: "skills roles",
    },
    {
        label: "Profile",
        detail: "Account settings and linked platforms",
        href: "/profile",
        keywords: "profile account settings",
    },
];

export function CommandPalette() {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [activeIndex, setActiveIndex] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);

    const results = useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (!needle) return COMMANDS;
        return COMMANDS.filter((item) =>
            `${item.label} ${item.detail} ${item.keywords}`
                .toLowerCase()
                .includes(needle),
        );
    }, [query]);

    useEffect(() => {
        setActiveIndex(0);
    }, [query, open]);

    useEffect(() => {
        function handleKeyDown(event: KeyboardEvent) {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
                event.preventDefault();
                setOpen((current) => {
                    if (!current) {
                        previousFocusRef.current =
                            document.activeElement instanceof HTMLElement
                                ? document.activeElement
                                : null;
                        setQuery("");
                    }
                    return !current;
                });
            } else if (event.key === "Escape" && open) {
                event.preventDefault();
                setOpen(false);
            }
        }
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [open]);

    useEffect(() => {
        if (open) {
            inputRef.current?.focus();
        } else if (previousFocusRef.current) {
            previousFocusRef.current.focus();
            previousFocusRef.current = null;
        }
    }, [open]);

    function go(href: string) {
        setOpen(false);
        router.push(href);
    }

    if (!open) return null;

    return (
        <div
            className="vd-palette-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Quick navigation"
            onClick={(event) => {
                if (event.target === event.currentTarget) setOpen(false);
            }}
        >
            <div className="vd-palette-panel">
                <div className="vd-palette-header">
                    <input
                        ref={inputRef}
                        type="search"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "ArrowDown") {
                                event.preventDefault();
                                setActiveIndex((index) =>
                                    results.length ? (index + 1) % results.length : 0,
                                );
                            } else if (event.key === "ArrowUp") {
                                event.preventDefault();
                                setActiveIndex((index) =>
                                    results.length
                                        ? (index - 1 + results.length) % results.length
                                        : 0,
                                );
                            } else if (event.key === "Enter" && results[activeIndex]) {
                                event.preventDefault();
                                go(results[activeIndex].href);
                            }
                        }}
                        placeholder="Jump to a workspace, tool, or page"
                        aria-label="Filter destinations"
                        className="vd-palette-input"
                    />
                    <button
                        type="button"
                        onClick={() => setOpen(false)}
                        className="vd-quiet-button"
                    >
                        Close
                    </button>
                </div>
                <ul className="vd-palette-list" role="listbox" aria-label="Destinations">
                    {results.length ? (
                        results.map((item, index) => (
                            <li key={item.href} role="option" aria-selected={index === activeIndex}>
                                <button
                                    type="button"
                                    className="vd-palette-item"
                                    data-active={index === activeIndex ? "true" : undefined}
                                    onMouseEnter={() => setActiveIndex(index)}
                                    onClick={() => go(item.href)}
                                >
                                    <span className="font-medium text-ink">{item.label}</span>
                                    <span className="text-xs text-ink-muted">{item.detail}</span>
                                </button>
                            </li>
                        ))
                    ) : (
                        <li className="px-4 py-6 text-sm text-ink-muted">
                            No matching destinations. Clear the search field to see all pages.
                        </li>
                    )}
                </ul>
            </div>
        </div>
    );
}
