import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";

export type ProfileSection =
    | "about"
    | "account"
    | "classes"
    | "growth"
    | "portfolio"
    | "inventory"
    | "marketplace"
    | "transactions"
    | "premium"
    | "settings"
    | "admissions";

type ProfilePageOptions = {
    active: ProfileSection;
    title: string;
    description: string;
    content: string;
    eyebrow?: string;
    actions?: string;
    metrics?: string;
};

const PROFILE_SECTIONS: Array<{
    id: ProfileSection;
    label: string;
    href: string;
    icon: string;
    panel?: boolean;
}> = [
    {
        id: "about",
        label: "Overview",
        href: "/profile#about",
        icon: UI_ICONS.user,
        panel: true,
    },
    {
        id: "portfolio",
        label: "Portfolio",
        href: "/portfolios/create",
        icon: STREAMLINE_ICONS.portfolios,
    },
    {
        id: "inventory",
        label: "My assets",
        href: "/profile#inventory",
        icon: STREAMLINE_ICONS.inventory,
        panel: true,
    },
    {
        id: "marketplace",
        label: "My marketplace activity",
        href: "/profile#marketplace",
        icon: STREAMLINE_ICONS.marketplace,
        panel: true,
    },
    {
        id: "classes",
        label: "Classes you host",
        href: "/profile#classes",
        icon: UI_ICONS.calendar,
        panel: true,
    },
    {
        id: "admissions",
        label: "Admissions history",
        href: "/profile/admissions",
        icon: STREAMLINE_ICONS.admissions,
    },
    {
        id: "account",
        label: "Account details",
        href: "/profile#account",
        icon: UI_ICONS.shield,
        panel: true,
    },
    {
        id: "transactions",
        label: "Transactions",
        href: "/profile/transactions",
        icon: STREAMLINE_ICONS.currency,
    },
    {
        id: "premium",
        label: "Manage Premium",
        href: "/profile/premium-management",
        icon: STREAMLINE_ICONS.skills,
    },
    {
        id: "settings",
        label: "Settings",
        href: "/profile/settings",
        icon: STREAMLINE_ICONS.settings,
    },
];

const escapeHtml = (value: string) =>
    value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

/** Bump on any public/ux/profile.css change (no --watch: restart to propagate). */
const PROFILE_ASSET_VERSION = "20261110-nav-b";

// The profile surface styles live in public/ux/profile.css. Emitting the link
// here means every page that renders the profile navigation picks them up.
const profileShellStyles = `
    <link rel="stylesheet" href="/ux/profile.css?v=${PROFILE_ASSET_VERSION}" />
`;

export const renderProfileNavigation = (active: ProfileSection) => `
    ${profileShellStyles}
    <nav class="profile-system-nav" aria-label="Profile pages" data-vd-tip-inline>
        ${PROFILE_SECTIONS.map((section) => {
            const current = section.id === active;
            const local = active === "about" && section.panel;
            return `
                <a class="profile-system-nav__item${current ? " is-active" : ""}"
                    href="${section.href}"${local ? ` id="profile-nav-${section.id}" data-profile-tab="${section.id}"` : ""}
                    ${current ? ` aria-current="${local ? "location" : "page"}"` : ""}
                    aria-label="${escapeHtml(section.label)}" data-vd-tip="${escapeHtml(section.label)}" data-vd-tip-pos="bottom">
                    <span class="profile-system-nav__icon" aria-hidden="true">${section.icon}</span>
                    <span class="profile-system-nav__label"><span>${escapeHtml(section.label)}</span></span>
                </a>
            `;
        }).join("")}
    </nav>
`;

export const renderProfilePage = ({
    active,
    title,
    description,
    content,
    eyebrow = "Profile",
    actions = "",
    metrics = "",
}: ProfilePageOptions) => `
    <section class="profile-system">
        ${renderProfileNavigation(active)}
        <header class="profile-system-header">
            <div class="profile-system-header__copy">
                <span class="profile-system-eyebrow">${escapeHtml(eyebrow)}</span>
                <h1>${escapeHtml(title)}</h1>
                <p>${escapeHtml(description)}</p>
            </div>
            ${actions ? `<div class="profile-system-header__actions">${actions}</div>` : ""}
        </header>
        ${metrics ? `<div class="profile-system-metrics">${metrics}</div>` : ""}
        <div class="profile-system-content">
            ${content}
        </div>
    </section>
`;
