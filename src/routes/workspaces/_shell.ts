import { renderPage, escapeHtml } from "@/utils/render";
import { UI_ICONS } from "@/utils/streamlineIcons";
import type { listCasesForUser } from "@/services/CaseService";

import type { WorkspaceSummary } from "@/views/workspaces/_workspace";

export type WorkspaceItem = Awaited<
    ReturnType<typeof listCasesForUser>
>[number];

export type HqSection =
    | "dashboard"
    | "deal"
    | "projects"
    | "tasks"
    | "messages"
    | "documents"
    | "members"
    | "developers"
    | "teams"
    | "knowledge"
    | "settings";

export const WORKSPACES_ASSET_VERSION = "20261110-nav-c";

export const HQ_ICONS = {
    dashboard:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>',
    projects:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>',
    tasks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/></svg>',
    messages:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l1-4.7A8 8 0 1 1 21 12Z"/></svg>',
    members:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.2"/><path d="M5 20a7 7 0 0 1 14 0"/><path d="m17 4 1.4 1.4L21 3" opacity=".8"/></svg>',
    documents:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 16h4"/></svg>',
    marketplace:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h16l-1 4H5L4 8Z"/><path d="M4 8 3 5H1"/><path d="M6 12v7h12v-7"/></svg>',
    community:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18Z"/></svg>',
    developers:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 20a5.5 5.5 0 0 1 11 0"/><path d="M17 8.2a3 3 0 0 1 0 5.6"/><path d="M19 20a5 5 0 0 0-3-4.6"/></svg>',
    teams: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="9" r="2.6"/><circle cx="16" cy="9" r="2.6"/><path d="M3 19a5 5 0 0 1 10 0"/><path d="M13 19a5 5 0 0 1 8-4"/></svg>',
    assets: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 7.5 12 12l9-4.5L12 3Z"/><path d="M3 12l9 4.5L21 12"/><path d="M3 16.5 12 21l9-4.5"/></svg>',
    knowledge:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="7" r="2.2"/><circle cx="12" cy="17" r="2.2"/><path d="M7.6 7.4 10.6 15M16.6 8.7 13.4 15.6M8 6.4h8"/></svg>',
    ai: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="7" width="14" height="11" rx="2.5"/><path d="M12 7V4"/><circle cx="12" cy="3" r="1"/><path d="M9.5 12v2M14.5 12v2"/><path d="M2.5 11v3M21.5 11v3"/></svg>',
    settings:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.82 1.17V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 7.5 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3.6 15H3.5a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 5 8.5a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 3.6V3.5a2 2 0 1 1 4 0v.09A1.65 1.65 0 0 0 16.5 5c.5.2 1.06.09 1.51-.24l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 20.4 9h.1a2 2 0 1 1 0 4h-.09Z"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l1-4.7A8 8 0 1 1 21 12Z"/></svg>',
    contract:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 16h4"/></svg>',
    payments:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/><path d="M7 15h3"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
} as const;

export const initials = (value: string) =>
    (value || "W")
        .split(/\s+/)
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();

export const statusTone = (status: string) => {
    if (status === "Completed") return "ok";
    if (status === "Protected release") return "ok";
    if (status === "Disputed" || status === "Robux request rejected") {
        return "danger";
    }
    if (status === "Draft") return "muted";
    if (
        status === "Offer pending" ||
        status === "Offer declined" ||
        status === "Offer expired" ||
        status === "Cancelled" ||
        status === "Refunded"
    ) {
        return "muted";
    }
    if (status === "Securing payment") return "warn";
    if (
        status.startsWith("Awaiting") ||
        status === "Revision requested" ||
        status === "Robux request pending admin review"
    ) {
        return "warn";
    }
    return "active";
};

export const toneColor = (tone: string) => {
    switch (tone) {
        case "ok":
            return "var(--ds-success, #4ade9d)";
        case "warn":
            return "var(--ds-warning, #f5a524)";
        case "danger":
            return "var(--ds-danger, #ff6b6b)";
        case "active":
            return "var(--accent-primary)";
        default:
            return "var(--text-subtle)";
    }
};

export const formatRelativeTime = (value: Date | string | null | undefined) => {
    if (!value) return "No activity";
    const timestamp = new Date(value).getTime();
    if (!Number.isFinite(timestamp)) return "No activity";
    const diff = Date.now() - timestamp;
    if (diff < 60_000) return "Just now";
    const minutes = Math.floor(diff / 60_000);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(timestamp).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
    });
};

type SectionDef = {
    key: HqSection;
    label: string;
    icon: keyof typeof HQ_ICONS;
    href: string;
    /** Carry ?w=<workspaceId> so the switcher choice survives navigation. */
    scoped?: boolean;
    /** For sections whose scoped URL is not ?w=, the deal keeps /cases/:id
     *  so every existing link, DM and bookmark still resolves. */
    scopedHref?: (workspaceId: string) => string;
};

const SECTIONS: SectionDef[] = [
    { key: "dashboard", label: "Workspace overview", icon: "dashboard", href: "/workspaces", scoped: true },
    {
        key: "deal",
        label: "Deal room",
        icon: "contract",
        href: "/workspaces",
        scopedHref: (id) => `/cases/${encodeURIComponent(id)}`,
    },
    { key: "projects", label: "Deals", icon: "projects", href: "/workspaces/projects" },
    { key: "tasks", label: "Tasks", icon: "tasks", href: "/workspaces/tasks", scoped: true },
    { key: "messages", label: "Messages", icon: "messages", href: "/workspaces/messages", scoped: true },
    { key: "documents", label: "Documents", icon: "documents", href: "/workspaces/documents" },
    { key: "members", label: "Members", icon: "members", href: "/workspaces/members", scoped: true },
    { key: "developers", label: "Developers", icon: "developers", href: "/workspaces/developers" },
    { key: "teams", label: "Teams", icon: "teams", href: "/workspaces/teams" },
    { key: "knowledge", label: "Knowledge", icon: "knowledge", href: "/workspaces/knowledge" },
    { key: "settings", label: "Settings", icon: "settings", href: "/workspaces/settings" },
];

/** The URL for `section` scoped to `workspaceId`. One place decides this, so
 *  the rail, the switcher and any cross-section link agree. */
export const sectionHref = (section: HqSection, workspaceId: string | null) => {
    const def = SECTIONS.find((item) => item.key === section);
    if (!def) return "/workspaces";
    if (!workspaceId) return def.href;
    if (def.scopedHref) return def.scopedHref(workspaceId);
    if (def.scoped) return `${def.href}?w=${encodeURIComponent(workspaceId)}`;
    return def.href;
};

const buildSwitcher = (
    workspaces: WorkspaceSummary[],
    activeWorkspaceId: string | null,
    activeSection: HqSection
) => {
    if (!workspaces.length) return "";
    const active = activeWorkspaceId
        ? workspaces.find((w) => w.id === activeWorkspaceId)
        : null;
    const label = active ? active.title : "All workspaces";
    const sub = active ? "Current workspace" : "Overview";

    const section = SECTIONS.find(({ key }) => key === activeSection);
    const targetSection = section?.scoped || section?.scopedHref ? activeSection : "dashboard";
    const items = [
        activeWorkspaceId
            ? `<a class="hq-switcher__item" href="/workspaces">
                <span class="hq-switcher__dot" style="--tone:var(--text-subtle)"></span>
                <span>All workspaces</span>
            </a>`
            : "",
        ...workspaces.map((workspace) => `<a class="hq-switcher__item${workspace.id === activeWorkspaceId ? " is-active" : ""}"
            href="${escapeHtml(sectionHref(targetSection, workspace.id))}">
                <span class="hq-switcher__dot" style="--tone:${toneColor(statusTone(workspace.caseStatus))}"></span>
                <span>${escapeHtml(workspace.title)}</span>
            </a>`),
    ].join("");

    return `
        <details class="hq-switcher">
            <summary aria-label="Switch workspace" data-vd-tip="${escapeHtml(label)} - Switch workspace" data-vd-tip-pos="right">
                <span class="hq-switcher__mark">${escapeHtml(initials(active ? active.title : "All"))}</span>
                <span class="hq-switcher__meta">
                    <small>${escapeHtml(sub)}</small>
                    <strong>${escapeHtml(label)}</strong>
                </span>
                <span class="hq-switcher__caret" aria-hidden="true">${UI_ICONS.chevronDown}</span>
            </summary>
            <div class="hq-switcher__list">${items}</div>
        </details>`;
};

const buildNav = (
    activeSection: HqSection,
    activeWorkspaceId: string | null
) =>
    SECTIONS.filter(({ key }) => activeWorkspaceId || (key !== "deal" && key !== "dashboard")).map((item) => {
        const active = item.key === activeSection;
        // Carry the selected workspace into workspace-scoped sections so the
        // switcher choice persists as you move between Tasks/Messages/Members.
        const href = sectionHref(item.key, activeWorkspaceId);
        // Icon-only on desktop (Photoshop-style rail): the text label is
        // visually hidden >900px and surfaces as a VinTip on hover/focus;
        // on mobile the label returns as a normal icon+text pill.
        return `<a class="hq-nav__item${active ? " is-active" : ""}" href="${href}"${
            active ? ' aria-current="page"' : ""
        } aria-label="${escapeHtml(item.label)}" data-vd-tip="${escapeHtml(item.label)}" data-vd-tip-pos="right">${HQ_ICONS[item.icon]}<span class="hq-nav__text">${escapeHtml(item.label)}</span></a>`;
    }).join("");

/** Render a full Workspaces HQ page: the persistent left rail (switcher +
 *  section nav) plus a section's main content, wrapped in the shared shell. */
export const renderWorkspaceOs = (options: {
    activeSection: HqSection;
    sessionUser: Parameters<typeof renderPage>[0]["sessionUser"];
    workspaces: WorkspaceSummary[];
    activeWorkspaceId?: string | null;
    title: string;
    description?: string;
    main: string;
    /** Optional right-hand column. Sections that carry supporting context
     *  (the Deal section's health / record-check / escrow cards) get a third
     *  column here rather than inventing a second page shell. */
    aside?: string;
    /** Extra body classes for a section that needs its own scoped stylesheet. */
    bodyClassName?: string;
    /** Extra <head>/<body> tail markup: section stylesheets, boot islands. */
    assets?: string;
    seo?: Parameters<typeof renderPage>[0]["seo"];
    csrfToken?: string;
}) => {
    const rail = `
        <aside class="hq-rail" aria-label="Workspace navigation">
            ${buildSwitcher(options.workspaces, options.activeWorkspaceId ?? null, options.activeSection)}
            <nav class="hq-nav" aria-label="Sections" data-vd-tip-inline>
                <span class="hq-nav__label">Workspace OS</span>
                ${buildNav(options.activeSection, options.activeWorkspaceId ?? null)}
            </nav>
        </aside>`;

    const body = `
        <link rel="stylesheet" href="/ux/workspaces.css?v=${WORKSPACES_ASSET_VERSION}" />
        <div class="hq${options.aside ? " hq--with-aside" : ""}" data-hq-section="${escapeHtml(options.activeSection)}">
            ${rail}
            <div class="hq-main">${options.main}</div>
            ${options.aside ? `<aside class="hq-aside" aria-label="Deal context">${options.aside}</aside>` : ""}
        </div>
        ${options.assets ?? ""}`;

    return renderPage({
        title: options.title,
        description: options.description,
        navActive: "/workspaces",
        /* The workspace OS already carries a rail, a workspace switcher and (in
         * a deal room) a tab bar. The marketing footer added a fourth set of
         * links to destinations the rail and header both already reach. */
        chrome: "app",
        bodyClassName: `workspaces-page${options.bodyClassName ? ` ${options.bodyClassName}` : ""}`,
        sessionUser: options.sessionUser,
        seo: options.seo,
        csrfToken: options.csrfToken,
        body,
    });
};
