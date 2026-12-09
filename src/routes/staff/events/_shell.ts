/**
 * Shared chrome for the CE staff workspace.
 *
 * The workspace runs in immersive chrome, it owns the whole page, so this
 * module is its shell: sidebar, breadcrumb bar, and the small vocabulary of
 * helpers every CE page needs. Bump CE_ASSET_VERSION on any change to
 * public/ux/ce-events.{css,js}; there is no watcher, so a stale cached asset
 * outlives a restart otherwise.
 */

import type { Response } from "express";
import {
    loadCeShellCounts,
    renderCeAccessDeniedPage,
    type CeShellCounts,
} from "@/services/CommunityEventsService";
import type { ViewResult } from "@/views/_types";
import { createCsrfToken } from "@/services/AuthService/csrf";
import { escapeHtml, renderPage } from "@/utils/render";
import { renderUserMarkdown } from "@/utils/markdown";
import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";
import {
    CE_STATE_LABELS,
    CE_TIER_SHORT_LABELS,
    type CeAccess,
    type CeState,
} from "@/services/CommunityEventsService";
import type { SessionUserPayload } from "@/services/AuthService/sessionStore";

export const CE_ASSET_VERSION = "20261109-utils-e";

const ICONS = { ...STREAMLINE_ICONS, ...UI_ICONS } as Record<string, string>;

export const esc = (value: unknown) => escapeHtml(String(value ?? ""));

/** One icon family across the whole surface: Streamline, 24 box, 1.7 stroke. */
export const icon = (key: keyof typeof ICONS | string) => ICONS[key as string] ?? "";

// --------------------------------------------------------------------------
// Formatting
// --------------------------------------------------------------------------

export const formatDateTime = (value: Date | string | null | undefined) => {
    if (!value) return "—";
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "—";
    return date.toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
};

export const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "—";
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "—";
    return date.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
    });
};

export const formatRelative = (value: Date | string | null | undefined) => {
    if (!value) return "—";
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "—";

    const diff = date.getTime() - Date.now();
    const abs = Math.abs(diff);
    const minutes = Math.round(abs / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return diff < 0 ? `${minutes}m ago` : `in ${minutes}m`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return diff < 0 ? `${hours}h ago` : `in ${hours}h`;
    const days = Math.round(hours / 24);
    if (days < 30) return diff < 0 ? `${days}d ago` : `in ${days}d`;
    return formatDate(date);
};

export const formatCount = (value: number | null | undefined) =>
    new Intl.NumberFormat("en-GB").format(Math.max(0, Math.trunc(value ?? 0)));

/** Discord ids are not names. Until a name is resolved, show a short, stable
 *  handle rather than an 18-digit number that means nothing to a reader. */
export const shortId = (id: string | null | undefined) =>
    id ? `@${id.slice(-4)}` : "unassigned";

// --------------------------------------------------------------------------
// Small components
// --------------------------------------------------------------------------

export const stateChip = (state: string) =>
    `<span class="ce-chip" data-state="${esc(state)}">${esc(
        CE_STATE_LABELS[state as CeState] ?? state.replace(/_/g, " ").toLowerCase(),
    )}</span>`;

export const statusChip = (status: string, label?: string) =>
    `<span class="ce-chip" data-state="${esc(status)}">${esc(
        label ?? status.replace(/_/g, " ").toLowerCase(),
    )}</span>`;

export const tierBadge = (access: CeAccess) =>
    `<span class="ce-tier">${esc(CE_TIER_SHORT_LABELS[access.tier])}</span>`;

/**
 * Two kinds of nothing, deliberately drawn differently.
 *
 * "surface" is a place that has never had content: it gets the dashed frame and
 * an action, because there is something to do. "filter" is a search that
 * matched nothing: the content exists, the query was wrong, and framing that as
 * a call to action wastes the reader's attention.
 */
export const emptyState = (input: {
    title: string;
    body: string;
    action?: string;
    variant?: "surface" | "filter";
}) =>
    input.variant === "filter"
        ? `
            <div class="ce-empty ce-empty--inline">
                <h3>${esc(input.title)}</h3>
                <p>${esc(input.body)}</p>
            </div>
        `
        : `
            <div class="ce-empty">
                ${icon("inventory")}
                <h3>${esc(input.title)}</h3>
                <p>${esc(input.body)}</p>
                ${input.action ?? ""}
            </div>
        `;

export const note = (
    body: string,
    tone: "plain" | "accent" | "warn" | "danger" = "plain",
) => `
    <p class="ce-note${tone === "plain" ? "" : ` ce-note--${tone}`}">
        ${icon(tone === "danger" || tone === "warn" ? "warning" : "info")}
        <span>${body}</span>
    </p>
`;

export const markdown = (value: string | null | undefined) =>
    value ? `<div class="ce-prose">${renderUserMarkdown(value)}</div>` : "";

// --------------------------------------------------------------------------
// Navigation
// --------------------------------------------------------------------------

type NavItem = {
    href: string;
    label: string;
    iconKey: string;
    count?: number;
    /** Hidden entirely below this tier rather than shown and refused. */
    minimumTier?: "staff" | "senior" | "management";
};

const TIER_RANK = { staff: 0, senior: 1, management: 2 } as const;

const navGroups = (counts: CeShellCounts): Array<{ label: string; items: NavItem[] }> => [
    {
        label: "Run",
        items: [
            { href: "/staff/events", label: "Overview", iconKey: "home" },
            {
                href: "/staff/events/calendar",
                label: "Monthly cycle",
                iconKey: "calendar",
            },
            {
                href: "/staff/events/requests",
                label: "Request queue",
                iconKey: "list",
                count: counts.openRequests,
                minimumTier: "senior",
            },
        ],
    },
    {
        label: "Programme",
        items: [
            { href: "/staff/events/all", label: "Events", iconKey: "events", count: counts.activeEvents },
            {
                href: "/staff/events/giveaways",
                label: "Giveaways",
                iconKey: "giveaway",
                count: counts.openGiveaways,
            },
            {
                href: "/staff/events/prizes",
                label: "Prize delivery",
                iconKey: "currency",
                count: counts.openPrizeTasks,
            },
        ],
    },
    {
        label: "Reference",
        items: [
            { href: "/staff/events/metrics", label: "Metrics", iconKey: "chart", minimumTier: "management" },
            { href: "/staff/events/handbook", label: "Handbook", iconKey: "doc" },
        ],
    },
];



const renderNav = (access: CeAccess, counts: CeShellCounts, active: string) =>
    navGroups(counts)
        .map((group) => {
            const items = group.items.filter(
                (item) =>
                    !item.minimumTier ||
                    TIER_RANK[access.tier] >= TIER_RANK[item.minimumTier],
            );
            if (!items.length) return "";

            return `
                <div class="ce-rail__group">
                    <p class="ce-rail__label">${esc(group.label)}</p>
                    ${items
                        .map((item) => {
                            const current =
                                item.href === active ||
                                (item.href !== "/staff/events" && active.startsWith(`${item.href}/`));
                            return `
                                <a class="ce-rail__link" href="${item.href}"${
                                    current ? ' aria-current="page"' : ""
                                }>
                                    ${icon(item.iconKey)}
                                    <span>${esc(item.label)}</span>
                                    ${
                                        item.count
                                            ? `<span class="ce-rail__count">${formatCount(item.count)}</span>`
                                            : ""
                                    }
                                </a>
                            `;
                        })
                        .join("")}
                </div>
            `;
        })
        .join("");

// --------------------------------------------------------------------------
// Page wrapper
// --------------------------------------------------------------------------

export type CeCrumb = { label: string; href?: string };

export type CeWorkspaceInput = {
    title: string;
    description?: string;
    activePath: string;
    crumbs: CeCrumb[];
    access: CeAccess;
    sessionUser: SessionUserPayload;
    sessionId: string;
    counts: CeShellCounts;
    /** Buttons that live in the top bar, right-aligned. */
    topbarActions?: string;
    body: string;
    wide?: boolean;
};

/**
 * The colour-mode stamp is inlined ahead of the content: the stylesheet
 * defaults to light, so a member who chose dark would otherwise get a white
 * flash before ce-events.js runs.
 */
const MODE_BOOTSTRAP = `
    <script>
        (() => {
            try {
                const mode = window.localStorage.getItem("vindevs-ce-mode") === "dark" ? "dark" : "light";
                document.documentElement.setAttribute("data-ce-mode", mode);
                document.documentElement.style.colorScheme = mode;
            } catch (error) {
                document.documentElement.setAttribute("data-ce-mode", "light");
            }
        })();
    </script>
`;

export const renderCeWorkspace = (input: CeWorkspaceInput) => {
    const crumbs = input.crumbs
        .map((crumb, index) => {
            const last = index === input.crumbs.length - 1;
            const node = crumb.href && !last
                ? `<a href="${crumb.href}">${esc(crumb.label)}</a>`
                : `<strong>${esc(crumb.label)}</strong>`;
            return index === 0 ? node : `<span aria-hidden="true">/</span>${node}`;
        })
        .join("");

    const body = `
        ${MODE_BOOTSTRAP}
        <link rel="stylesheet" href="/ux/ce-events.css?v=${CE_ASSET_VERSION}" />
        <div class="ce-app">
            <a class="ce-skip" href="#ce-main">Skip to content</a>
            <div class="ce-shell">
                <nav class="ce-rail" aria-label="Community Events">
                    <a class="ce-rail__brand" href="/staff/events">
                        <span class="ce-rail__mark" aria-hidden="true">CE</span>
                        <span>Community Events</span>
                    </a>
                    ${renderNav(input.access, input.counts, input.activePath)}
                    <div class="ce-rail__foot">
                        <div class="ce-rail__me">
                            ${
                                input.sessionUser.avatarUrl
                                    ? `<img src="${esc(input.sessionUser.avatarUrl)}" alt="" width="24" height="24" />`
                                    : ""
                            }
                            <span>
                                <strong>${esc(input.sessionUser.username)}</strong>
                                ${tierBadge(input.access)}
                            </span>
                        </div>
                        <button class="ce-btn ce-btn--sm" type="button" data-ce-mode-toggle aria-pressed="false">
                            ${icon("sun")}
                            <span data-ce-mode-label>Light</span>
                        </button>
                        <a class="ce-btn ce-btn--sm ce-btn--ghost" href="/staff">Back to staff hub</a>
                    </div>
                </nav>

                <div class="ce-main">
                    <header class="ce-topbar">
                        <nav class="ce-crumbs" aria-label="Breadcrumb">${crumbs}</nav>
                        <div class="ce-topbar__actions">${input.topbarActions ?? ""}</div>
                    </header>
                    <main class="ce-content${input.wide ? " ce-content--wide" : ""}" id="ce-main">
                        ${input.body}
                    </main>
                </div>
            </div>
        </div>
        <script defer src="/ux/ce-events.js?v=${CE_ASSET_VERSION}"></script>
    `;

    return renderPage({
        title: input.title,
        description: input.description,
        chrome: "immersive",
        navActive: "/staff/events",
        csrfToken: createCsrfToken(input.sessionId),
        sessionUser: input.sessionUser,
        showStaffNav: true,
        staffAccess: input.access.snapshot,
        seo: { robots: "noindex, nofollow" },
        body,
    });
};

// --------------------------------------------------------------------------
// Counts for the sidebar
// --------------------------------------------------------------------------

// Both moved to the CE service in Phase 2 (see shellCounts.ts) because the
// loaders need them and this file is deleted in Phase 3. Re-exported under the
// old name so the fifteen CE pages keep resolving until they are ported.
export { loadCeShellCounts as loadShellCounts };
export type { CeShellCounts };

// --------------------------------------------------------------------------
// The page surface's answer to a loader refusal
// --------------------------------------------------------------------------

/**
 * Applies a CE view loader's non-`view` outcome. The fifteen CE pages used to
 * get this from requireCePage; now the verdict arrives as data (so the Next.js
 * app gets the same one) and this turns it back into the identical response.
 *
 * Returns true when it has answered and the caller must stop.
 */
export const respondCeNonView = (
    result: ViewResult<unknown>,
    res: Response,
): boolean => {
    if (result.kind === "redirect") {
        res.redirect(result.status ?? 302, result.location);
        return true;
    }
    if (result.kind === "error") {
        const sessionUser = result.shell?.sessionUser;
        if (!sessionUser) {
            res.status(result.status).send(result.message);
            return true;
        }
        res.status(result.status).send(
            renderCeAccessDeniedPage({
                sessionUser,
                showStaffNav: Boolean(result.shell?.showStaffNav),
                message: result.message,
            }),
        );
        return true;
    }
    return false;
};
