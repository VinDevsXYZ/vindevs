import { renderPage, escapeHtml } from "@/utils/render";
import { WORKSPACES_ASSET_VERSION } from "../workspaces/_shell";
import { ORG_KIND_LABELS, type OrgKind } from "@/services/OrganizationService/organizations";

// Bump on any org-hq.css change (no --watch → restart to propagate).
export const ORG_ASSET_VERSION = "20261110-nav-b";

export type OrgSection =
    | "overview"
    | "members"
    | "projects"
    | "workspaces"
    | "documents"
    | "boards"
    | "listings"
    | "assets"
    | "portfolio"
    | "knowledge"
    | "activity"
    | "billing"
    | "settings";

/** Icon set for the org rail. Self-contained so it never couples to the
 *  Workspaces OS icon keys. */
export const ORG_ICONS: Record<OrgSection | "back" | "plus", string> = {
    overview:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11.5 12 4l9 7.5"/><path d="M5 10v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9"/><path d="M9.5 20v-6h5v6"/></svg>',
    members:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.1"/><path d="M3.5 20a5.5 5.5 0 0 1 11 0"/><path d="M17 8.2a3 3 0 0 1 0 5.6"/><path d="M19 20a5 5 0 0 0-3-4.6"/></svg>',
    projects:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>',
    workspaces:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 13h18"/></svg>',
    documents:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 16h4"/></svg>',
    boards:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/></svg>',
    listings:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h16l-1 4H5L4 8Z"/><path d="M4 8 3 5H1"/><path d="M6 12v7h12v-7"/></svg>',
    assets:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 7.5 12 12l9-4.5L12 3Z"/><path d="M3 12l9 4.5L21 12"/><path d="M3 16.5 12 21l9-4.5"/></svg>',
    portfolio:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.5-4.8 2.5.9-5.4L3.8 8.7l5.4-.8Z"/></svg>',
    knowledge:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="7" r="2.2"/><circle cx="12" cy="17" r="2.2"/><path d="M7.6 7.4 10.6 15M16.6 8.7 13.4 15.6M8 6.4h8"/></svg>',
    activity:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2.5-7 5 14L17 12h4"/></svg>',
    billing:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5.5" width="19" height="13" rx="2"/><path d="M2.5 10h19"/><path d="M6 14.5h4"/></svg>',
    settings:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.82 1.17V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 7.5 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 3.6 15H3.5a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 5 8.5a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 3.6V3.5a2 2 0 1 1 4 0v.09A1.65 1.65 0 0 0 16.5 5c.5.2 1.06.09 1.51-.24l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 20.4 9h.1a2 2 0 1 1 0 4h-.09Z"/></svg>',
    back:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
    plus:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
};

export const orgInitials = (value: string) =>
    (value || "O")
        .split(/\s+/)
        .map((part) => part[0])
        .filter(Boolean)
        .join("")
        .slice(0, 2)
        .toUpperCase();

export const kindLabel = (kind: string) =>
    ORG_KIND_LABELS[kind as OrgKind] ?? "Organization";

export const orgRelativeTime = (
    value: Date | string | null | undefined,
): string => {
    if (!value) return "—";
    const ts = new Date(value).getTime();
    if (!Number.isFinite(ts)) return "—";
    const diff = Date.now() - ts;
    if (diff < 60_000) return "just now";
    const m = Math.floor(diff / 60_000);
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    if (d < 7) return `${d}d ago`;
    return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

type SectionDef = { key: OrgSection; label: string };
const SECTIONS: SectionDef[] = [
    { key: "overview", label: "Home" },
    { key: "members", label: "Members" },
    { key: "projects", label: "Projects" },
    { key: "workspaces", label: "Workspaces" },
    { key: "documents", label: "Documents" },
    { key: "boards", label: "Boards" },
    { key: "listings", label: "Listings" },
    { key: "assets", label: "Assets" },
    { key: "portfolio", label: "Portfolio" },
    { key: "knowledge", label: "Knowledge" },
    { key: "activity", label: "Activity" },
    { key: "billing", label: "Billing" },
    { key: "settings", label: "Settings" },
];

const sectionHref = (slug: string, key: OrgSection) =>
    key === "overview"
        ? `/organizations/${encodeURIComponent(slug)}`
        : `/organizations/${encodeURIComponent(slug)}/${key}`;

const buildNav = (slug: string, active: OrgSection) =>
    SECTIONS.map((item) => {
        const isActive = item.key === active;
        return `<a class="hq-nav__item${isActive ? " is-active" : ""}" href="${sectionHref(slug, item.key)}"${
            isActive ? ' aria-current="page"' : ""
        } aria-label="${escapeHtml(item.label)}" data-vd-tip="${escapeHtml(item.label)}" data-vd-tip-pos="right">${ORG_ICONS[item.key]}<span class="hq-nav__text">${escapeHtml(item.label)}</span></a>`;
    }).join("");

/**
 * Render organization sections in the shared app shell.
 */
export const renderOrgHq = (options: {
    org: { slug: string; name: string; kind: string; id: string };
    activeSection: OrgSection;
    sessionUser: Parameters<typeof renderPage>[0]["sessionUser"];
    title: string;
    description?: string;
    main: string;
    csrfToken?: string;
}) => {
    const rail = `
        <aside class="hq-rail" aria-label="Organization navigation">
            <div class="org-rail-identity">
                <span class="hq-switcher__mark org-switcher__mark" aria-hidden="true">${escapeHtml(orgInitials(options.org.name))}</span>
                <span class="hq-switcher__meta"><small>${escapeHtml(kindLabel(options.org.kind))}</small><strong>${escapeHtml(options.org.name)}</strong></span>
            </div>
            <nav class="hq-nav" aria-label="Sections" data-vd-tip-inline>
                <span class="hq-nav__label">Organization</span>
                ${buildNav(options.org.slug, options.activeSection)}
            </nav>
        </aside>`;

    const body = `
        <link rel="stylesheet" href="/ux/workspaces.css?v=${WORKSPACES_ASSET_VERSION}" />
        <link rel="stylesheet" href="/ux/org-hq.css?v=${ORG_ASSET_VERSION}" />
        <div class="hq org-hq" data-org-slug="${escapeHtml(options.org.slug)}" data-org-id="${escapeHtml(options.org.id)}">
            ${rail}
            <main class="hq-main">${options.main}</main>
        </div>`;

    return renderPage({
        title: options.title,
        description: options.description,
        navActive: "/organizations",
        bodyClassName: "org-hq-page",
        sessionUser: options.sessionUser,
        csrfToken: options.csrfToken,
        body,
    });
};
