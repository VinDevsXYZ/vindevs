import { AUTOMOD_STAFF_DEPARTMENTS } from "@/services/AutomodService/types";
import type { SessionUserPayload } from "@/services/AuthService/sessionStore";
import Configuration from "@/Configuration";
import {
    buildAbsoluteUrl,
    escapeHtml,
    formatNumber,
    serializeJsonForScript,
} from "@/utils/html";

// These four moved to utils/html.ts, which survives this file's deletion in
// Phase 3 (docs/frontend-rebuild-plan.md). Re-exported so the existing import
// sites keep resolving until they are repointed.
export {
    buildAbsoluteUrl,
    escapeHtml,
    formatNumber,
    serializeJsonForScript,
};
import {
    HYPE_MODE_NAME,
    HYPE_WIFI_WARNING,
} from "@/services/ExperienceService/catalog";
import {
    hasAnyDepartment,
    hasAnyDepartmentOf,
    hasAnyDepartmentLeader,
    hasDepartment,
    hasDepartmentRank,
    type StaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_RANK_DEFINITIONS,
    STAFF_RANK_ORDER,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";
import { getStaffDepartmentIcon } from "@/utils/staffDepartmentIcons";
import { sanitizeDisplayName } from "@/utils/textFilter";
import {
    STREAMLINE_ATTRIBUTION,
    STREAMLINE_ICONS,
    UI_ICONS,
} from "@/utils/streamlineIcons";
import {
    resolvePageCategoryFromHints,
    type PageCategory,
} from "@/utils/pageCategory";
import { getRequestPageCategory, getRequestPath } from "@/utils/requestContext";
import {
    INTERNAL_ROBOTS,
    PUBLIC_ROBOTS,
    isInternalSurfacePath,
} from "@/utils/internalSurface";
import {
    renderFocusModeChrome,
    type FocusModeApp,
} from "@/utils/render-focusmode";
import {
    getSkillRoleFamily,
    type SkillRoleFamilyKey,
} from "@/services/SkillRoleService/config";
import { renderLocalTestSwitcher } from "@/services/AuthService/localTestProfiles";
import { legalEntityByline } from "@/services/LegalEntity";

const BRAND_SITE_NAME = "VinDevs";
const BRAND_LANGUAGE = "en";
const DEFAULT_DESCRIPTION =
    "VinDevs is where creators and buyers run projects together.";
const BRAND_THEME_COLOR = "#0b0d11";
const BRAND_ICON_PATH = "/assets/brand/mark.svg";
const BRAND_TWITTER_HANDLE = "@VinDevsHQ";
const BRAND_KEYWORDS = [
    "VinDevs",
    "VinDevs",
    "VinDevs",
    "creative marketplace",
    "creator network",
    "creator operations",
    "community operations",
    "portfolio management",
    "support tickets",
    "collaboration hub",
    "purchase disputes",
    "portfolios",
    "trust and safety",
];
const BRAND_SOCIAL_LINKS = [
    "https://www.vindevs.xyz",
    "https://discord.gg/fdAHV2cGaC",
    "https://twitter.com/vindevss",
];
const BASE_SITE_URL = Configuration.webApp.baseUrl.replace(/\/+$/, "");
const SHELL_ASSET_VERSION = "20261110-spotlight-fast";
/**
 * Pre-paint colour stamp.
 *
 * VinDevs renders one palette, the dark dev-os shell, on every route for every
 * visitor. There is no light theme and no public "commercial surface" any
 * more: both existed only to give signed-out marketing pages a separate cream
 * identity, which meant the same header shipped two different button colours
 * depending on which route you were on, and a page like /guilds painted a dark
 * card inside a cream frame.
 *
 * This stamp exists purely so the browser paints the right canvas before any
 * stylesheet loads. It sets no foreground, so it cannot make anything
 * unreadable.
 */
const COLOR_SCHEME_PREPAINT = `
                    <style id="vindevs-prepaint">
                        html {
                            color-scheme: dark;
                            background: ${BRAND_THEME_COLOR};
                        }
                    </style>
    `;

type SocialImageSpec = {
    url: string;
    alt?: string;
    width?: number;
    height?: number;
};

export type SeoOptions = {
    url?: string;
    siteName?: string;
    title?: string;
    description?: string;
    image?: SocialImageSpec;
    themeColor?: string;
    keywords?: string[];
    twitterHandle?: string;
    language?: string;
    robots?: string;
    type?: string;
    badge?: string;
};

type ResolvedSeo = {
    /**
     * Null when the page did not declare its own URL. A canonical is a claim
     * that THIS page duplicates that URL, so guessing one is worse than
     * omitting it: defaulting to the site root told search engines every
     * uncustomised page was a copy of the homepage, which keeps listing,
     * service and creator pages out of the index entirely.
     */
    url: string | null;
    siteName: string;
    title: string;
    description: string;
    image: Required<SocialImageSpec>;
    themeColor: string;
    keywords: string[];
    twitterHandle?: string;
    language: string;
    robots: string;
    type: string;
    badge?: string;
};


const OG_DIMENSIONS = {
    width: 1200,
    height: 630,
};

const buildOgImageUrl = (title: string, subtitle: string, badge?: string) => {
    const params = new URLSearchParams({
        title,
        subtitle,
    });
    if (badge) params.set("badge", badge);
    return `${BASE_SITE_URL}/api/og?${params.toString()}`;
};

const resolveSeo = (
    baseTitle: string,
    baseDescription: string,
    overrides?: SeoOptions,
): ResolvedSeo => {
    const badge = overrides?.badge;
    const resolved: ResolvedSeo = {
        // Deliberately not defaulted to BASE_SITE_URL, see ResolvedSeo.url.
        url: overrides?.url ?? null,
        siteName: overrides?.siteName ?? BRAND_SITE_NAME,
        title: overrides?.title ?? baseTitle,
        description: overrides?.description ?? baseDescription,
        image: {
            url:
                overrides?.image?.url ??
                buildOgImageUrl(baseTitle, baseDescription, badge),
            alt:
                overrides?.image?.alt ??
                "VinDevs - Unified creative marketplace preview card",
            width: overrides?.image?.width ?? OG_DIMENSIONS.width,
            height: overrides?.image?.height ?? OG_DIMENSIONS.height,
        },
        themeColor: overrides?.themeColor ?? BRAND_THEME_COLOR,
        keywords: overrides?.keywords ?? BRAND_KEYWORDS,
        twitterHandle: overrides?.twitterHandle ?? BRAND_TWITTER_HANDLE,
        language: overrides?.language ?? BRAND_LANGUAGE,
        // Internal consoles answer 200 (not 401) to signed-out requests, so a
        // blanket "index, follow" default published their titles to crawlers.
        // The request path decides; an explicit override still wins.
        robots:
            overrides?.robots ??
            (isInternalSurfacePath(getRequestPath())
                ? INTERNAL_ROBOTS
                : PUBLIC_ROBOTS),
        type: overrides?.type ?? "website",
        badge,
    };

    return resolved;
};

const buildStructuredData = (seo: ResolvedSeo) => ({
    "@context": "https://schema.org",
    "@type": seo.type === "article" ? "Article" : "WebSite",
    name: seo.title,
    url: seo.url ?? BASE_SITE_URL,
    description: seo.description,
    inLanguage: seo.language,
    publisher: {
        "@type": "Organization",
        name: seo.siteName,
        url: BASE_SITE_URL,
    },
    sameAs: BRAND_SOCIAL_LINKS,
    image: {
        "@type": "ImageObject",
        url: seo.image.url,
        width: seo.image.width,
        height: seo.image.height,
    },
    potentialAction:
        seo.type === "article"
            ? undefined
            : {
                  "@type": "SearchAction",
                  target: `${BASE_SITE_URL}/marketplace?search={search_term_string}`,
                  "query-input": "required name=search_term_string",
              },
});

const buildOrganizationSchema = (seo: ResolvedSeo) => ({
    "@context": "https://schema.org",
    "@type": "Organization",
    name: seo.siteName,
    url: BASE_SITE_URL,
    logo: seo.image.url,
    sameAs: BRAND_SOCIAL_LINKS,
});



type RenderOptions = {
    title: string;
    description?: string;
    body: string;
    navActive?: string;
    pageCategory?: PageCategory;
    bodyClassName?: string;
    /**
     * Overrides the body[data-page] value, which is otherwise derived from
     * navActive. Use when a route must inherit another page's component
     * styling (the shortlist reuses the marketplace card rules) without
     * pretending to be that page in the nav.
     */
    pageKey?: string;
    mainContainerClassName?: string;
    /* "app" is for surfaces that carry their own in-page navigation (the
     * workspace OS rail, a deal room tab bar). It keeps the global header -
     * brand, search, notifications, account menu - and drops only the marketing
     * footer, which otherwise repeats top-nav destinations a third time.
     * "immersive" drops the header too; use it only for full-bleed surfaces. */
    chrome?: "default" | "app" | "immersive";
    csrfToken?: string;
    sessionUser?: {
        id?: string;
        username: string;
        discriminator?: string | null;
        avatarUrl?: string | null;
        staffGuilds?: Array<{ id: string; name: string }>;
        staffAccess?: StaffAccessSnapshot | null;
    } & Pick<SessionUserPayload, "organizations" | "activeOrgId">;
    showStaffNav?: boolean;
    staffAccess?: StaffAccessSnapshot | null;
    seo?: SeoOptions;
    /** Raw markup appended inside <head>, for JSON-LD islands on public
     *  service and listing pages. The caller owns escaping: serialize JSON with
     *  serializeJsonForScript, never with escapeHtml. Defaults to empty. */
    headExtra?: string;
    enableReactUx?: boolean;
    experienceFlags?: {
        hypeEnabled?: boolean;
        marketplaceDecoration?: string | null;
        portfolioDecoration?: string | null;
        premiumActive?: boolean;
        premiumExpiresAt?: string | null;
    };
    experienceBalances?: {
        vinyls?: number | null;
        vinTokens?: number | null;
    };
};

const NAV_ICONS = {
    overview: STREAMLINE_ICONS.home,
    marketplace: STREAMLINE_ICONS.marketplace,
    assets: STREAMLINE_ICONS.inventory,
    portfolios: STREAMLINE_ICONS.portfolios,
    guilds: STREAMLINE_ICONS.guilds,
    tickets: STREAMLINE_ICONS.tickets,
    cases: STREAMLINE_ICONS.tickets,
    skills: STREAMLINE_ICONS.skills,
    currency: STREAMLINE_ICONS.currency,
    announcements: STREAMLINE_ICONS.announcements,
    promotions: STREAMLINE_ICONS.promotions,
    admissions: STREAMLINE_ICONS.admissions,
    category: STREAMLINE_ICONS.category,
    staff: STREAMLINE_ICONS.staff,
    settings: STREAMLINE_ICONS.settings,
    profile: UI_ICONS.user,
    events: STREAMLINE_ICONS.events,
    // Semantic, not decorative: Services is a set of packages (grid), Work is
    // a portfolio of delivered projects (folder). The previous play-triangle
    // and bare checkmark read as placeholder glyphs on the commercial nav.
    services: UI_ICONS.grid,
    work: UI_ICONS.folder,
    brief: UI_ICONS.doc,
    protection: STREAMLINE_ICONS.shieldCheck,
    analytics: UI_ICONS.chart,
} as const;
type NavIconKey = keyof typeof NAV_ICONS;

const SECTION_ICONS = {
    general: STREAMLINE_ICONS.general,
    overview: STREAMLINE_ICONS.home,
    marketplace: STREAMLINE_ICONS.marketplace,
    portfolios: STREAMLINE_ICONS.portfolios,
    tickets: STREAMLINE_ICONS.tickets,
    skills: STREAMLINE_ICONS.skills,
    announcements: STREAMLINE_ICONS.announcements,
    promotions: STREAMLINE_ICONS.promotions,
    staff: STREAMLINE_ICONS.staff,
    settings: STREAMLINE_ICONS.settings,
    filters: STREAMLINE_ICONS.filters,
    search: STREAMLINE_ICONS.search,
    events: STREAMLINE_ICONS.events,
    giveaway: STREAMLINE_ICONS.giveaway,
    partners: STREAMLINE_ICONS.partners,
    inventory: STREAMLINE_ICONS.inventory,
    start: STREAMLINE_ICONS.start,
} as const;

const resolveSectionIcon = (id?: string, title?: string) => {
    const raw = `${id ?? ""} ${title ?? ""}`.toLowerCase();
    if (!raw.trim()) return null;
    // Commercial buyer sections carry no decorative icon stamp: this resolver
    // only knows dashboard vocabulary, so "Send the brief" was getting a play
    // button and "How it works" a generic ring, decoration that carried no
    // information (and looked exactly like autogenerated filler).
    if (
        raw.includes("how it works") ||
        raw.includes("package") ||
        raw.includes("protected") ||
        raw.includes("protection") ||
        raw.includes("brief") ||
        raw.includes("network behind") ||
        raw.includes("specialt") ||
        raw.includes("categor") ||
        raw.includes("delivered")
    ) {
        return null;
    }
    if (raw.includes("filter") || raw.includes("search"))
        return SECTION_ICONS.filters;
    if (raw.includes("marketplace") || raw.includes("listing"))
        return SECTION_ICONS.marketplace;
    if (raw.includes("promoted") || raw.includes("promotion"))
        return SECTION_ICONS.promotions;
    if (raw.includes("giveaway")) return SECTION_ICONS.giveaway;
    if (raw.includes("event")) return SECTION_ICONS.events;
    if (raw.includes("portfolio")) return SECTION_ICONS.portfolios;
    if (raw.includes("inventory")) return SECTION_ICONS.inventory;
    if (raw.includes("partner")) return SECTION_ICONS.partners;
    if (raw.includes("ticket") || raw.includes("help"))
        return SECTION_ICONS.tickets;
    if (raw.includes("skill")) return SECTION_ICONS.skills;
    if (raw.includes("announcement")) return SECTION_ICONS.announcements;
    if (raw.includes("staff")) return SECTION_ICONS.staff;
    if (raw.includes("setting")) return SECTION_ICONS.settings;
    if (raw.includes("start") || raw.includes("getting started"))
        return SECTION_ICONS.start;
    if (
        raw.includes("overview") ||
        raw.includes("dashboard") ||
        raw.includes("home")
    ) {
        return SECTION_ICONS.overview;
    }
    return SECTION_ICONS.general;
};

type NavItem = {
    name: string;
    path: string;
    icon?: NavIconKey;
    group?: "primary" | "secondary" | "staff";
    requiresStaff?: boolean;
    requiresAdmin?: boolean;
    requiresSuperuser?: boolean;
    requiresDepartmentLeader?: boolean;
    requiresAnyDepartment?: StaffDepartmentKey[];
    requiresAllDepartments?: StaffDepartmentKey[];
};

// Shared destinations for the global menu, mobile drawer and focus launcher.
const BASE_NAV_ITEMS: NavItem[] = [
    { name: "Home", path: "/", group: "primary", icon: "overview" },
    {
        name: "Marketplace",
        path: "/marketplace",
        group: "primary",
        icon: "marketplace",
    },
    {
        name: "Creators",
        path: "/portfolios",
        group: "primary",
        icon: "portfolios",
    },
    {
        name: "Communities",
        path: "/guilds",
        group: "primary",
        icon: "guilds",
    },
    { name: "Help", path: "/help", group: "secondary", icon: "tickets" },
    {
        name: "Promotions",
        path: "/promoted-games",
        group: "secondary",
        icon: "promotions",
    },
    { name: "Premium", path: "/premium", group: "secondary", icon: "currency" },
    {
        name: "Community Event",
        path: "/community-improvements",
        group: "secondary",
        icon: "announcements",
    },
    {
        name: "Network",
        path: "/network",
        group: "secondary",
        icon: "guilds",
    },
    {
        name: "Join VinDevs",
        path: "/join/vindevs",
        group: "secondary",
        icon: "guilds",
    },
    {
        name: "Staff",
        path: "/staff",
        requiresStaff: true,
        group: "primary",
        icon: "staff",
    },
    {
        name: "Apps",
        path: "/staff/apps",
        requiresStaff: true,
        group: "staff",
        icon: "admissions",
    },
    {
        name: "My Workspace",
        path: "/staff/workspace",
        requiresStaff: true,
        group: "staff",
        icon: "staff",
    },
    {
        name: "Staff Org",
        path: "/staff/org",
        requiresStaff: true,
        group: "staff",
        icon: "category",
    },
    { name: "Skill roles", path: "/skills", group: "secondary", icon: "skills" },
    {
        name: "Announcements",
        path: "/announcements",
        requiresAnyDepartment: ["administration"],
        group: "staff",
        icon: "announcements",
    },
    {
        name: "VinGrowth",
        path: "/staff/vingrowth",
        requiresAnyDepartment: ["administration"],
        group: "staff",
        icon: "overview",
    },
    {
        name: "Activities",
        path: "/activities",
        requiresAnyDepartment: ["community_representatives", "administration"],
        group: "staff",
        icon: "promotions",
    },
    {
        name: "Manage community improvements",
        path: "/staff/community-improvements",
        requiresAnyDepartment: ["community_representatives", "administration"],
        group: "staff",
        icon: "announcements",
    },
    {
        name: "Events",
        path: "/events",
        group: "secondary",
        icon: "events",
    },
    {
        name: "Manage community events",
        path: "/staff/events",
        requiresAnyDepartment: ["community_representatives", "administration"],
        group: "staff",
        icon: "events",
    },
    {
        name: "Admissions",
        path: "/staff/admissions",
        requiresAnyDepartment: ["admissions_evaluators"],
        group: "staff",
        icon: "admissions",
    },
    {
        name: "Class Hosting",
        path: "/staff/classes",
        requiresAnyDepartment: ["class_hosting", "administration"],
        group: "staff",
        icon: "events",
    },
    {
        name: "Staff Applications",
        path: "/staff/applications",
        requiresStaff: true,
        requiresDepartmentLeader: true,
        group: "staff",
        icon: "admissions",
    },
    {
        name: "Documents",
        path: "/documents",
        requiresStaff: true,
        group: "staff",
        icon: "category",
    },
    {
        name: "Ticket Management",
        path: "/staff/tickets",
        requiresAnyDepartment: [
            "moderation",
            "administration",
            "community_representatives",
        ],
        group: "staff",
        icon: "tickets",
    },
    {
        name: "Appeal Queue",
        path: "/staff/appeals",
        group: "staff",
        icon: "tickets",
    },
    {
        name: "Automod",
        path: "/staff/automod",
        requiresAnyDepartment: AUTOMOD_STAFF_DEPARTMENTS,
        group: "staff",
        icon: "protection",
    },
    {
        name: "Asset Review",
        path: "/staff/assets",
        requiresAnyDepartment: [
            "marketplace",
            "admissions_evaluators",
            "scam_investigation",
        ],
        group: "staff",
        icon: "marketplace",
    },
    {
        name: "Robux Requests",
        path: "/staff/cases/robux",
        requiresAnyDepartment: ["marketplace"],
        group: "staff",
        icon: "currency",
    },
    {
        name: "Roblox Automation",
        path: "/staff/roblox-automation",
        requiresSuperuser: true,
        group: "staff",
        icon: "settings",
    },
    {
        // Network application review. `requiresSuperuser` here must stay in
        // step with `{ superuserOnly: true }` on the route itself, a nav
        // entry that is broader than its guard advertises a page that 403s,
        // and one that is narrower hides a page people are meant to use.
        name: "Network Applications",
        path: "/staff/network",
        requiresSuperuser: true,
        group: "staff",
        icon: "guilds",
    },
];

/**
 * Escape a value for interpolation into HTML text or an attribute.
 *
 * Accepts numbers and nullish input because routes kept forking a local copy to
 * widen exactly that, and a security-relevant helper that gets forked per route
 * is one whose rules drift per route.
 */

type HtmlAttributeValue = string | number | boolean | null | undefined;

const buildAttributes = (attributes: Record<string, HtmlAttributeValue>) => {
    const parts: string[] = [];
    for (const [key, rawValue] of Object.entries(attributes)) {
        if (rawValue === undefined || rawValue === null) continue;
        if (rawValue === false) continue;
        if (rawValue === true) {
            parts.push(key);
            continue;
        }
        parts.push(`${key}="${escapeHtml(String(rawValue))}"`);
    }
    return parts.join(" ");
};

type FieldWrapperOptions = {
    id: string;
    label: string;
    required?: boolean;
    hint?: string;
    className?: string;
    control: (hintId?: string) => string;
};

const renderFieldWrapper = ({
    id,
    label,
    required,
    hint,
    className,
    control,
}: FieldWrapperOptions) => {
    const hintId = hint ? `${id}-hint` : undefined;
    const requiredMark = required
        ? '<span class="field-required" aria-hidden="true">*</span>'
        : "";
    const dataRequired = required ? ' data-required="true"' : "";
    const hintMarkup = hint
        ? `<small id="${hintId}">${escapeHtml(hint)}</small>`
        : "";

    return `
            <div class="${className ?? "form-field"}"${dataRequired}>
                <label for="${escapeHtml(id)}">${escapeHtml(label)}${requiredMark}</label>
                ${control(hintId)}
                ${hintMarkup}
            </div>
        `;
};

export type InputFieldOptions = {
    id: string;
    name?: string;
    label: string;
    type?: string;
    placeholder?: string;
    defaultValue?: string;
    required?: boolean;
    hint?: string;
    maxLength?: number;
    autoComplete?: string;
    autoCapitalize?: string;
    pattern?: string;
    inputMode?: string;
    spellcheck?: boolean;
    className?: string;
    attributes?: Record<string, HtmlAttributeValue>;
};

export const renderInputField = ({
    id,
    name,
    label,
    type = "text",
    placeholder,
    defaultValue,
    required,
    hint,
    maxLength,
    autoComplete,
    autoCapitalize,
    pattern,
    inputMode,
    spellcheck,
    className,
    attributes,
}: InputFieldOptions) => {
    const attrBase: Record<string, HtmlAttributeValue> = {
        id,
        name: name ?? id,
        type,
        placeholder,
        value: defaultValue,
        required,
        maxlength: maxLength,
        autocomplete: autoComplete,
        autocapitalize: autoCapitalize,
        pattern,
        inputmode: inputMode,
        spellcheck:
            typeof spellcheck === "boolean" ? String(spellcheck) : undefined,
    };

    const mergedAttrs = {
        ...attrBase,
        ...(attributes ?? {}),
    };

    return renderFieldWrapper({
        id,
        label,
        required,
        hint,
        className,
        control: (hintId) => {
            const attrObject = {
                ...mergedAttrs,
                ...(hintId ? { "aria-describedby": hintId } : {}),
            };
            const attrString = buildAttributes(attrObject);
            return attrString.length ? `<input ${attrString} />` : "<input />";
        },
    });
};

export type TextareaFieldOptions = {
    id: string;
    name?: string;
    label: string;
    placeholder?: string;
    defaultValue?: string;
    rows?: number;
    maxLength?: number;
    required?: boolean;
    hint?: string;
    spellcheck?: boolean;
    className?: string;
    attributes?: Record<string, HtmlAttributeValue>;
};

export const renderTextareaField = ({
    id,
    name,
    label,
    placeholder,
    defaultValue,
    rows = 4,
    maxLength,
    required,
    hint,
    spellcheck,
    className,
    attributes,
}: TextareaFieldOptions) => {
    const attrBase: Record<string, HtmlAttributeValue> = {
        id,
        name: name ?? id,
        placeholder,
        rows,
        required,
        maxlength: maxLength,
        spellcheck:
            typeof spellcheck === "boolean" ? String(spellcheck) : undefined,
    };

    const mergedAttrs = {
        ...attrBase,
        ...(attributes ?? {}),
    };

    return renderFieldWrapper({
        id,
        label,
        required,
        hint,
        className,
        control: (hintId) => {
            const attrObject = {
                ...mergedAttrs,
                ...(hintId ? { "aria-describedby": hintId } : {}),
            };
            const attrString = buildAttributes(attrObject);
            const opening = attrString.length
                ? `<textarea ${attrString}>`
                : "<textarea>";
            const closing = "</textarea>";
            const value = defaultValue ? escapeHtml(defaultValue) : "";
            return `${opening}${value}${closing}`;
        },
    });
};

export type SelectFieldOption = {
    value: string;
    label: string;
    disabled?: boolean;
    selected?: boolean;
};

export type SelectFieldOptions = {
    id: string;
    name?: string;
    label: string;
    options: SelectFieldOption[];
    required?: boolean;
    hint?: string;
    className?: string;
    dataSelectPanel?: boolean;
    attributes?: Record<string, HtmlAttributeValue>;
};

export const renderSelectField = ({
    id,
    name,
    label,
    options,
    required,
    hint,
    className,
    dataSelectPanel,
    attributes,
}: SelectFieldOptions) => {
    const attrBase: Record<string, HtmlAttributeValue> = {
        id,
        name: name ?? id,
        required,
        ...(dataSelectPanel ? { "data-select-panel": "" } : {}),
    };

    const mergedAttrs = {
        ...attrBase,
        ...(attributes ?? {}),
    };

    return renderFieldWrapper({
        id,
        label,
        required,
        hint,
        className,
        control: (hintId) => {
            const attrObject = {
                ...mergedAttrs,
                ...(hintId ? { "aria-describedby": hintId } : {}),
            };
            const attrString = buildAttributes(attrObject);
            const opening = attrString.length
                ? `<select ${attrString}>`
                : "<select>";
            const optionsMarkup = options
                .map((option) => {
                    const optionAttrs = buildAttributes({
                        value: option.value,
                        disabled: option.disabled,
                        selected: option.selected,
                    });
                    const optionOpening = optionAttrs.length
                        ? `<option ${optionAttrs}>`
                        : "<option>";
                    return `${optionOpening}${escapeHtml(option.label)}</option>`;
                })
                .join("");
            return `${opening}${optionsMarkup}</select>`;
        },
    });
};

type ButtonTone = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "lg";

export type ButtonOptions = {
    label: string;
    href?: string;
    tone?: ButtonTone;
    size?: ButtonSize;
    icon?: string | null;
    type?: "button" | "submit" | "reset";
    fullWidth?: boolean;
    newTab?: boolean;
    attributes?: Record<string, HtmlAttributeValue>;
};

export const renderButton = ({
    label,
    href,
    tone = "primary",
    size = "md",
    icon,
    type = "button",
    fullWidth = false,
    newTab = false,
    attributes,
}: ButtonOptions) => {
    const attr = { ...(attributes ?? {}) };
    const baseClasses = ["button", `button-${tone}`, `button-${size}`];
    if (fullWidth) baseClasses.push("button-full");
    if (attr.class) {
        baseClasses.push(String(attr.class));
    }
    attr.class = baseClasses.join(" ");

    let content = escapeHtml(label);
    if (icon) {
        content = `<span class="button-icon">${escapeHtml(icon)}</span><span>${escapeHtml(
            label,
        )}</span>`;
    }

    if (href) {
        attr.href = href;
        attr.role = attr.role ?? "button";
        if (newTab) {
            attr.target = "_blank";
            attr.rel = attr.rel ?? "noopener";
        }
        const attrString = buildAttributes(attr);
        return `<a ${attrString}>${content}</a>`;
    }

    attr.type = type;
    const attrString = buildAttributes(attr);
    return `<button ${attrString}>${content}</button>`;
};

export type HeroOptions = {
    id?: string;
    eyebrow?: string;
    title: string;
    description?: string;
    descriptionHtml?: string;
    supportingContent?: string;
    actions?: string[];
    aside?: string | null;
    align?: "start" | "center";
    tone?: "default" | "surface";
    className?: string;
};

export const renderHero = ({
    id,
    eyebrow,
    title,
    description,
    descriptionHtml,
    supportingContent,
    actions,
    aside,
    align = "start",
    tone = "default",
    className,
}: HeroOptions) => {
    const classes = ["hero", "motion-element"];
    if (aside) classes.push("hero-with-aside");
    if (tone !== "default") classes.push(`hero-${tone}`);
    if (className) classes.push(className);

    const idAttr = id ? ` id="${escapeHtml(id)}"` : "";
    const alignClass = align === "center" ? "hero-align-center" : "";

    const eyebrowMarkup = eyebrow
        ? `<span class="hero-eyebrow">${escapeHtml(eyebrow)}</span>`
        : "";
    const descriptionMarkup =
        descriptionHtml ??
        (description
            ? `<p class="hero-description">${escapeHtml(description)}</p>`
            : "");
    const supportingMarkup = supportingContent
        ? `<div class="hero-supporting">${supportingContent}</div>`
        : "";
    const actionsMarkup =
        actions && actions.length
            ? `<div class="hero-actions">${actions.join("")}</div>`
            : "";
    const asideMarkup = aside
        ? `<aside class="hero-aside">${aside}</aside>`
        : "";

    return `
            <section class="${classes.join(" ")}"${idAttr}>
                <div class="hero-content ${alignClass}">
                    ${eyebrowMarkup}
                    <h1>${escapeHtml(title)}</h1>
                    ${descriptionMarkup ?? ""}
                    ${supportingMarkup}
                    ${actionsMarkup}
                </div>
                ${asideMarkup}
            </section>
        `;
};

export type SectionOptions = {
    id?: string;
    title?: string;
    subtitle?: string;
    body: string;
    actions?: string[];
    tone?: "default" | "surface";
    className?: string;
    icon?: string;
};

export const renderSection = ({
    id,
    title,
    subtitle,
    body,
    actions,
    tone = "default",
    className,
    icon,
}: SectionOptions) => {
    const classes = ["section-block"];
    if (tone !== "default") classes.push(`section-${tone}`);
    if (className) classes.push(className);
    const idAttr = id ? ` id="${escapeHtml(id)}"` : "";
    const resolvedIcon = icon ?? resolveSectionIcon(id, title);
    const iconMarkup = resolvedIcon
        ? `<span class="section-icon" aria-hidden="true">${resolvedIcon}</span>`
        : "";
    const titleMarkup = title
        ? `<h2>${iconMarkup}<span>${escapeHtml(title)}</span></h2>`
        : "";

    const header =
        title || subtitle
            ? `
                    <header class="section-header">
                        ${titleMarkup}
                        ${subtitle ? `<p class="section-lede">${escapeHtml(subtitle)}</p>` : ""}
                    </header>
                `
            : "";

    const actionsMarkup =
        actions && actions.length
            ? `<div class="section-actions">${actions.join("")}</div>`
            : "";

    return `
            <section class="${classes.join(" ")}"${idAttr}>
                ${header}
                <div class="section-body">${body}</div>
                ${actionsMarkup}
            </section>
        `;
};

export type CardOptions = {
    title?: string;
    subtitle?: string;
    body: string;
    footer?: string;
    badges?: string[];
    icon?: string;
    actions?: string[];
    className?: string;
    attributes?: Record<string, HtmlAttributeValue>;
};

export const renderCard = ({
    title,
    subtitle,
    body,
    footer,
    badges,
    icon,
    actions,
    className,
    attributes,
}: CardOptions) => {
    const classes = ["card", "motion-element"];
    if (className) classes.push(className);
    const attrObject = { ...(attributes ?? {}) };
    attrObject.class = attrObject.class
        ? `${attrObject.class} ${classes.join(" ")}`
        : classes.join(" ");

    const headerParts: string[] = [];
    if (title) {
        headerParts.push(`<h3>${escapeHtml(title)}</h3>`);
    }
    if (subtitle) {
        headerParts.push(
            `<p class="card-subtitle">${escapeHtml(subtitle)}</p>`,
        );
    }
    if (badges?.length) {
        headerParts.push(`<div class="card-badges u-row-8">${badges.join("")}</div>`);
    }
    const header =
        headerParts.length || icon
            ? icon
                ? `<header class="card-header card-header--with-icon"><span class="card-icon" aria-hidden="true">${icon}</span><div class="card-header-text">${headerParts.join(
                      "",
                  )}</div></header>`
                : `<header class="card-header">${headerParts.join("")}</header>`
            : "";
    const footerMarkup = footer
        ? `<footer class="card-footer">${footer}</footer>`
        : "";
    const actionsMarkup =
        actions && actions.length
            ? `<div class="card-actions">${actions.join("")}</div>`
            : "";

    const attrString = buildAttributes(attrObject);
    return `
            <article ${attrString}>
                ${header}
                <div class="card-body">${body}</div>
                ${footerMarkup}
                ${actionsMarkup}
            </article>
        `;
};

export const renderCardGrid = (cards: string[], className?: string) => {
    const classes = ["card-grid"];
    if (className) classes.push(className);
    return `<div class="${classes.join(" ")}">${cards.join("")}</div>`;
};

/**
 * Unified skill-role badge. One shape, a per-discipline-family accent colour
 * and icon, used everywhere a skill role surfaces (skills page, portfolios,
 * marketplace, profile). Pass the role key for correct family mapping; label
 * falls back to the provided text when the key is unknown.
 */
export type SkillRoleBadgeOptions = {
    key?: string | null;
    label?: string | null;
    size?: "sm" | "md";
    showIcon?: boolean;
};

export const renderSkillRoleBadge = ({
    key,
    label,
    size = "md",
    showIcon = true,
}: SkillRoleBadgeOptions) => {
    const roleKey = String(key ?? label ?? "").trim();
    const family = getSkillRoleFamily(roleKey);
    const text = String(label ?? roleKey ?? "").trim() || "Skill";
    const familyKey: SkillRoleFamilyKey = family.key;
    const iconMarkup =
        showIcon && family.icon in STREAMLINE_ICONS
            ? `<span class="skill-role-badge__ic" aria-hidden="true">${
                  STREAMLINE_ICONS[family.icon as keyof typeof STREAMLINE_ICONS]
              }</span>`
            : "";
    return `<span class="skill-role-badge skill-role-badge--${size}" data-family="${escapeHtml(
        familyKey,
    )}" style="--role-accent:${escapeHtml(
        family.accent,
    )};" title="${escapeHtml(family.label)}">${iconMarkup}<span class="skill-role-badge__label">${escapeHtml(
        text,
    )}</span></span>`;
};

const globalStyles = `
        :root {
            --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, "Segoe UI", sans-serif;
            --font-display: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", system-ui, "Segoe UI", sans-serif;
            --font-terminal: "Share Tech Mono", "JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
            --font-mono: ui-monospace, "SF Mono", SFMono-Regular, "JetBrains Mono", Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
            --bg-primary: #0b0d11;
            --bg-panel: rgba(255, 255, 255, 0.04);
            --bg-surface: rgba(255, 255, 255, 0.06);
            --bg-glass: rgba(12, 14, 20, 0.78);
            --border-soft: rgba(255, 255, 255, 0.08);
            --border-strong: rgba(255, 255, 255, 0.16);
            --glass-border: rgba(255, 255, 255, 0.12);
            --text-strong: #f7f4ef;
            --text-muted: rgba(247, 244, 239, 0.82);
            --text-subtle: rgba(247, 244, 239, 0.72);
            --accent-primary: #5fe3c5;
            --accent-warning: #f3c061;
            --accent-danger: #ff6b6b;
            --accent-secondary: #e2b67a;
            --button-primary-start: #cfd8e3;
            --button-primary-end: #cfd8e3;
            --button-primary-hover: #bcc7d5;
            --button-primary-ink: #0b1016;
            --button-primary-border: rgba(226, 238, 254, 0.58);
            --button-primary-shadow: none;
            --button-primary-shadow-hover: none;
            /* Mirror of --focus-ring in public/ux/shell/design-system.css. These
               styles are only emitted by the OG image route, which renders with
               no shared stylesheet, so the ring needs a literal here, the
               computed value of the derived token on the dark OS canvas. */
            --focus-ring: #75a9fe;
            --button-focus-ring: var(--focus-ring);
            --button-secondary-bg-a: rgba(255, 255, 255, 0.16);
            --button-secondary-bg-b: rgba(255, 255, 255, 0.08);
            --button-secondary-border: rgba(255, 255, 255, 0.28);
            --button-secondary-shadow: 0 10px 24px rgba(18, 20, 32, 0.28);
            --brand-mark-url: url("/assets/brand/mark.svg");
            --hype-primary-rgb: 95, 227, 197;
            --hype-secondary-rgb: 226, 182, 122;
            --hype-ambient: #0a0c10;
            --nav-blur: rgba(8, 10, 16, 0.72);
            --bg-gradient: #0a0c10;
            --bg-pattern:
                radial-gradient(820px 520px at 82% -12%, rgba(255, 255, 255, 0.08), transparent 60%),
                radial-gradient(640px 520px at 12% 22%, rgba(95, 227, 197, 0.12), transparent 65%),
                repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.03) 0, rgba(255, 255, 255, 0.03) 1px, transparent 1px, transparent 72px),
                repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.02) 0, rgba(255, 255, 255, 0.02) 1px, transparent 1px, transparent 72px);
            --bg-pattern-size: 100% 100%, 100% 100%, 240px 240px, 240px 240px;
            --bg-pattern-size-mobile: 100% 100%, 100% 100%, 180px 180px, 180px 180px;
            --shadow-soft: 0 20px 60px rgba(4, 6, 12, 0.45);
            --shadow-strong: 0 40px 90px rgba(4, 6, 12, 0.6);
            --radius-xl: 24px;
            --radius-lg: 20px;
            --radius-md: 16px;
            --radius-sm: 12px;
            --button-radius-pill: 999px;
            --glass-blur: 24px;
            --nav-height: clamp(56px, 8vh, 64px);
            --nav-pill-radius: 16px;
            --nav-item-padding: clamp(8px, 1vw, 11px) clamp(13px, 1.7vw, 17px);
            --nav-item-font-size: clamp(0.86rem, 1.12vw, 0.96rem);
            --nav-item-padding-compact: 8px 11px;
            --nav-item-font-size-compact: 0.86rem;
            --nav-surface: rgba(12, 14, 20, 0.78);
            --nav-surface-soft: rgba(255, 255, 255, 0.04);
            --nav-border: rgba(255, 255, 255, 0.12);
            --immersive-nav-primary-rgb: 95, 227, 197;
            --immersive-nav-secondary-rgb: 126, 166, 255;
            --immersive-nav-ink-rgb: 247, 244, 239;
            --immersive-nav-shadow-rgb: 8, 10, 16;
            --layer-popover: 7600;
            --layer-modal: 8200;
            /* Mirror of the motion ladder in public/ux/shell/design-system.css.
               These styles are only emitted by the OG image route, which renders
               without that stylesheet, so the values have to live here too, they
               MUST stay byte-identical to it. There is no --motion-ease-overshoot:
               neither of its two old definitions actually overshot, so its callers
               use --motion-ease-decelerate. */
            --motion-duration-short: 120ms;
            --motion-duration-medium: 180ms;
            --motion-duration-long: 260ms;
            --motion-ease-standard: cubic-bezier(0.2, 0, 0, 1);
            --motion-ease-decelerate: cubic-bezier(0.16, 1, 0.3, 1);
            --text-size-xs: clamp(0.78rem, 0.74rem + 0.16vw, 0.88rem);
            --text-size-sm: clamp(0.88rem, 0.84rem + 0.18vw, 0.98rem);
            --text-size-base: clamp(0.97rem, 0.95rem + 0.16vw, 1.04rem);
            --surface-padding: clamp(24px, 2.2vw, 32px);
            --surface-gap: clamp(18px, 1.7vw, 24px);
            --glow-a: rgba(255, 255, 255, 0.16);
            --glow-b: rgba(212, 218, 230, 0.14);
            --workspace-top-glow: rgba(214, 224, 239, 0.24);
            --cursor-x: 50vw;
            --cursor-y: 28vh;
        }
        select.select-panel-native {
            position: absolute !important;
            width: 0 !important;
            height: 0 !important;
            min-width: 0 !important;
            opacity: 0 !important;
            pointer-events: none !important;
        }
        .app-shell {
            position: relative;
            min-height: 100vh;
            isolation: isolate;
            z-index: 1;
            /* Keep fixed nav anchored to the viewport (filter creates a fixed containing block). */
            filter: none;
            --glow-a: rgba(255, 255, 255, 0.16);
            --glow-b: rgba(212, 218, 230, 0.14);
            --workspace-top-glow: rgba(214, 224, 239, 0.24);
        }
        .app-shell[data-category="marketplace"] {
            --glow-a: rgba(179, 245, 207, 0.24);
            --glow-b: rgba(114, 220, 163, 0.2);
            --workspace-top-glow: rgba(143, 236, 181, 0.28);
            --button-primary-start: #8be8b8;
            --button-primary-end: #59cb94;
            --button-primary-ink: #072013;
            --button-primary-border: rgba(170, 250, 209, 0.62);
            --button-primary-shadow: 0 18px 38px rgba(21, 86, 53, 0.42);
            --button-primary-shadow-hover: 0 24px 46px rgba(18, 95, 56, 0.5);
            --button-focus-ring: var(--focus-ring);
        }
        .app-shell[data-category="promotions"] {
            --glow-a: rgba(255, 232, 144, 0.28);
            --glow-b: rgba(245, 188, 72, 0.2);
            --workspace-top-glow: rgba(255, 223, 132, 0.3);
            --button-primary-start: #ffd978;
            --button-primary-end: #f3b549;
            --button-primary-ink: #2c1d05;
            --button-primary-border: rgba(255, 227, 150, 0.64);
            --button-primary-shadow: 0 18px 38px rgba(130, 89, 18, 0.42);
            --button-primary-shadow-hover: 0 24px 46px rgba(138, 93, 18, 0.5);
            --button-focus-ring: var(--focus-ring);
        }
        .app-shell[data-category="profile"] {
            --glow-a: rgba(167, 202, 255, 0.24);
            --glow-b: rgba(110, 158, 245, 0.2);
            --workspace-top-glow: rgba(170, 206, 255, 0.28);
            --button-primary-start: #a9c8ff;
            --button-primary-end: #7ea7ef;
            --button-primary-ink: #06172f;
            --button-primary-border: rgba(188, 215, 255, 0.62);
            --button-primary-shadow: 0 18px 38px rgba(36, 67, 125, 0.42);
            --button-primary-shadow-hover: 0 24px 46px rgba(36, 74, 143, 0.5);
            --button-focus-ring: var(--focus-ring);
        }
        .app-shell[data-category="reports"] {
            --glow-a: rgba(255, 142, 142, 0.24);
            --glow-b: rgba(224, 72, 72, 0.2);
            --workspace-top-glow: rgba(255, 145, 145, 0.28);
            --button-primary-start: #ff9b9b;
            --button-primary-end: #ef6464;
            --button-primary-ink: #3a0909;
            --button-primary-border: rgba(255, 179, 179, 0.64);
            --button-primary-shadow: 0 18px 38px rgba(124, 28, 28, 0.42);
            --button-primary-shadow-hover: 0 24px 46px rgba(138, 26, 26, 0.5);
            --button-focus-ring: var(--focus-ring);
        }
        .app-shell[data-category="neutral"] {
            --glow-a: rgba(255, 255, 255, 0.16);
            --glow-b: rgba(212, 218, 230, 0.14);
            --workspace-top-glow: rgba(214, 224, 239, 0.24);
        }
        .category-glow,
        .global-overlay {
            position: fixed;
            inset: 0;
            pointer-events: none;
            z-index: -1;
        }
        .category-glow {
            background:
                radial-gradient(
                    56rem 56rem at 15% 12%,
                    var(--glow-a) 0%,
                    rgba(11, 13, 17, 0) 72%
                ),
                radial-gradient(
                    64rem 64rem at 85% 86%,
                    var(--glow-b) 0%,
                    rgba(11, 13, 17, 0) 74%
                );
            opacity: 0.56;
            transform: translateZ(0);
        }
        .global-overlay {
            background:
                linear-gradient(
                    180deg,
                    rgba(255, 255, 255, 0.14) 0%,
                    rgba(255, 255, 255, 0.07) 24%,
                    rgba(255, 255, 255, 0.02) 56%,
                    rgba(255, 255, 255, 0) 100%
                ),
                radial-gradient(
                    130% 110% at 50% -18%,
                    var(--workspace-top-glow) 0%,
                    rgba(11, 13, 17, 0) 68%
                );
            opacity: 0.68;
        }
        /* Product UI correction layer. This intentionally sits after the
           legacy theme blocks so common surfaces use one restrained vocabulary. */
        :root {
            --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, "Segoe UI", sans-serif;
            --font-display: var(--font-sans);
            --bg-primary: #0d1014;
            --bg-panel: rgba(18, 22, 28, 0.78);
            --bg-surface: rgba(24, 29, 36, 0.88);
            --bg-glass: rgba(18, 22, 28, 0.92);
            --border-soft: rgba(194, 205, 220, 0.13);
            --border-strong: rgba(194, 205, 220, 0.24);
            --text-strong: #f2f5f8;
            --text-muted: rgba(226, 232, 240, 0.78);
            --text-subtle: rgba(226, 232, 240, 0.62);
            --accent-primary: #66d7bd;
            --accent-secondary: #aeb8c6;
            --button-primary-start: #dbe7ee;
            --button-primary-end: #b8c7d3;
            --button-primary-ink: #111820;
            --button-secondary-bg-a: rgba(226, 232, 240, 0.1);
            --button-secondary-bg-b: rgba(226, 232, 240, 0.05);
            --button-secondary-border: rgba(194, 205, 220, 0.22);
            --button-radius-pill: 10px;
            --radius-xl: 16px;
            --radius-lg: 12px;
            --radius-md: 10px;
            --radius-sm: 8px;
            --nav-height: 60px;
            --nav-pill-radius: 12px;
            --nav-item-padding: 8px 12px;
            --nav-item-font-size: 0.9rem;
            --text-size-xs: 0.78rem;
            --text-size-sm: 0.9rem;
            --text-size-base: 0.98rem;
            --surface-padding: 22px;
            --surface-gap: 18px;
            --shadow-soft: 0 14px 36px rgba(2, 6, 12, 0.28);
            --shadow-strong: 0 22px 52px rgba(2, 6, 12, 0.34);
        }
        html {
            scroll-behavior: smooth;
        }
        body,
        .app-shell {
            min-height: 100dvh;
        }
        body::after {
            opacity: 0.28;
        }
        h1, h2, h3, h4 {
            letter-spacing: 0;
            text-wrap: balance;
        }
        h1 {
            font-size: 2.65rem;
            line-height: 1.08;
        }
        h2 {
            font-size: 1.75rem;
            line-height: 1.22;
        }
        h3 {
            font-size: 1.22rem;
            line-height: 1.28;
        }
        p,
        .hero-description,
        .section-lede,
        .card-subtitle {
            text-wrap: pretty;
        }
        :is(a, button, input, select, textarea, summary, [tabindex]):focus-visible {
            outline: 2px solid var(--focus-ring);
            outline-offset: 2px;
        }
        header .container,
        header[data-nav-mode="float"] .container,
        header[data-nav-mode="left"] .container,
        header[data-nav-mode="right"] .container,
        .nav-shell,
        .hero-aside,
        .panel,
        .card,
        .section-block,
        .staff-panel,
        .onboarding-guide {
            backdrop-filter: none;
        }
        .category-glow,
        .global-overlay {
            opacity: 0.32;
        }
        .hero {
            margin-bottom: 48px;
        }
        .hero h1 {
            font-size: 2.65rem;
            letter-spacing: 0;
        }
        .hero-eyebrow,
        .balance-label,
        .panel-stat span,
        .staff-panel__badge,
        .center-chip,
        .page-menu a {
            letter-spacing: 0.06em;
        }
        .panel,
        .card,
        .section-block {
            background: var(--bg-panel);
            border-color: var(--border-soft);
            box-shadow: var(--shadow-soft);
        }
        .panel:hover,
        .card:hover,
        .section-block:hover {
            transform: none;
            border-color: var(--border-strong);
            box-shadow: 0 16px 40px rgba(2, 6, 12, 0.3);
        }
        .card-grid {
            grid-auto-rows: auto;
        }
        .card-actions {
            margin-top: auto;
        }
        .promo-card {
            border-left: 1px solid var(--border-soft);
            box-shadow:
                inset 0 0 0 1px color-mix(in srgb, var(--promo-accent) 24%, transparent),
                var(--shadow-soft);
        }
        .button,
        .apply-button,
        .search-button,
        .ghost-button,
        button,
        input[type="button"],
        input[type="submit"],
        input[type="reset"],
        .btn {
            border-radius: var(--button-radius-pill);
            min-height: 38px;
            box-shadow: none;
            transition:
                transform var(--motion-duration-short) var(--motion-ease-decelerate),
                background var(--motion-duration-short) var(--motion-ease-standard),
                border-color var(--motion-duration-short) var(--motion-ease-standard),
                color var(--motion-duration-short) var(--motion-ease-standard),
                box-shadow var(--motion-duration-short) var(--motion-ease-standard);
        }
        .button:hover,
        .apply-button:hover,
        .search-button:hover,
        .ghost-button:hover,
        button:hover,
        input[type="button"]:hover,
        input[type="submit"]:hover,
        input[type="reset"]:hover,
        .btn:hover {
            transform: translateY(-1px);
            box-shadow: 0 10px 24px rgba(2, 6, 12, 0.28);
        }
        .button:active,
        .apply-button:active,
        .search-button:active,
        .ghost-button:active,
        button:active,
        input[type="button"]:active,
        input[type="submit"]:active,
        input[type="reset"]:active,
        .btn:active {
            transform: translateY(1px);
            box-shadow: none;
        }
        input:not([type="checkbox"]):not([type="radio"]),
        textarea,
        select,
        .form-field input,
        .form-field textarea,
        .form-field select {
            border-radius: 10px;
            background: rgba(12, 16, 22, 0.72);
            border-color: rgba(194, 205, 220, 0.18);
            color: var(--text-strong);
            font-size: 0.96rem;
        }
        input:not([type="checkbox"]):not([type="radio"]):focus,
        textarea:focus,
        select:focus {
            transform: none;
            border-color: rgba(102, 215, 189, 0.58);
            box-shadow: 0 0 0 3px rgba(102, 215, 189, 0.16);
        }
        table {
            font-variant-numeric: tabular-nums;
        }
        th, td {
            padding: 11px 14px;
            font-size: 0.9rem;
        }
        table thead {
            background: rgba(226, 232, 240, 0.06);
        }
        .loading-core {
            width: min(440px, calc(100vw - 32px));
        }
        .loading-title,
        .loading-tip {
            display: block;
        }
        .loading-title {
            max-width: 26ch;
        }
        .loading-tip {
            max-width: 52ch;
        }
        .staff-panel {
            background: rgba(14, 18, 24, 0.94);
            max-height: calc(100dvh - var(--nav-height) - 32px);
        }
        .staff-panel::before {
            opacity: 0.25;
            background: radial-gradient(560px 320px at 14% 0%, rgba(102, 215, 189, 0.16), transparent 64%);
        }
        .staff-panel--fullscreen {
            z-index: var(--layer-modal);
        }
        .center-tab,
        .mini-tab,
        .panel-control {
            border-radius: 10px;
        }
        .center-tab.is-active,
        .center-tab:hover,
        .mini-tab.is-active,
        .mini-tab:hover {
            background: rgba(102, 215, 189, 0.14);
            border-color: rgba(102, 215, 189, 0.36);
        }
        .application-deny-panel {
            display: grid;
            gap: 10px;
            margin-top: 12px;
            padding: 14px;
            border-radius: 12px;
            border: 1px solid rgba(194, 205, 220, 0.16);
            background: rgba(12, 16, 22, 0.62);
        }
        .application-deny-panel[hidden] {
            display: none;
        }
        .application-deny-panel textarea {
            min-height: 92px;
        }
        .application-deny-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            justify-content: flex-end;
        }
        .staff-inline-toast {
            margin: 10px 0 0;
            padding: 10px 12px;
            border-radius: 10px;
            border: 1px solid rgba(255, 107, 107, 0.28);
            background: rgba(255, 107, 107, 0.1);
            color: #ffd1d1;
            font-size: 0.9rem;
        }
        .staff-loading-skeleton {
            display: grid;
            gap: 10px;
        }
        .staff-loading-skeleton span {
            height: 48px;
            border-radius: 12px;
            background: linear-gradient(
                90deg,
                rgba(226, 232, 240, 0.06),
                rgba(226, 232, 240, 0.14),
                rgba(226, 232, 240, 0.06)
            );
            background-size: 220% 100%;
            animation: skeletonSweep 1.4s var(--motion-ease-standard) infinite;
        }
        @keyframes skeletonSweep {
            from { background-position: 180% 0; }
            to { background-position: -80% 0; }
        }
        @media (max-width: 760px) {
            h1,
            .hero h1 {
                font-size: 2rem;
            }
            h2 {
                font-size: 1.45rem;
            }
            .hero {
                margin-bottom: 34px;
            }
            .staff-panel,
            .panel,
            .card,
            .section-block {
                border-radius: 12px;
            }
        }
        @media (max-width: 640px) {
            .category-glow {
                opacity: 0.48;
            }
            .global-overlay {
                opacity: 0.48;
            }
        }
        .app-shell {
            opacity: 1;
            transform: translateY(0);
            transition:
                opacity var(--motion-duration-medium) var(--motion-ease-standard),
                transform var(--motion-duration-medium) var(--motion-ease-decelerate);
        }
        .app-shell[data-app-ready="false"] {
            opacity: 1;
            transform: translateY(0);
            pointer-events: none;
        }
        .app-shell[data-app-ready="true"] {
            opacity: 1;
            transform: translateY(0);
            pointer-events: auto;
        }
        .app-loading {
            position: fixed;
            inset: 0;
            background: rgba(7, 9, 13, 0.9);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 200;
            pointer-events: none;
            opacity: 1;
            visibility: visible;
            transition:
                opacity var(--motion-duration-medium) var(--motion-ease-standard),
                visibility 0s linear 0s;
        }
        .app-loading[data-hidden="true"] {
            opacity: 0;
            visibility: hidden;
            pointer-events: none;
            transition:
                opacity var(--motion-duration-medium) var(--motion-ease-standard),
                visibility 0s linear var(--motion-duration-medium);
        }
        .onboarding-guide {
            position: fixed;
            right: clamp(16px, 3vw, 28px);
            bottom: clamp(16px, 3vw, 28px);
            max-width: 320px;
            padding: 18px;
            border-radius: var(--radius-lg);
            border: 1px solid var(--border-soft);
            background: var(--bg-glass);
            box-shadow: var(--shadow-soft);
            backdrop-filter: blur(18px) saturate(150%);
            z-index: 8200;
            opacity: 0;
            transform: translateY(16px) scale(0.98);
            pointer-events: none;
            transition:
                opacity var(--motion-duration-medium) var(--motion-ease-decelerate),
                transform var(--motion-duration-medium) var(--motion-ease-decelerate);
        }
        .onboarding-guide[data-active="true"] {
            opacity: 1;
            transform: translateY(0) scale(1);
            pointer-events: auto;
        }
        .onboarding-guide h3 {
            margin: 0 0 6px;
            font-size: 1.1rem;
        }
        .onboarding-guide p {
            margin: 0 0 12px;
            color: var(--text-muted);
            font-size: 0.95rem;
        }
        .onboarding-guide ol {
            margin: 0 0 12px;
            padding-left: 18px;
            display: flex;
            flex-direction: column;
            gap: 6px;
            color: var(--text-muted);
            font-size: 0.92rem;
        }
        .onboarding-actions {
            display: flex;
            gap: 8px;
            flex-wrap: wrap;
        }
        @media (max-width: 720px) {
            .onboarding-guide {
                left: 12px;
                right: 12px;
                max-width: none;
            }
        }
        .loading-core {
            display: grid;
            grid-template-columns: 34px minmax(0, 1fr);
            align-items: center;
            gap: 12px;
            width: min(440px, calc(100vw - 32px));
            padding: 15px 17px;
            border-radius: 12px;
            border: 1px solid rgba(194, 205, 220, 0.16);
            background: rgba(12, 16, 22, 0.96);
            box-shadow: 0 18px 46px rgba(2, 6, 12, 0.34);
            color: var(--text-strong);
        }
        .loading-spinner {
            position: relative;
            width: 34px;
            height: 34px;
            border-radius: 12px;
            border: 1px solid rgba(95, 227, 197, 0.28);
            background: rgba(95, 227, 197, 0.08);
            overflow: hidden;
        }
        .loading-spinner::before {
            content: "";
            position: absolute;
            inset: 8px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 2px solid rgba(247, 244, 239, 0.18);
            border-top-color: var(--accent-primary);
            animation: spin 900ms linear infinite;
        }
        .loading-copy {
            display: grid;
            gap: 4px;
            min-width: 0;
        }
        .loading-title {
            font-size: 0.95rem;
            font-weight: 700;
            letter-spacing: 0;
            line-height: 1.25;
        }
        .loading-tip {
            color: rgba(247, 244, 239, 0.72);
            font-size: 0.86rem;
            line-height: 1.42;
        }
        @keyframes spin {
            to {
                transform: rotate(360deg);
            }
        }
        @media (prefers-reduced-motion: reduce) {
            .loading-spinner::before {
                animation: none;
            }
        }
        * {
            box-sizing: border-box;
        }
        * {
            scrollbar-width: thin;
            scrollbar-color:
                rgba(var(--theme-accent-rgb, 95, 227, 197), 0.66)
                rgba(255, 255, 255, 0.08);
        }
        *::-webkit-scrollbar {
            width: 9px;
            height: 9px;
        }
        *::-webkit-scrollbar-track {
            background: rgba(255, 255, 255, 0.06);
            border-radius: var(--ds-radius-sm, 3px);
        }
        *::-webkit-scrollbar-thumb {
            border-radius: var(--ds-radius-sm, 3px);
            background:
                linear-gradient(
                    180deg,
                    rgba(var(--theme-accent-rgb, 95, 227, 197), 0.82),
                    rgba(126, 166, 255, 0.66)
                );
            border: 2px solid rgba(8, 10, 16, 0.58);
            background-clip: padding-box;
            min-height: 36px;
        }
        *::-webkit-scrollbar-thumb:hover {
            background:
                linear-gradient(
                    180deg,
                    rgba(var(--theme-accent-rgb, 95, 227, 197), 0.94),
                    rgba(126, 166, 255, 0.8)
                );
        }
        *::-webkit-scrollbar-corner {
            background: transparent;
        }
        html, body {
            margin: 0;
            font-family: var(--font-sans);
            color: var(--text-strong);
            line-height: 1.65;
        }
        html {
            min-height: 100%;
            background: var(--bg-primary);
        }
        body {
            min-height: 100vh;
            position: relative;
            background: transparent;
            overflow-x: hidden;
            isolation: isolate;
        }
        body[data-modal-open="true"] {
            overflow: hidden;
        }
        body::before {
            content: "";
            position: fixed;
            inset: 0;
            background: var(--bg-gradient);
            background-repeat: no-repeat;
            background-size: 160% 160%;
            background-position: 50% -18vh;
            pointer-events: none;
            z-index: -1;
            transform: translateZ(0);
        }
        body::after {
            content: "";
            position: fixed;
            inset: 0;
            pointer-events: none;
            background-image: var(--bg-pattern);
            background-size: var(--bg-pattern-size);
            opacity: 0.5;
            z-index: 0;
        }
        @media (max-width: 640px) {
            body {
                min-height: 100vh;
            }
            body::before {
                background-size: 220% 220%;
                background-position: 50% -22vh;
            }
            body::after {
                background-size: var(--bg-pattern-size-mobile);
                opacity: 0.55;
            }
        }
        a {
            color: inherit;
            text-decoration: none;
        }
        header[data-nav-mode] {
            border: none;
            background: transparent;
            backdrop-filter: none;
            position: sticky;
            top: 0;
            z-index: 20;
            pointer-events: none;
            transition:
                opacity var(--motion-duration-medium) var(--motion-ease-standard),
                transform var(--motion-duration-medium) var(--motion-ease-standard);
        }
        header[data-nav-mode][data-nav-hidden="true"] {
            opacity: 0;
        }
        header[data-nav-mode][data-nav-hidden="true"] .container {
            pointer-events: none;
        }
        .nav-reveal {
            position: fixed;
            z-index: 19;
            opacity: 0;
            background: transparent;
            pointer-events: none;
        }
        .nav-reveal[data-active="true"] {
            pointer-events: auto;
        }
        header .container {
            pointer-events: auto;
            background: linear-gradient(135deg, rgba(12, 14, 20, 0.94), rgba(12, 14, 20, 0.72));
            border: 1px solid var(--nav-border);
            border-radius: var(--radius-xl);
            backdrop-filter: blur(20px) saturate(140%);
            box-shadow: var(--shadow-strong);
            transition:
                box-shadow 240ms var(--motion-ease-standard),
                border-color 240ms var(--motion-ease-standard);
            padding: 10px 22px;
            margin-top: 12px;
            max-width: 1360px;
        }
        header[data-nav-dock-preview="left"] .container,
        header[data-nav-dock-preview="right"] .container {
            border-color: rgba(95, 227, 197, 0.55);
            box-shadow:
                0 18px 42px rgba(6, 16, 24, 0.55),
                0 0 0 1px rgba(95, 227, 197, 0.35);
        }
        .container {
            max-width: 1120px;
            margin: 0 auto;
            padding: 0 24px;
            width: 100%;
        }
        body[data-page="marketplace"] main > .container {
            max-width: 1400px;
        }
        body[data-page="marketplace"] {
            --bg-gradient: #10151a;
            --bg-pattern:
                linear-gradient(rgba(255, 255, 255, 0.035) 1px, transparent 1px),
                linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
            --bg-pattern-size: 92px 92px, 92px 92px;
            --bg-pattern-size-mobile: 72px 72px, 72px 72px;
        }
        body[data-page="marketplace"] main::before {
            background: linear-gradient(180deg, rgba(255, 255, 255, 0.055), rgba(255, 255, 255, 0));
            opacity: 0.28;
        }
        #site-nav {
            display: flex;
            align-items: center;
            gap: 14px;
            padding: 14px 0;
            min-height: var(--nav-height);
            position: relative;
        }
        .nav-brand {
            display: flex;
            align-items: center;
            gap: 12px;
            padding: 6px 0;
        }
        .nav-brand a {
            font-family: var(--font-display);
            font-weight: 700;
            font-size: 0.82rem;
            letter-spacing: 0.14em;
            text-transform: uppercase;
            display: inline-flex;
            align-items: center;
            gap: 10px;
            color: #f7f4ef;
        }
        .nav-brand a .brand-mark {
            order: -1;
        }
        .brand-mark {
            width: 28px;
            height: 62px;
            border-radius: 0;
            background-image: var(--brand-mark-url);
            background-size: contain;
            background-repeat: no-repeat;
            background-position: center;
            flex: 0 0 auto;
        }
        .nav-tagline {
            font-size: var(--text-size-xs);
            letter-spacing: 0.16em;
            color: var(--text-subtle);
            text-transform: uppercase;
        }
    .nav-shell {
        flex: 1;
        display: flex;
        align-items: center;
        gap: 12px;
        flex-wrap: wrap;
        row-gap: 12px;
        justify-content: space-between;
        min-width: 0;
    }
    .nav-track {
        display: flex;
        align-items: stretch;
        gap: 12px;
        flex-direction: column;
        flex-wrap: nowrap;
        flex: 1 1 360px;
        min-width: 0;
    }
    .nav-links {
        list-style: none;
        display: flex;
        gap: 6px;
        padding: 6px;
        margin: 0;
        align-items: center;
        justify-content: flex-start;
        border-radius: var(--nav-pill-radius);
        background: var(--nav-surface-soft);
        border: 1px solid var(--border-soft);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
        flex: 1 1 auto;
        min-width: 0;
        max-width: 100%;
        flex-wrap: wrap;
        width: 100%;
    }
        header[data-nav-mode="left"] .nav-links,
        header[data-nav-mode="right"] .nav-links {
            flex-basis: 100%;
        }
        .nav-links-primary {
            background: linear-gradient(135deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0.02));
        }
        .nav-links-secondary {
            background: rgba(255, 255, 255, 0.02);
            border-style: solid;
            border-color: rgba(255, 255, 255, 0.1);
        }
        .nav-links li {
            display: inline-flex;
            flex: 0 1 auto;
            min-width: 0;
            max-width: 100%;
        }
        .nav-links a {
            position: relative;
            display: inline-flex;
            align-items: center;
            gap: 6px;
            min-height: 36px;
            justify-content: center;
            padding: var(--nav-item-padding);
            border-radius: 12px;
            font-size: var(--nav-item-font-size);
            font-weight: 600;
            line-height: 1.1;
            letter-spacing: 0.01em;
            color: var(--text-muted);
            border: 1px solid transparent;
            background: transparent;
            white-space: nowrap;
            min-width: 0;
            max-width: 100%;
            overflow: hidden;
            flex: 0 0 auto;
            transition:
                color var(--motion-duration-short) var(--motion-ease-standard),
                background var(--motion-duration-short) var(--motion-ease-standard),
                box-shadow var(--motion-duration-medium) var(--motion-ease-standard),
                border-color var(--motion-duration-short) var(--motion-ease-standard),
                opacity var(--motion-duration-short) var(--motion-ease-standard);
        }
        .nav-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 18px;
            height: 18px;
            opacity: 0.78;
            transition: opacity var(--motion-duration-short) var(--motion-ease-standard);
        }
        .nav-icon svg {
            width: 18px;
            height: 18px;
            display: block;
        }
        .nav-links a span:last-child {
            display: block;
            overflow: hidden;
            text-overflow: ellipsis;
            min-width: 0;
            max-width: 100%;
            overflow-wrap: anywhere;
            word-break: break-word;
        }
        .nav-links a::after {
            content: "";
            position: absolute;
            left: 12px;
            right: 12px;
            bottom: 6px;
            height: 2px;
            border-radius: var(--ds-radius-sm, 3px);
            background: linear-gradient(90deg, rgba(95, 227, 197, 0.9), rgba(226, 182, 122, 0.9));
            opacity: 0;
            transform: scaleX(0.35);
            transform-origin: center;
            transition:
                opacity var(--motion-duration-short) var(--motion-ease-standard),
                transform var(--motion-duration-short) var(--motion-ease-standard);
        }
        .nav-links a.active {
            background: rgba(255, 255, 255, 0.12);
            color: #f7f4ef;
            border-color: rgba(95, 227, 197, 0.4);
            box-shadow: 0 12px 26px rgba(9, 12, 26, 0.32);
        }
        .nav-links a:hover,
        .nav-links a:focus-visible {
            background: rgba(255, 255, 255, 0.1);
            color: #ffffff;
            box-shadow: 0 10px 22px rgba(9, 12, 26, 0.25);
            border-color: rgba(255, 255, 255, 0.16);
        }
        .nav-links a:focus-visible {
            outline: none;
        }
        .nav-links a:active {
            filter: brightness(1.05);
            box-shadow: 0 8px 18px rgba(9, 12, 26, 0.22);
        }
        .nav-links a.active::after,
        .nav-links a:hover::after,
        .nav-links a:focus-visible::after {
            opacity: 1;
            transform: scaleX(1);
        }
        .nav-links a.active .nav-icon,
        .nav-links a:hover .nav-icon,
        .nav-links a:focus-visible .nav-icon {
            opacity: 1;
        }
    .nav-account {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
    }
    .nav-quick {
        display: inline-flex;
        align-items: center;
        gap: 6px;
    }
    .nav-quick-link {
        width: 34px;
        height: 34px;
        border-radius: 12px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.06);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--text-strong);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
        transition:
            transform var(--motion-duration-short) var(--motion-ease-standard),
            border-color var(--motion-duration-short) var(--motion-ease-standard),
            background var(--motion-duration-short) var(--motion-ease-standard);
    }
    button.nav-quick-link {
        cursor: pointer;
        padding: 0;
        font: inherit;
        appearance: none;
        -webkit-appearance: none;
    }
    .nav-quick-link:hover,
    .nav-quick-link:focus-visible {
        transform: translateY(-1px);
        border-color: rgba(255, 255, 255, 0.22);
        background: rgba(255, 255, 255, 0.1);
    }
    .nav-quick-link svg {
        width: 16px;
        height: 16px;
        display: block;
    }
    .nav-auth-link {
        min-height: 36px;
        padding: 0 13px;
        border-radius: 12px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.045);
        color: rgba(242, 242, 242, 0.88);
        font-size: 0.82rem;
        font-weight: 700;
        line-height: 1;
        text-decoration: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition:
            transform var(--motion-duration-short) var(--motion-ease-standard),
            border-color var(--motion-duration-short) var(--motion-ease-standard),
            background var(--motion-duration-short) var(--motion-ease-standard);
    }
    .nav-auth-link:hover,
    .nav-auth-link:focus-visible {
        transform: translateY(-1px);
        border-color: rgba(255, 255, 255, 0.22);
        background: rgba(255, 255, 255, 0.09);
    }
    .nav-star-glyph {
        display: block;
        font-size: 17px;
        line-height: 1;
        color: var(--text-strong);
        text-shadow: 0 0 10px rgba(var(--theme-accent-rgb, 95, 227, 197), 0.45);
    }
    .nav-balance {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px;
        border-radius: var(--ds-radius-sm, 3px);
        border: 1px solid var(--border-soft);
        background: rgba(255, 255, 255, 0.04);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
        transition: box-shadow var(--motion-duration-medium) var(--motion-ease-standard);
    }
    .nav-balance.purchase-flash {
        animation: balanceFlash 680ms var(--motion-ease-decelerate);
    }
    .balance-pill {
        display: inline-flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
        padding: 6px 10px;
        border-radius: 12px;
        border: 1px solid transparent;
        background: rgba(12, 14, 20, 0.75);
        min-width: 78px;
        color: var(--text-strong);
    }
    .balance-pill-link {
        text-decoration: none;
        cursor: pointer;
        transition:
            transform var(--motion-duration-short) var(--motion-ease-standard),
            border-color var(--motion-duration-short) var(--motion-ease-standard),
            background var(--motion-duration-short) var(--motion-ease-standard);
    }
    .balance-pill-link:hover,
    .balance-pill-link:focus-visible {
        transform: translateY(-1px);
        border-color: rgba(95, 227, 197, 0.72);
        background: rgba(95, 227, 197, 0.2);
    }
    .balance-pill-link:focus-visible {
        outline: 2px solid var(--focus-ring);
        outline-offset: 2px;
    }
    .balance-pill--vinyls {
        min-width: 68px;
        border-color: rgba(243, 192, 97, 0.45);
        background: rgba(243, 192, 97, 0.12);
    }
    .balance-pill--vintokens {
        border-color: rgba(95, 227, 197, 0.5);
        background: rgba(95, 227, 197, 0.12);
    }
    .balance-label {
        font-size: var(--text-size-xs);
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--text-muted);
    }
    .balance-pill--vinyls .balance-label {
        color: #f6d191;
    }
    .balance-pill--vintokens .balance-label {
        color: #9ff2dc;
    }
    .balance-pill strong {
        font-size: 0.95rem;
        line-height: 1.1;
    }
    .balance-pill--vinyls strong {
        font-size: 0.82rem;
    }
    .balance-pill.balance-pulse {
        animation: balancePulse 620ms var(--motion-ease-decelerate);
    }
    .nav-profile {
        display: inline-flex;
        align-items: center;
        gap: 12px;
        padding: 10px 16px;
        border-radius: var(--radius-md);
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid var(--border-soft);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
        min-width: 0;
        max-width: 360px;
        flex: 0 1 auto;
    }
        .nav-profile:hover {
            border-color: rgba(255, 255, 255, 0.22);
            background: rgba(255, 255, 255, 0.08);
        }
        .nav-profile strong {
            font-size: 0.94rem;
            letter-spacing: -0.01em;
            color: #fff;
        }
        .nav-profile small {
            display: block;
            color: var(--text-muted);
            font-size: 0.8rem;
            letter-spacing: 0.02em;
            text-transform: none;
        }
        .nav-profile .staff-pill {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 4px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(95, 227, 197, 0.45);
            color: #5fe3c5;
            font-size: 0.76rem;
            letter-spacing: 0.04em;
            text-transform: uppercase;
            background: rgba(95, 227, 197, 0.12);
        }
        .nav-avatar {
            width: 36px;
            height: 36px;
            border-radius: 12px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.2);
            background: rgba(255, 255, 255, 0.08);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-weight: 700;
            font-size: 0.9rem;
            color: #0b0d11;
        }
        .nav-avatar img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        body[data-immersive-nav="true"] header .container {
            background: linear-gradient(
                140deg,
                rgba(var(--immersive-nav-shadow-rgb), 0.94),
                rgba(var(--immersive-nav-primary-rgb), 0.24)
            );
            border-color: rgba(var(--immersive-nav-primary-rgb), 0.48);
            box-shadow:
                0 28px 62px rgba(4, 6, 12, 0.56),
                0 0 0 1px rgba(var(--immersive-nav-secondary-rgb), 0.24);
        }
        body[data-immersive-nav="true"] .nav-tagline {
            color: rgba(var(--immersive-nav-secondary-rgb), 0.9);
        }
        body[data-immersive-nav="true"] .nav-links-primary {
            background: linear-gradient(
                130deg,
                rgba(var(--immersive-nav-primary-rgb), 0.24),
                rgba(var(--immersive-nav-secondary-rgb), 0.14)
            );
            border-color: rgba(var(--immersive-nav-primary-rgb), 0.36);
        }
        body[data-immersive-nav="true"] .nav-links-secondary {
            background: rgba(var(--immersive-nav-shadow-rgb), 0.42);
            border-color: rgba(var(--immersive-nav-secondary-rgb), 0.24);
        }
        body[data-immersive-nav="true"] .nav-links a {
            color: rgba(var(--immersive-nav-ink-rgb), 0.86);
        }
        body[data-immersive-nav="true"] .nav-links a::after {
            background: linear-gradient(
                90deg,
                rgba(var(--immersive-nav-primary-rgb), 0.94),
                rgba(var(--immersive-nav-secondary-rgb), 0.94)
            );
        }
        body[data-immersive-nav="true"] .nav-links a.active {
            background: linear-gradient(
                130deg,
                rgba(var(--immersive-nav-primary-rgb), 0.34),
                rgba(var(--immersive-nav-secondary-rgb), 0.22)
            );
            color: rgb(var(--immersive-nav-ink-rgb));
            border-color: rgba(var(--immersive-nav-primary-rgb), 0.58);
        }
        body[data-immersive-nav="true"] .nav-links a:hover,
        body[data-immersive-nav="true"] .nav-links a:focus-visible {
            background: linear-gradient(
                130deg,
                rgba(var(--immersive-nav-primary-rgb), 0.26),
                rgba(var(--immersive-nav-secondary-rgb), 0.16)
            );
            color: rgb(var(--immersive-nav-ink-rgb));
            border-color: rgba(var(--immersive-nav-secondary-rgb), 0.42);
        }
        body[data-immersive-nav="true"] .nav-quick-link {
            border-color: rgba(var(--immersive-nav-primary-rgb), 0.44);
            background: rgba(var(--immersive-nav-shadow-rgb), 0.62);
            color: rgb(var(--immersive-nav-ink-rgb));
        }
        body[data-immersive-nav="true"] .nav-quick-link:hover,
        body[data-immersive-nav="true"] .nav-quick-link:focus-visible {
            border-color: rgba(var(--immersive-nav-secondary-rgb), 0.56);
            background: rgba(var(--immersive-nav-primary-rgb), 0.24);
        }
        body[data-immersive-nav="true"] .nav-balance {
            border-color: rgba(var(--immersive-nav-primary-rgb), 0.34);
            background: rgba(var(--immersive-nav-shadow-rgb), 0.48);
        }
        body[data-immersive-nav="true"] .nav-profile {
            border-color: rgba(var(--immersive-nav-primary-rgb), 0.38);
            background: rgba(var(--immersive-nav-shadow-rgb), 0.64);
        }
        body[data-immersive-nav="true"] .nav-profile:hover {
            border-color: rgba(var(--immersive-nav-secondary-rgb), 0.48);
            background: rgba(var(--immersive-nav-primary-rgb), 0.2);
        }
        body[data-immersive-nav="true"] .nav-profile .staff-pill {
            border-color: rgba(var(--immersive-nav-primary-rgb), 0.54);
            color: rgb(var(--immersive-nav-primary-rgb));
            background: rgba(var(--immersive-nav-primary-rgb), 0.16);
        }
        .nav-actions {
            display: inline-flex;
            align-items: center;
            gap: 10px;
        }
        .nav-toggle {
            display: none;
            width: 46px;
            height: 46px;
            border-radius: var(--radius-md);
            border: 1px solid var(--border-soft);
            background: linear-gradient(135deg, rgba(255, 255, 255, 0.16), rgba(255, 255, 255, 0.04));
            color: var(--text-strong);
            font-size: 0.95rem;
            font-weight: 700;
            justify-self: end;
            box-shadow: 0 12px 26px rgba(4, 6, 12, 0.4);
        }
        .nav-toggle-label {
            display: none;
            font-size: 0.7rem;
            letter-spacing: 0.18em;
            text-transform: uppercase;
        }
        header[data-nav-mode="float"],
        header[data-nav-mode="left"],
        header[data-nav-mode="right"] {
            position: fixed;
            inset: auto;
            top: var(--nav-float-y, 12px);
            left: var(--nav-float-x, 12px);
            z-index: 28;
            width: min(var(--nav-float-width, 960px), calc(100% - 26px));
            pointer-events: none;
            transition:
                top 240ms var(--motion-ease-decelerate),
                left 240ms var(--motion-ease-decelerate),
                width 240ms var(--motion-ease-decelerate);
        }
        header[data-nav-minimized="true"][data-nav-mode="left"],
        header[data-nav-minimized="true"][data-nav-mode="right"] {
            --nav-minimized-width: 72px;
            width: var(--nav-minimized-width);
            transition:
                top 240ms var(--motion-ease-decelerate),
                left 240ms var(--motion-ease-decelerate),
                width 320ms var(--motion-ease-decelerate);
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:hover,
        header[data-nav-minimized="true"][data-nav-mode="right"]:hover {
            width: min(var(--nav-expanded-width, 340px), 420px);
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .container {
            width: fit-content;
            max-width: min(980px, calc(100% - 32px));
            min-width: 0;
            padding: 8px 14px;
            border-radius: 24px;
            background: linear-gradient(135deg, rgba(24, 29, 36, 0.88), rgba(30, 38, 47, 0.68));
            transition:
                max-width 320ms var(--motion-ease-decelerate),
                padding 260ms var(--motion-ease-decelerate),
                border-radius 260ms var(--motion-ease-standard),
                box-shadow 240ms var(--motion-ease-standard),
                background 240ms var(--motion-ease-standard);
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .container {
            width: 100%;
            max-width: 1360px;
            padding: 10px 22px;
            border-radius: var(--radius-xl);
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] #site-nav {
            min-height: 44px;
            padding: 0;
            gap: 8px;
            overflow: hidden;
            transition:
                min-height 260ms var(--motion-ease-decelerate),
                padding 260ms var(--motion-ease-decelerate),
                gap 260ms var(--motion-ease-standard);
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover #site-nav {
            min-height: var(--nav-height);
            padding: 14px 0;
            gap: 14px;
            overflow: visible;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-brand {
            padding: 0;
            gap: 0;
            overflow: hidden;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-brand a {
            width: 34px;
            max-width: 34px;
            gap: 0;
            color: transparent;
            overflow: hidden;
            white-space: nowrap;
            transition:
                width 260ms var(--motion-ease-decelerate),
                max-width 260ms var(--motion-ease-decelerate),
                color 160ms var(--motion-ease-standard),
                gap 260ms var(--motion-ease-standard);
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-brand a {
            width: auto;
            max-width: 220px;
            gap: 10px;
            color: #f7f4ef;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-tagline {
            width: 0;
            max-width: 0;
            opacity: 0;
            overflow: hidden;
            white-space: nowrap;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-tagline {
            width: auto;
            max-width: 260px;
            opacity: 1;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-shell,
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-track {
            flex: 0 1 auto;
            flex-direction: row;
            align-items: center;
            gap: 6px;
            min-width: 0;
            overflow: hidden;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-shell {
            flex: 1;
            flex-wrap: wrap;
            row-gap: 12px;
            justify-content: space-between;
            overflow: visible;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-track {
            flex-direction: column;
            align-items: stretch;
            gap: 12px;
            overflow: visible;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-links {
            width: auto;
            flex-wrap: nowrap;
            gap: 4px;
            padding: 4px;
            overflow: hidden;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-links {
            width: 100%;
            flex-wrap: wrap;
            gap: 6px;
            padding: 6px;
            overflow: visible;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-links li {
            flex: 0 0 auto;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-links a {
            width: 34px;
            min-height: 34px;
            padding: 0;
            gap: 0;
            justify-content: center;
            overflow: hidden;
            transition:
                width 260ms var(--motion-ease-decelerate),
                padding 260ms var(--motion-ease-decelerate),
                gap 260ms var(--motion-ease-standard),
                color var(--motion-duration-short) var(--motion-ease-standard),
                background var(--motion-duration-short) var(--motion-ease-standard),
                border-color var(--motion-duration-short) var(--motion-ease-standard);
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-links a {
            width: auto;
            min-height: 36px;
            padding: var(--nav-item-padding);
            gap: 6px;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-links a span:last-child {
            width: 0;
            max-width: 0;
            opacity: 0;
            transform: translateY(2px);
            white-space: nowrap;
            overflow: hidden;
            transition:
                width 220ms var(--motion-ease-decelerate),
                max-width 220ms var(--motion-ease-decelerate),
                opacity 140ms var(--motion-ease-standard),
                transform 200ms var(--motion-ease-standard);
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-links a span:last-child {
            width: auto;
            max-width: 220px;
            opacity: 1;
            transform: translateY(0);
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-account {
            flex: 0 0 auto;
            gap: 6px;
            overflow: hidden;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-balance,
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-profile {
            width: 34px;
            min-width: 34px;
            max-width: 34px;
            height: 34px;
            padding: 0;
            justify-content: center;
            overflow: hidden;
            transition:
                width 260ms var(--motion-ease-decelerate),
                max-width 260ms var(--motion-ease-decelerate),
                padding 260ms var(--motion-ease-decelerate),
                height 260ms var(--motion-ease-decelerate);
        }
        header[data-nav-minimized="true"][data-nav-mode="top"] .balance-pill,
        header[data-nav-minimized="true"][data-nav-mode="top"] .nav-profile > :not(.nav-avatar) {
            width: 0;
            min-width: 0;
            max-width: 0;
            padding-left: 0;
            padding-right: 0;
            border-width: 0;
            opacity: 0;
            overflow: hidden;
            pointer-events: none;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-balance,
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-profile {
            width: auto;
            min-width: 0;
            max-width: 360px;
            height: auto;
            padding: 4px;
            justify-content: flex-start;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-profile {
            padding: 10px 16px;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .balance-pill,
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .nav-profile > :not(.nav-avatar) {
            width: auto;
            max-width: 220px;
            opacity: 1;
            pointer-events: auto;
        }
        header[data-nav-minimized="true"][data-nav-mode="top"]:hover .balance-pill {
            padding: 6px 10px;
            border-width: 1px;
        }
        header[data-nav-dragging="true"],
        header[data-nav-resizing="true"] {
            transition: none;
        }
        header[data-nav-mode="left"] {
            top: var(--nav-float-y, 0px);
            bottom: auto;
            left: 0;
            right: auto;
            width: min(var(--nav-float-width, 340px), 420px);
            height: calc(100vh - var(--nav-float-y, 0px));
            height: calc(100dvh - var(--nav-float-y, 0px));
            min-height: min(220px, 100vh);
            min-height: min(220px, 100dvh);
            max-height: calc(100vh - var(--nav-float-y, 0px));
            max-height: calc(100dvh - var(--nav-float-y, 0px));
        }
        header[data-nav-mode="right"] {
            top: var(--nav-float-y, 0px);
            bottom: auto;
            right: 0;
            left: auto;
            width: min(var(--nav-float-width, 340px), 420px);
            height: calc(100vh - var(--nav-float-y, 0px));
            height: calc(100dvh - var(--nav-float-y, 0px));
            min-height: min(220px, 100vh);
            min-height: min(220px, 100dvh);
            max-height: calc(100vh - var(--nav-float-y, 0px));
            max-height: calc(100dvh - var(--nav-float-y, 0px));
        }
        header[data-nav-mode="float"] .container,
        header[data-nav-mode="left"] .container,
        header[data-nav-mode="right"] .container {
            height: 100%;
            width: 100%;
            margin: 0;
            max-width: none;
            background: linear-gradient(135deg, rgba(24, 29, 36, 0.9), rgba(30, 38, 47, 0.72));
            border-color: var(--nav-border);
            box-shadow: var(--shadow-strong);
            backdrop-filter: blur(20px) saturate(140%);
        }
        header[data-nav-mode="left"] .container,
        header[data-nav-mode="right"] .container {
            display: flex;
            align-items: stretch;
            overflow: hidden;
        }
        header[data-nav-mode="left"] .container {
            border-top-left-radius: 0;
            border-bottom-left-radius: 0;
        }
        header[data-nav-mode="right"] .container {
            border-top-right-radius: 0;
            border-bottom-right-radius: 0;
        }
        header[data-nav-mode="left"] #site-nav,
        header[data-nav-mode="right"] #site-nav {
            flex-direction: column;
            align-items: stretch;
            gap: 14px;
            padding: 18px;
            height: 100%;
            min-height: 0;
        }
        header[data-nav-mode="float"] #site-nav {
            padding: 16px 12px 22px;
        }
        header[data-nav-mode="left"] .nav-shell,
        header[data-nav-mode="right"] .nav-shell {
            width: 100%;
            flex-direction: column;
            align-items: stretch;
            gap: 12px;
            flex: 1;
            overflow: auto;
            min-height: 0;
            overscroll-behavior: contain;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .container,
        header[data-nav-minimized="true"][data-nav-mode="right"] .container {
            box-shadow:
                0 18px 44px rgba(4, 8, 12, 0.38),
                inset 0 1px 0 rgba(255, 255, 255, 0.06);
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] #site-nav,
        header[data-nav-minimized="true"][data-nav-mode="right"] #site-nav {
            padding: 48px 10px 14px;
            gap: 10px;
            overflow: hidden;
            width: 100%;
            box-sizing: border-box;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-shell,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-shell {
            overflow: hidden;
            scrollbar-width: none;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-shell::-webkit-scrollbar,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-shell::-webkit-scrollbar {
            display: none;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:not(:hover) .nav-brand,
        header[data-nav-minimized="true"][data-nav-mode="right"]:not(:hover) .nav-brand,
        header[data-nav-minimized="true"][data-nav-mode="left"]:not(:hover) .nav-account,
        header[data-nav-minimized="true"][data-nav-mode="right"]:not(:hover) .nav-account {
            display: none;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:not(:hover) .nav-shell,
        header[data-nav-minimized="true"][data-nav-mode="right"]:not(:hover) .nav-shell {
            position: absolute;
            top: 58px;
            left: 10px;
            right: 10px;
            bottom: 14px;
            display: flex;
            flex: 1 1 auto;
            align-items: center;
            overflow-y: auto;
            width: auto;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:not(:hover) .nav-track,
        header[data-nav-minimized="true"][data-nav-mode="right"]:not(:hover) .nav-track {
            position: absolute;
            inset: 0;
            display: flex;
            flex-direction: column;
            align-items: center;
            width: 100%;
            flex: none;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:not(:hover) .nav-links,
        header[data-nav-minimized="true"][data-nav-mode="right"]:not(:hover) .nav-links {
            align-items: center;
            background: transparent;
            border-color: transparent;
            box-shadow: none;
            padding: 0;
            width: 42px;
            flex: none;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:not(:hover) .nav-links li,
        header[data-nav-minimized="true"][data-nav-mode="right"]:not(:hover) .nav-links li {
            width: auto;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-brand,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-brand {
            justify-content: center;
            min-height: 38px;
            overflow: hidden;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-brand a,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-brand a {
            width: 42px;
            gap: 0;
            color: transparent;
            overflow: hidden;
            white-space: nowrap;
            transition:
                width 260ms var(--motion-ease-decelerate),
                color 180ms var(--motion-ease-standard),
                gap 260ms var(--motion-ease-standard);
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:hover .nav-brand a,
        header[data-nav-minimized="true"][data-nav-mode="right"]:hover .nav-brand a {
            width: 100%;
            gap: 10px;
            color: #f7f4ef;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-tagline,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-tagline {
            width: 0;
            opacity: 0;
            overflow: hidden;
            white-space: nowrap;
            transition:
                width 260ms var(--motion-ease-decelerate),
                opacity 180ms var(--motion-ease-standard);
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:hover .nav-tagline,
        header[data-nav-minimized="true"][data-nav-mode="right"]:hover .nav-tagline {
            width: auto;
            opacity: 1;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-links,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-links {
            padding: 5px;
            gap: 6px;
            overflow: hidden;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-links a,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-links a {
            min-height: 42px;
            width: 42px;
            padding: 0;
            justify-content: center;
            white-space: nowrap;
            overflow: hidden;
            transition:
                width 280ms var(--motion-ease-decelerate),
                padding 280ms var(--motion-ease-decelerate),
                color var(--motion-duration-short) var(--motion-ease-standard),
                background var(--motion-duration-short) var(--motion-ease-standard),
                border-color var(--motion-duration-short) var(--motion-ease-standard);
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:hover .nav-links a,
        header[data-nav-minimized="true"][data-nav-mode="right"]:hover .nav-links a {
            width: 100%;
            padding: var(--nav-item-padding);
            justify-content: flex-start;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-links a span:last-child,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-links a span:last-child {
            width: 0;
            max-width: 0;
            opacity: 0;
            transform: translateX(-6px);
            white-space: nowrap;
            overflow: hidden;
            transition:
                width 260ms var(--motion-ease-decelerate),
                max-width 260ms var(--motion-ease-decelerate),
                opacity 160ms var(--motion-ease-standard),
                transform 220ms var(--motion-ease-standard);
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:hover .nav-links a span:last-child,
        header[data-nav-minimized="true"][data-nav-mode="right"]:hover .nav-links a span:last-child {
            width: auto;
            max-width: 220px;
            opacity: 1;
            transform: translateX(0);
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-account,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-account {
            align-items: center;
            overflow: hidden;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-quick,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-quick {
            justify-content: center;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-balance,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-balance,
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-profile,
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-profile {
            width: 42px;
            max-width: 42px;
            min-width: 42px;
            padding: 4px;
            justify-content: center;
            overflow: hidden;
            transition:
                width 280ms var(--motion-ease-decelerate),
                max-width 280ms var(--motion-ease-decelerate),
                padding 280ms var(--motion-ease-decelerate);
        }
        header[data-nav-minimized="true"][data-nav-mode="left"] .balance-pill,
        header[data-nav-minimized="true"][data-nav-mode="right"] .balance-pill,
        header[data-nav-minimized="true"][data-nav-mode="left"] .nav-profile > :not(.nav-avatar),
        header[data-nav-minimized="true"][data-nav-mode="right"] .nav-profile > :not(.nav-avatar) {
            width: 0;
            min-width: 0;
            max-width: 0;
            padding-left: 0;
            padding-right: 0;
            border-width: 0;
            opacity: 0;
            overflow: hidden;
            pointer-events: none;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:hover .nav-balance,
        header[data-nav-minimized="true"][data-nav-mode="right"]:hover .nav-balance,
        header[data-nav-minimized="true"][data-nav-mode="left"]:hover .nav-profile,
        header[data-nav-minimized="true"][data-nav-mode="right"]:hover .nav-profile {
            width: 100%;
            max-width: 100%;
            padding: 10px 16px;
            justify-content: flex-start;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:hover .balance-pill,
        header[data-nav-minimized="true"][data-nav-mode="right"]:hover .balance-pill,
        header[data-nav-minimized="true"][data-nav-mode="left"]:hover .nav-profile > :not(.nav-avatar),
        header[data-nav-minimized="true"][data-nav-mode="right"]:hover .nav-profile > :not(.nav-avatar) {
            width: auto;
            max-width: 220px;
            opacity: 1;
            pointer-events: auto;
        }
        header[data-nav-minimized="true"][data-nav-mode="left"]:hover .balance-pill,
        header[data-nav-minimized="true"][data-nav-mode="right"]:hover .balance-pill {
            padding: 6px 10px;
            border-width: 1px;
        }
        header[data-nav-mode="left"] .nav-track,
        header[data-nav-mode="right"] .nav-track {
            gap: 8px;
        }
        header[data-nav-mode="left"] .nav-brand,
        header[data-nav-mode="right"] .nav-brand {
            justify-content: center;
        }
        header[data-nav-mode="left"] .nav-brand a,
        header[data-nav-mode="right"] .nav-brand a {
            justify-content: center;
            width: 100%;
            text-align: center;
        }
        header[data-nav-mode="left"] .nav-links,
        header[data-nav-mode="right"] .nav-links {
            flex-direction: column;
            align-items: stretch;
            gap: 8px;
            flex-wrap: nowrap;
        }
        header[data-nav-mode="left"] .nav-links li,
        header[data-nav-mode="right"] .nav-links li {
            width: 100%;
        }
        header[data-nav-mode="left"] .nav-links a,
        header[data-nav-mode="right"] .nav-links a {
            width: 100%;
            justify-content: flex-start;
            white-space: normal;
        }
        header[data-nav-mode="left"] .nav-links a span:last-child,
        header[data-nav-mode="right"] .nav-links a span:last-child {
            white-space: normal;
        }
        header[data-nav-mode="left"] .nav-account,
        header[data-nav-mode="right"] .nav-account {
            flex-direction: column;
            align-items: stretch;
            width: 100%;
        }
        header[data-nav-mode="left"] .nav-quick,
        header[data-nav-mode="right"] .nav-quick {
            width: 100%;
            justify-content: flex-start;
        }
        header[data-nav-mode="left"] .nav-balance,
        header[data-nav-mode="right"] .nav-balance {
            width: 100%;
            justify-content: space-between;
        }
        header[data-nav-mode="left"] .balance-pill,
        header[data-nav-mode="right"] .balance-pill {
            flex: 1 1 0;
            min-width: 0;
        }
        header[data-nav-mode="left"] .nav-profile,
        header[data-nav-mode="right"] .nav-profile {
            width: 100%;
            max-width: 100%;
        }
        header[data-nav-mode="float"] .nav-shell {
            width: 100%;
        }
        .nav-dock-indicator {
            position: fixed;
            inset: 0;
            pointer-events: none;
            z-index: 20;
        }
        .nav-dock-panel {
            position: absolute;
            top: 0;
            bottom: 0;
            width: clamp(220px, 22vw, 360px);
            border-radius: 20px;
            border: 1px dashed rgba(95, 227, 197, 0.55);
            background: rgba(95, 227, 197, 0.08);
            box-shadow: 0 18px 40px rgba(6, 16, 24, 0.45);
            opacity: 0;
            transform: scale(0.98);
            transition:
                opacity var(--motion-duration-short) var(--motion-ease-standard),
                transform var(--motion-duration-medium) var(--motion-ease-standard);
        }
        .nav-dock-left {
            left: 0;
        }
        .nav-dock-right {
            right: 0;
        }
        .nav-dock-top {
            top: 0;
            left: 50%;
            transform: translate(-50%, -8px) scale(0.98);
            width: min(clamp(260px, 34vw, 560px), calc(100% - 24px));
            height: clamp(68px, 10vh, 96px);
            bottom: auto;
            border-radius: 0 0 16px 16px;
            border-color: rgba(95, 227, 197, 0.68);
            background: linear-gradient(
                180deg,
                rgba(95, 227, 197, 0.14),
                rgba(95, 227, 197, 0.02)
            );
            box-shadow: inset 0 0 0 1px rgba(95, 227, 197, 0.25);
        }
        .nav-dock-top::after {
            content: "Top Dock Zone";
            position: absolute;
            left: 50%;
            bottom: 8px;
            transform: translateX(-50%);
            font-size: 0.68rem;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: rgba(242, 242, 242, 0.72);
            white-space: nowrap;
        }
        .nav-dock-indicator[data-nav-dock="left"] .nav-dock-left,
        .nav-dock-indicator[data-nav-dock="right"] .nav-dock-right {
            opacity: 1;
            transform: scale(1);
        }
        .nav-dock-indicator[data-nav-dock="top"] .nav-dock-top {
            opacity: 1;
            transform: translate(-50%, 0) scale(1);
        }
    .nav-handle-group {
        position: absolute;
        top: 8px;
        left: 12px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        z-index: 14;
        pointer-events: none;
        opacity: 0;
        transform: translateX(-100%) scale(0.96);
        transition:
            opacity var(--motion-duration-short) var(--motion-ease-standard),
            transform var(--motion-duration-medium) var(--motion-ease-standard);
    }
    header[data-nav-mode="left"] .nav-handle-group {
        left: 12px;
        transform: scale(0.96);
    }
    header[data-nav-mode="right"] .nav-handle-group,
    header[data-nav-mode="float"] .nav-handle-group {
        top: 10px;
        left: 12px;
    }
    .nav-handle-btn {
        width: 22px;
        height: 22px;
        border-radius: var(--ds-radius-sm, 3px);
        border: 1px solid rgba(255, 255, 255, 0.26);
        background: linear-gradient(135deg, rgba(255, 255, 255, 0.2), rgba(255, 255, 255, 0.06));
        box-shadow: 0 10px 20px rgba(0, 0, 0, 0.35);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: rgba(242, 242, 242, 0.78);
        padding: 0;
    }
    .nav-move-handle {
        cursor: grab;
    }
    .nav-resize-handle {
        position: absolute;
        right: 12px;
        bottom: 12px;
        cursor: se-resize;
        pointer-events: none;
        opacity: 0;
        transform: translateX(100%) scale(0.96);
        transition:
            opacity var(--motion-duration-short) var(--motion-ease-standard),
            transform var(--motion-duration-medium) var(--motion-ease-standard);
    }
    .nav-minimize-handle {
        position: absolute;
        top: 8px;
        right: 12px;
        cursor: pointer;
        pointer-events: none;
        opacity: 0;
        transform: translateX(100%) scale(0.96);
        transition:
            opacity var(--motion-duration-short) var(--motion-ease-standard),
            transform var(--motion-duration-medium) var(--motion-ease-standard);
    }
    .nav-handle-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
    }
    .nav-handle-btn svg {
        width: 12px;
        height: 12px;
    }
    #site-nav:hover .nav-handle-group,
    #site-nav.nav-unlocked .nav-handle-group,
    #site-nav[data-dragging="true"] .nav-handle-group,
    #site-nav[data-resizing="true"] .nav-handle-group,
    header.nav-unlocked .nav-handle-group,
    header[data-nav-handle-visible="true"] .nav-handle-group,
    #site-nav:hover .nav-resize-handle,
    #site-nav:hover .nav-minimize-handle,
    #site-nav.nav-unlocked .nav-resize-handle,
    #site-nav.nav-unlocked .nav-minimize-handle,
    #site-nav[data-dragging="true"] .nav-resize-handle,
    #site-nav[data-dragging="true"] .nav-minimize-handle,
    #site-nav[data-resizing="true"] .nav-resize-handle,
    #site-nav[data-resizing="true"] .nav-minimize-handle,
    header.nav-unlocked .nav-resize-handle,
    header.nav-unlocked .nav-minimize-handle,
    header[data-nav-handle-visible="true"] .nav-resize-handle {
        pointer-events: auto;
        opacity: 1;
        transform: translateX(100%) scale(1);
    }
    header[data-nav-handle-visible="true"] .nav-minimize-handle,
    header[data-nav-minimized="true"] .nav-minimize-handle {
        pointer-events: auto;
        opacity: 1;
        transform: translateX(0) scale(1);
    }
    #site-nav:hover .nav-handle-group,
    #site-nav.nav-unlocked .nav-handle-group,
    #site-nav[data-dragging="true"] .nav-handle-group,
    #site-nav[data-resizing="true"] .nav-handle-group,
    header.nav-unlocked .nav-handle-group,
    header[data-nav-handle-visible="true"] .nav-handle-group {
        transform: translateX(-100%) scale(1);
    }
    header[data-nav-mode="left"] #site-nav:hover .nav-handle-group,
    header[data-nav-mode="left"] #site-nav.nav-unlocked .nav-handle-group,
    header[data-nav-mode="left"] #site-nav[data-dragging="true"] .nav-handle-group,
    header[data-nav-mode="left"] #site-nav[data-resizing="true"] .nav-handle-group,
    header[data-nav-mode="left"].nav-unlocked .nav-handle-group,
    header[data-nav-mode="left"][data-nav-handle-visible="true"] .nav-handle-group {
        transform: scale(1);
    }
    header[data-nav-mode="right"] .nav-resize-handle {
        right: auto;
        left: 12px;
        transform: translateX(-100%) scale(0.96);
    }
    header[data-nav-mode="right"] .nav-minimize-handle {
        right: auto;
        left: 12px;
        transform: translateX(-100%) scale(0.96);
    }
    header[data-nav-mode="right"] #site-nav:hover .nav-resize-handle,
    header[data-nav-mode="right"] #site-nav:hover .nav-minimize-handle,
    header[data-nav-mode="right"] #site-nav.nav-unlocked .nav-resize-handle,
    header[data-nav-mode="right"] #site-nav.nav-unlocked .nav-minimize-handle,
    header[data-nav-mode="right"] #site-nav[data-dragging="true"] .nav-resize-handle,
    header[data-nav-mode="right"] #site-nav[data-dragging="true"] .nav-minimize-handle,
    header[data-nav-mode="right"] #site-nav[data-resizing="true"] .nav-resize-handle,
    header[data-nav-mode="right"] #site-nav[data-resizing="true"] .nav-minimize-handle,
    header[data-nav-mode="right"].nav-unlocked .nav-resize-handle,
    header[data-nav-mode="right"].nav-unlocked .nav-minimize-handle,
    header[data-nav-mode="right"][data-nav-handle-visible="true"] .nav-resize-handle {
        transform: translateX(-100%) scale(1);
    }
    header[data-nav-mode="right"][data-nav-handle-visible="true"] .nav-minimize-handle,
    header[data-nav-mode="right"][data-nav-minimized="true"] .nav-minimize-handle {
        transform: translateX(0) scale(1);
    }
    .nav-handle-btn:hover,
    .nav-handle-btn:focus-visible {
        border-color: rgba(255, 255, 255, 0.45);
        background: linear-gradient(135deg, rgba(255, 255, 255, 0.3), rgba(255, 255, 255, 0.08));
        color: #ffffff;
    }
    header[data-nav-move-resize="off"] .nav-handle-group {
        display: none;
    }
        header[data-nav-move-resize="off"] .nav-minimize-handle {
            display: none;
        }
        header[data-nav-move-resize="off"] #site-nav {
            cursor: default;
        }
        header[data-nav-autohide="off"] + .nav-reveal {
            display: none;
        }
        header[data-nav-mode="float"] #site-nav,
        header[data-nav-mode="left"] #site-nav,
        header[data-nav-mode="right"] #site-nav {
            cursor: grab;
        }
        #site-nav[data-dragging="true"] {
            cursor: grabbing;
        }
        #site-nav[data-dragging="true"] .nav-move-handle {
            cursor: grabbing;
        }
        :is(body,:root)[data-nav-undocked="left"] main {
            padding-left: var(--nav-undocked-width, clamp(180px, 12vw, 260px));
        }
        :is(body,:root)[data-nav-undocked="right"] main {
            padding-right: var(--nav-undocked-width, clamp(180px, 12vw, 260px));
        }
        :is(body,:root)[data-nav-undocked="float"] main {
            padding-top: 92px;
        }
        @media (max-width: 1240px) {
            .nav-links {
                flex-wrap: wrap;
            }
            .nav-links li {
                flex: 1 1 140px;
            }
            .nav-links a {
                width: 100%;
                justify-content: flex-start;
            }
        }
        @media (max-width: 1100px) {
            header .container {
                padding: 8px 16px;
            }
            .nav-tagline {
                display: none;
            }
            #site-nav {
                display: grid;
                grid-template-columns: 1fr auto;
                grid-template-areas:
                    "brand toggle"
                    "panel panel";
                align-items: center;
                gap: 12px;
                padding: 12px 0 16px;
            }
            .nav-brand {
                grid-area: brand;
                width: 100%;
                justify-content: center;
            }
            .nav-brand a {
                width: 100%;
                justify-content: center;
                text-align: center;
            }
            .nav-brand a .brand-mark {
                order: 2;
            }
            .nav-shell {
                grid-area: panel;
                display: flex;
                width: 100%;
                flex-direction: column;
                align-items: stretch;
                gap: 12px;
                background: var(--nav-surface);
                border: 1px solid var(--nav-border);
                border-radius: var(--radius-lg);
                padding: 0 14px;
                box-shadow: var(--shadow-soft);
                backdrop-filter: blur(16px) saturate(140%);
                max-height: 0;
                opacity: 0;
                overflow: hidden;
                overflow-x: hidden;
                visibility: hidden;
                transform: translateY(-8px);
                pointer-events: none;
                transition:
                    max-height var(--motion-duration-medium) var(--motion-ease-standard),
                    opacity var(--motion-duration-medium) var(--motion-ease-standard),
                    transform var(--motion-duration-medium) var(--motion-ease-standard),
                    padding var(--motion-duration-medium) var(--motion-ease-standard);
            }
            .nav-shell[data-open="true"] {
                max-height: calc(100vh - 140px);
                max-height: calc(100dvh - 140px);
                opacity: 1;
                transform: translateY(0);
                pointer-events: auto;
                padding: 14px;
                padding-bottom: calc(14px + env(safe-area-inset-bottom));
                overflow-y: auto;
                overscroll-behavior: contain;
                -webkit-overflow-scrolling: touch;
                visibility: visible;
            }
            .nav-track {
                width: 100%;
                flex-direction: column;
                align-items: stretch;
                flex: 0 0 auto;
            }
            .nav-links {
                width: 100%;
                flex-direction: column;
                align-items: stretch;
                gap: 8px;
                justify-content: flex-start;
            }
            .nav-links li {
                width: 100%;
            }
            .nav-links a {
                justify-content: flex-start;
                width: 100%;
                white-space: normal;
                overflow: visible;
                min-height: 36px;
                font-size: var(--nav-item-font-size-compact);
                padding: var(--nav-item-padding-compact);
            }
            .nav-links a span:last-child {
                white-space: normal;
                text-overflow: clip;
            }
            .nav-actions {
                width: 100%;
                justify-content: flex-start;
            }
            .nav-account {
                width: 100%;
                flex-direction: column;
                align-items: stretch;
                gap: 12px;
            }
            .nav-balance {
                width: 100%;
                justify-content: space-between;
            }
            .balance-pill {
                flex: 1 1 0;
                min-width: 0;
            }
            .nav-profile {
                width: 100%;
                max-width: 100%;
            }
            .nav-toggle {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 8px;
                grid-area: toggle;
                justify-self: end;
                margin-left: 0;
            }
            .nav-toggle-label {
                display: inline-flex;
            }
            .nav-resize-handle {
                display: none !important;
            }
            .nav-minimize-handle {
                display: none !important;
            }
            .nav-move-handle {
                display: none !important;
            }
        }
        main {
            padding: 64px 0 110px;
            position: relative;
            isolation: isolate;
            z-index: 1;
        }
        main::before {
            content: "";
            position: absolute;
            inset: 0;
            pointer-events: none;
            background: radial-gradient(80% 60% at 18% 18%, rgba(95, 227, 197, 0.14) 0%, rgba(11, 13, 17, 0) 65%);
            opacity: 0.45;
        }
        main > .container {
            position: relative;
            z-index: 1;
        }
        .hero {
            display: grid;
            grid-template-columns: minmax(0, 1fr) minmax(260px, 320px);
            gap: 44px;
            margin-bottom: 72px;
            align-items: start;
        }
        h1, h2, h3, h4 {
            font-family: var(--font-display);
            font-weight: 600;
            letter-spacing: -0.015em;
            margin-top: 0;
            color: #ffffff;
        }
        h1 {
            font-size: clamp(2.6rem, 3.2vw, 3.4rem);
            line-height: 1.1;
        }
        h2 {
            font-size: clamp(1.8rem, 2.2vw, 2.2rem);
            line-height: 1.25;
        }
        h3 {
            font-size: clamp(1.35rem, 1.6vw, 1.6rem);
        }
        h4 {
            font-size: clamp(1.1rem, 1.2vw, 1.3rem);
        }
        strong {
            font-weight: 600;
            color: #ffffff;
        }
        em {
            font-style: italic;
            color: rgba(242, 242, 242, 0.78);
        }
        code {
            font-family: var(--font-mono);
            background: rgba(255, 255, 255, 0.08);
            padding: 2px 6px;
            border-radius: 6px;
            font-size: 0.9em;
            color: var(--accent-secondary);
        }
        .hero h1 {
            font-size: 3rem;
            margin-bottom: 16px;
            letter-spacing: -0.03em;
        }
        .hero p {
            color: var(--text-muted);
            font-size: var(--text-size-base);
            line-height: 1.6;
        }
        .hero {
            display: grid;
            grid-template-columns: minmax(0, 1fr);
            gap: 36px;
            align-items: start;
            position: relative;
        }
        .hero.decorated {
            border-radius: var(--radius-xl);
            padding: 32px;
            background: var(--bg-panel);
            border: 1px solid var(--border-soft);
            --decoration-opacity: 0.7;
        }
        .hero-surface {
            background: var(--bg-panel);
            border: 1px solid var(--border-soft);
            border-radius: var(--radius-xl);
            padding: 36px;
            box-shadow: var(--shadow-soft);
        }
        .hero.hero-with-aside {
            grid-template-columns: minmax(0, 1fr) minmax(260px, 360px);
        }
        .hero-content {
            display: flex;
            flex-direction: column;
            gap: 20px;
            align-items: flex-start;
        }
        .hero-align-center {
            text-align: center;
            align-items: center;
        }
        .hero-eyebrow {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 5px 12px;
            border-radius: var(--ds-radius-sm, 3px);
            letter-spacing: 0.24em;
            font-size: var(--text-size-xs);
            text-transform: uppercase;
            background: rgba(255, 255, 255, 0.08);
            color: rgba(242, 242, 242, 0.72);
        }
        .hero-description {
            margin: 0;
            color: rgba(242, 242, 242, 0.78);
            max-width: 58ch;
        }
        .hero-supporting {
            width: 100%;
            margin-top: 10px;
        }
        .hero-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 14px;
            margin-top: 4px;
        }
        .hero-aside {
            background: var(--bg-panel);
            border: 1px solid var(--border-soft);
            border-radius: var(--radius-lg);
            padding: 20px;
            display: flex;
            flex-direction: column;
            gap: 16px;
            box-shadow: 0 18px 42px rgba(6, 10, 22, 0.24);
        }
        .panel-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
            gap: 28px;
        }
        .panel,
        .card,
        .section-block {
            background: var(--bg-panel);
            border: 1px solid var(--border-soft);
            border-radius: var(--radius-xl);
            padding: var(--surface-padding);
            display: flex;
            flex-direction: column;
            gap: var(--surface-gap);
            box-shadow: var(--shadow-soft);
            position: relative;
            z-index: 0;
            transition:
                border var(--motion-duration-short) var(--motion-ease-standard),
                box-shadow var(--motion-duration-medium) var(--motion-ease-standard);
        }
        .panel,
        .card {
            transition:
                transform var(--motion-duration-medium) var(--motion-ease-decelerate),
                border var(--motion-duration-short) var(--motion-ease-standard),
                box-shadow var(--motion-duration-medium) var(--motion-ease-standard);
        }
        .panel:focus-within,
        .card:focus-within,
        .section-block:focus-within {
            z-index: 2;
        }
        .panel:hover,
        .card:hover,
        .section-block:hover {
            transform: translateY(-1px);
            border-color: rgba(255, 255, 255, 0.16);
            box-shadow: 0 24px 60px rgba(6, 10, 22, 0.32);
        }
        .panel h2,
        .section-block h2 {
            margin: 0;
            font-size: 1.35rem;
        }
        .panel p,
        .section-block p {
            margin: 0;
            color: var(--text-muted);
            line-height: 1.6;
            font-size: var(--text-size-base);
        }
        .section-group {
            display: flex;
            flex-direction: column;
            gap: 40px;
            margin-bottom: 80px;
        }
        .section-header {
            display: flex;
            flex-direction: column;
            gap: 10px;
            margin-bottom: 18px;
            position: relative;
            transform: none !important;
            translate: none;
            transition: none !important;
            will-change: auto;
            contain: layout paint;
        }
        .section-header * {
            transform: none;
            transition: none;
        }
        .section-header h2 {
            margin: 0;
            display: inline-flex;
            align-items: center;
            gap: 10px;
        }
        .section-title {
            margin: 0;
            display: inline-flex;
            align-items: center;
            gap: 10px;
        }
        .section-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 26px;
            height: 26px;
            border-radius: 10px;
            border: 1px solid rgba(255, 255, 255, 0.18);
            background: rgba(255, 255, 255, 0.08);
            color: var(--text-strong);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
            transition:
                transform var(--motion-duration-short) var(--motion-ease-decelerate),
                box-shadow var(--motion-duration-short) var(--motion-ease-standard);
        }
        .section-icon svg {
            width: 16px;
            height: 16px;
        }
        .section-lede {
            margin: 0;
            color: rgba(242, 242, 242, 0.72);
            font-size: var(--text-size-sm);
            max-width: 60ch;
        }
        .section-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            margin-top: 12px;
        }
        .section-body {
            display: flex;
            flex-direction: column;
            gap: 18px;
        }
        .section-surface {
            background: var(--bg-surface);
            border: 1px solid var(--border-soft);
        }
        .page-menu {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 6px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid var(--border-soft);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
            margin-top: 20px;
        }
        .page-menu a {
            position: relative;
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 6px 14px;
            border-radius: var(--ds-radius-sm, 3px);
            font-size: var(--text-size-sm);
            font-weight: 600;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: var(--text-subtle);
            border: 1px solid transparent;
        }
        .page-menu a::after {
            content: "";
            position: absolute;
            left: 12px;
            right: 12px;
            bottom: 6px;
            height: 2px;
            border-radius: var(--ds-radius-sm, 3px);
            background: linear-gradient(90deg, rgba(95, 227, 197, 0.8), rgba(226, 182, 122, 0.8));
            opacity: 0;
            transform: scaleX(0.35);
            transform-origin: center;
            transition:
                opacity var(--motion-duration-short) var(--motion-ease-standard),
                transform var(--motion-duration-short) var(--motion-ease-standard);
        }
        .page-menu a:hover,
        .page-menu a:focus {
            border-color: rgba(255, 255, 255, 0.2);
            background: rgba(255, 255, 255, 0.08);
            color: #f2f2f2;
        }
        .page-menu a:hover::after,
        .page-menu a:focus::after {
            opacity: 1;
            transform: scaleX(1);
        }
        .section-group > * + * {
            margin-top: 0;
        }
        .panel + .panel,
        .section-block + .section-block,
        .hero + .panel,
        .hero + .section-block {
            margin-top: 32px;
        }
        .section-title {
            margin: 0;
            font-size: 1.65rem;
            letter-spacing: -0.02em;
        }
        .section-subtitle {
            margin: 6px 0 0;
            color: var(--text-muted);
            font-size: var(--text-size-sm);
        }
        .subtle {
            color: var(--text-muted);
            font-size: var(--text-size-sm);
            text-transform: none;
            letter-spacing: 0.02em;
            margin-bottom: 12px;
        }
        .stat-cards {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 20px;
            margin-bottom: 36px;
        }
        .stat-card {
            border: 1px solid var(--border-soft);
            border-radius: var(--radius-lg);
            padding: 18px;
            background: linear-gradient(160deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02));
            display: flex;
            flex-direction: column;
            gap: 6px;
            box-shadow: 0 14px 32px rgba(6, 10, 22, 0.22);
            min-width: 0;
        }
        .stat-card-icon {
            width: 36px;
            height: 36px;
            border-radius: 12px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            background: rgba(95, 227, 197, 0.12);
            border: 1px solid rgba(95, 227, 197, 0.28);
            color: var(--accent-primary);
        }
        .stat-card-icon svg {
            width: 18px;
            height: 18px;
        }
        .stat-card strong {
            font-size: 2rem;
            overflow-wrap: anywhere;
        }
        .stat-card span {
            color: var(--text-subtle);
            overflow-wrap: anywhere;
        }
        .table-wrapper {
            margin-top: 16px;
            border-radius: 16px;
            overflow: auto;
            border: 1px solid var(--border-soft);
            background: transparent;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            background: transparent;
        }
        table thead {
            background: rgba(255, 255, 255, 0.06);
        }
        th, td {
            padding: 14px 18px;
            text-align: left;
            font-size: 0.95rem;
            white-space: nowrap;
        }
        .table-cell-wrap {
            white-space: normal;
        }
        tbody tr:nth-child(odd) {
            background: rgba(255, 255, 255, 0.015);
        }
        tbody tr:hover {
            background: rgba(255, 255, 255, 0.08);
        }
        .card-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
            gap: 22px;
            align-items: stretch;
            grid-auto-rows: 1fr;
        }
        .card-grid.tight-grid {
            grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
            gap: 20px;
        }
        .card-grid.home-relaxed-grid {
            grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
            gap: 30px;
        }
        .card-grid.home-relaxed-grid .card {
            padding: 26px;
            gap: 16px;
        }
        .card-grid.home-relaxed-grid .card-body {
            line-height: 1.8;
            font-size: 1.03rem;
        }
        .card-grid.home-relaxed-grid .card-body p {
            margin: 0 0 12px;
        }
        .card-grid.home-relaxed-grid .card-body p:last-child {
            margin-bottom: 0;
        }
        .card-grid.home-relaxed-grid .card-actions {
            padding-top: 8px;
            gap: 12px;
        }
        .card {
            gap: 12px;
            display: flex;
            flex-direction: column;
            background: var(--bg-surface);
            border: 1px solid var(--border-soft);
            border-radius: var(--radius-lg);
            padding: 20px;
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04), 0 20px 60px rgba(5, 8, 20, 0.32);
            overflow: visible;
            word-break: break-word;
        }
        .promo-card {
            --promo-accent: rgba(255, 255, 255, 0.18);
            border-left: 4px solid var(--promo-accent);
            background: linear-gradient(
                120deg,
                rgba(255, 255, 255, 0.06),
                rgba(255, 255, 255, 0.02)
            );
            position: relative;
            overflow: hidden;
        }
        .promo-card-giveaway {
            --promo-accent: rgba(255, 215, 0, 0.6);
        }
        .promo-card-event {
            --promo-accent: rgba(0, 127, 255, 0.6);
        }
        .promo-card-empty {
            --promo-accent: rgba(255, 255, 255, 0.12);
        }
        .promo-card-body {
            display: grid;
            gap: 16px;
        }
        .promo-card-media {
            border-radius: 16px;
            overflow: hidden;
            background: linear-gradient(135deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0.02));
            border: 1px solid rgba(255, 255, 255, 0.12);
            min-height: 140px;
            display: flex;
            align-items: center;
            justify-content: center;
        }
        .promo-card-media img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        .promo-card-media--placeholder {
            color: rgba(242, 242, 242, 0.6);
            font-size: 0.75rem;
            text-transform: uppercase;
            letter-spacing: 0.3em;
        }
        .promo-card-details p {
            margin: 0 0 8px;
        }
        .promo-card-details p:last-child {
            margin-bottom: 0;
        }
        .marketplace-recognition-card {
            --promo-accent: rgba(95, 227, 197, 0.5);
        }
        .marketplace-recognition-card .card-header {
            gap: 6px;
        }
        .marketplace-recognition-card .card-subtitle {
            color: rgba(247, 244, 239, 0.76);
        }
        .recognition-shell {
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .recognition-topline {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            flex-wrap: wrap;
        }
        .recognition-tier {
            font-size: 0.72rem;
            text-transform: uppercase;
            letter-spacing: 0.14em;
            padding: 6px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.2);
            background: rgba(255, 255, 255, 0.06);
            color: var(--accent-primary);
        }
        .recognition-winner {
            display: flex;
            align-items: center;
            gap: 12px;
        }
        .recognition-avatar {
            width: 44px;
            height: 44px;
            border-radius: var(--ds-radius-sm, 3px);
            overflow: hidden;
            flex-shrink: 0;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            border: 1px solid rgba(255, 255, 255, 0.24);
            background: rgba(8, 10, 18, 0.55);
        }
        .recognition-avatar img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        .recognition-avatar-fallback {
            font-size: 1rem;
            font-weight: 700;
            color: #ffffff;
        }
        .recognition-winner-meta {
            display: flex;
            flex-direction: column;
            gap: 2px;
            min-width: 0;
        }
        .recognition-winner-meta strong,
        .recognition-winner-meta span {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .recognition-winner-meta span {
            font-size: 0.82rem;
            color: var(--text-subtle);
        }
        .recognition-stats {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 10px;
        }
        .recognition-stat {
            padding: 10px 12px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.05);
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        .recognition-stat span {
            font-size: 0.72rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            color: rgba(247, 244, 239, 0.66);
        }
        .recognition-stat strong {
            font-size: 0.92rem;
            line-height: 1.2;
        }
        .marketplace-recognition-card--top_seller {
            --promo-accent: rgba(255, 201, 77, 0.8);
        }
        .marketplace-recognition-card--fastest_growth {
            --promo-accent: rgba(255, 120, 80, 0.78);
        }
        .marketplace-recognition-card--elite_vendor {
            --promo-accent: rgba(120, 185, 255, 0.78);
        }
        .marketplace-recognition-card--power_buyer {
            --promo-accent: rgba(147, 224, 179, 0.78);
        }
        .marketplace-recognition-card--paycheck {
            --promo-accent: rgba(95, 227, 197, 0.78);
        }
        .marketplace-recognition-card--paycheck .recognition-tier {
            color: var(--accent-secondary);
        }
        .recognition-shell--paycheck .form-status {
            margin: 0;
        }
        @media (max-width: 540px) {
            .recognition-stats {
                grid-template-columns: 1fr;
            }
        }
        body:not([data-focus-mode="true"]) header .container {
            max-width: min(1180px, calc(100vw - 32px));
            border-radius: 20px;
            padding: 8px 14px;
            background: rgba(11, 14, 20, 0.9);
            box-shadow: 0 18px 46px rgba(4, 6, 12, 0.34);
        }
        body:not([data-focus-mode="true"]) #site-nav {
            gap: 18px;
            padding: 8px 0;
        }
        body:not([data-focus-mode="true"]) .nav-brand {
            min-width: 168px;
        }
        body:not([data-focus-mode="true"]) .nav-tagline {
            display: none;
        }
        body:not([data-focus-mode="true"]) .nav-shell {
            flex-wrap: nowrap;
            gap: 14px;
        }
        body:not([data-focus-mode="true"]) .nav-track {
            flex: 1 1 auto;
            flex-direction: row;
            gap: 8px;
        }
        body:not([data-focus-mode="true"]) .nav-links {
            width: auto;
            flex-wrap: nowrap;
            gap: 4px;
            padding: 4px;
            background: rgba(255, 255, 255, 0.035);
        }
        body:not([data-focus-mode="true"]) .nav-links-secondary {
            display: none;
        }
        body:not([data-focus-mode="true"]) .nav-links a {
            min-height: 38px;
            padding: 8px 11px;
            font-size: 0.86rem;
            border-radius: 12px;
        }
        body:not([data-focus-mode="true"]) .nav-icon {
            width: 17px;
            height: 17px;
        }
        body:not([data-focus-mode="true"]) .nav-account {
            flex-shrink: 0;
            gap: 8px;
        }
        body:not([data-focus-mode="true"]) .nav-balance {
            display: none;
        }
        body:not([data-focus-mode="true"]) .nav-profile {
            padding: 6px;
            max-width: 48px;
            border-radius: 16px;
        }
        body:not([data-focus-mode="true"]) .nav-profile > div,
        body:not([data-focus-mode="true"]) .nav-profile .staff-pill {
            display: none !important;
        }
        body:not([data-focus-mode="true"]) .nav-avatar {
            width: 36px;
            height: 36px;
            border-radius: 12px;
            border-color: rgba(255, 255, 255, 0.34);
        }
        body:not([data-focus-mode="true"]) .nav-handle-group,
        body:not([data-focus-mode="true"]) .nav-resize-handle,
        body:not([data-focus-mode="true"]) .nav-minimize-handle {
            display: none !important;
        }
        .section-group {
            gap: 28px;
        }
        .section-block,
        .hero-surface {
            border-radius: 24px;
        }
        .section-surface {
            background:
                linear-gradient(145deg, rgba(255, 255, 255, 0.075), rgba(255, 255, 255, 0.028));
        }
        .card {
            border-radius: 16px;
            background:
                linear-gradient(150deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0.025));
            box-shadow:
                inset 0 1px 0 rgba(255, 255, 255, 0.07),
                0 20px 42px rgba(4, 7, 16, 0.26);
        }
        .card:hover {
            transform: translateY(-3px);
            border-color: rgba(255, 255, 255, 0.2);
        }
        .stat-card {
            min-height: 112px;
            justify-content: center;
            border-radius: 16px;
        }
        .promo-card {
            border-left: 0;
            border-top: 3px solid var(--promo-accent);
            isolation: isolate;
        }
        .promo-card::after {
            content: "";
            position: absolute;
            inset: 0;
            background: radial-gradient(28rem 14rem at 88% -12%, var(--promo-accent), transparent 58%);
            opacity: 0.24;
            pointer-events: none;
            z-index: -1;
        }
        .promo-card-media {
            min-height: 156px;
            border-radius: 12px;
        }
        .marketplace-recognition-card {
            min-height: 100%;
        }
        .recognition-stat {
            background: rgba(255, 255, 255, 0.07);
        }
        .promotion-start-panel {
            gap: 20px;
        }
        .promotion-builder {
            max-width: 100%;
            display: grid;
            gap: 18px;
        }
        .promotion-tier-grid,
        .promotion-stats-grid {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 12px;
        }
        .promotion-tier-card,
        .promotion-stats-grid > div {
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 16px;
            background: rgba(255, 255, 255, 0.045);
            padding: 16px;
            min-width: 0;
        }
        .promotion-tier-card {
            display: grid;
            grid-template-columns: auto 1fr auto;
            gap: 10px;
            align-items: start;
            cursor: pointer;
            transition:
                border-color var(--motion-duration-short) var(--motion-ease-standard),
                background var(--motion-duration-short) var(--motion-ease-standard),
                transform var(--motion-duration-short) var(--motion-ease-standard);
        }
        .promotion-tier-card:has(input:checked) {
            border-color: rgba(243, 192, 97, 0.62);
            background: rgba(243, 192, 97, 0.1);
        }
        .promotion-tier-card:hover {
            transform: translateY(-2px);
            border-color: rgba(255, 255, 255, 0.22);
        }
        .promotion-tier-card input,
        .promotion-category-pill input {
            accent-color: var(--accent-warning);
        }
        .promotion-tier-card span {
            display: grid;
            gap: 2px;
        }
        .promotion-tier-card em {
            font-size: 0.82rem;
            font-style: normal;
            color: var(--text-subtle);
        }
        .promotion-tier-card b {
            font-size: 1.1rem;
            color: #fff;
        }
        .promotion-tier-card small {
            grid-column: 2 / -1;
            color: var(--text-muted);
            line-height: 1.5;
        }
        .promotion-category-row {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
        }
        .promotion-category-pill {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 9px 13px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.04);
            cursor: pointer;
        }
        .promotion-category-pill:has(input:checked) {
            color: #fff;
            border-color: rgba(95, 227, 197, 0.46);
            background: rgba(95, 227, 197, 0.12);
        }
        .promotion-stats-grid > div {
            display: grid;
            gap: 4px;
        }
        .promotion-stats-grid span {
            color: var(--text-subtle);
            font-size: 0.78rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
        }
        .promotion-stats-grid strong {
            font-size: 0.94rem;
            line-height: 1.35;
        }
        body:not([data-focus-mode="true"]) {
            --bg-primary: #090a0d;
            --bg-panel: rgba(255, 255, 255, 0.075);
            --bg-surface: rgba(255, 255, 255, 0.09);
            --border-soft: rgba(255, 255, 255, 0.16);
            --border-strong: rgba(255, 255, 255, 0.26);
            --shadow-soft: 0 28px 70px rgba(0, 0, 0, 0.34);
        }
        body:not([data-focus-mode="true"])::before {
            background:
                radial-gradient(900px 620px at 20% -10%, rgba(255, 255, 255, 0.16), transparent 58%),
                radial-gradient(700px 520px at 88% 12%, rgba(143, 190, 255, 0.14), transparent 60%),
                linear-gradient(135deg, #0b0d11 0%, #14171c 48%, #0a0b0e 100%);
        }
        body:not([data-focus-mode="true"])::after {
            opacity: 0.22;
            background-image:
                linear-gradient(120deg, rgba(255,255,255,0.05), transparent 34%, rgba(255,255,255,0.03)),
                radial-gradient(900px 220px at 50% 0%, rgba(255,255,255,0.1), transparent 70%);
        }
        body:not([data-focus-mode="true"]) header[data-nav-mode] {
            position: sticky;
            top: 10px;
            z-index: 40;
        }
        body:not([data-focus-mode="true"]) header .container {
            max-width: min(1120px, calc(100vw - 28px));
            border-radius: var(--ds-radius-sm, 3px);
            padding: 7px 10px;
            background:
                linear-gradient(135deg, rgba(255,255,255,0.2), rgba(255,255,255,0.07));
            border: 1px solid rgba(255, 255, 255, 0.22);
            box-shadow:
                inset 0 1px 0 rgba(255,255,255,0.24),
                0 18px 42px rgba(0,0,0,0.3);
            backdrop-filter: blur(28px) saturate(180%);
        }
        body:not([data-focus-mode="true"]) #site-nav {
            display: flex;
            justify-content: center;
            min-height: 48px;
            padding: 0;
            gap: 12px;
        }
        body:not([data-focus-mode="true"]) .nav-brand {
            min-width: auto;
            flex: 0 0 auto;
        }
        body:not([data-focus-mode="true"]) .nav-brand a {
            font-size: 0.9rem;
            letter-spacing: 0.08em;
        }
        body:not([data-focus-mode="true"]) .nav-tagline,
        body:not([data-focus-mode="true"]) .nav-balance,
        body:not([data-focus-mode="true"]) .nav-handle-group,
        body:not([data-focus-mode="true"]) .nav-resize-handle,
        body:not([data-focus-mode="true"]) .nav-minimize-handle {
            display: none !important;
        }
        body:not([data-focus-mode="true"]) .nav-shell {
            flex: 0 1 auto;
            justify-content: center;
            flex-wrap: nowrap;
            gap: 10px;
        }
        body:not([data-focus-mode="true"]) .nav-track {
            flex: 0 1 auto;
            flex-direction: row;
            gap: 8px;
        }
        body:not([data-focus-mode="true"]) .nav-links {
            width: auto;
            flex: 0 1 auto;
            flex-wrap: nowrap;
            gap: 3px;
            padding: 4px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255,255,255,0.08);
            border-color: rgba(255,255,255,0.16);
        }
        body:not([data-focus-mode="true"]) .nav-links-secondary {
            display: none;
        }
        body:not([data-focus-mode="true"]) .nav-links li {
            flex: 0 0 auto;
        }
        body:not([data-focus-mode="true"]) .nav-links a {
            width: auto;
            min-height: 36px;
            padding: 8px 12px;
            border-radius: var(--ds-radius-sm, 3px);
            font-size: 0.84rem;
            justify-content: center;
        }
        body:not([data-focus-mode="true"]) .nav-links a::after {
            display: none;
        }
        body:not([data-focus-mode="true"]) .nav-links a.active {
            background: rgba(255,255,255,0.22);
            border-color: rgba(255,255,255,0.24);
        }
        body:not([data-focus-mode="true"]) .nav-account {
            flex: 0 0 auto;
            gap: 8px;
        }
        body:not([data-focus-mode="true"]) .nav-profile {
            max-width: 46px;
            padding: 5px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255,255,255,0.1);
        }
        body:not([data-focus-mode="true"]) .nav-profile > div,
        body:not([data-focus-mode="true"]) .nav-profile .staff-pill {
            display: none !important;
        }
        body:not([data-focus-mode="true"]) .nav-avatar {
            width: 34px;
            height: 34px;
            border-radius: var(--ds-radius-sm, 3px);
        }
        body:not([data-focus-mode="true"]) main {
            padding-top: 56px;
        }
        .home-container,
        .staff-dashboard-container {
            max-width: 1180px;
        }
        /* Network activity strip. The metric list is filtered at render time,
           a metric below its credibility floor is dropped, so the column count
           MUST follow the surviving item count. repeat(4) left a dead trailing
           column (and half-width tiles) whenever fewer than four survived.
           .home-trust-hero / -flow / -card and .home-positioning-grid /
           .home-process-grid were deleted with the pre-ReAudit homepage; their
           rules shipped on every page for months with nothing to match. */
        .home-proof-strip {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
            gap: 12px;
            width: min(760px, 100%);
        }
        .home-proof-strip div {
            border: 1px solid rgba(255,255,255,0.16);
            background: rgba(255,255,255,0.075);
            border-radius: 12px;
            box-shadow: inset 0 1px 0 rgba(255,255,255,0.14);
            padding: 16px;
            display: grid;
            gap: 4px;
        }
        .home-proof-strip strong {
            font-size: 1.5rem;
            font-weight: 700;
            font-variant-numeric: tabular-nums;
        }
        .home-proof-strip span {
            color: var(--text-subtle);
            font-size: 0.875rem;
        }
        .staff-dashboard-container {
            max-width: min(1500px, calc(100vw - 48px));
        }
        .staff-panel--integrated {
            min-height: auto;
            border-radius: 24px;
            background:
                linear-gradient(145deg, rgba(255,255,255,0.13), rgba(255,255,255,0.045));
            border-color: rgba(255,255,255,0.2);
            backdrop-filter: blur(28px) saturate(160%);
        }
        .staff-panel--integrated .staff-panel__header {
            grid-template-columns: minmax(0, 1.1fr) minmax(320px, 0.9fr);
        }
        .staff-panel--integrated .staff-centers {
            grid-template-columns: minmax(210px, 260px) minmax(0, 1fr);
            min-height: 680px;
        }
        .staff-panel--integrated .staff-centers__nav {
            position: sticky;
            top: 94px;
            align-self: start;
        }
        .staff-panel--integrated .staff-centers__content {
            max-height: none;
            min-height: 640px;
        }
        .staff-panel--integrated .center-tab {
            border-radius: 16px;
            min-height: 48px;
        }
        .staff-panel--integrated .staff-center.is-active {
            display: grid;
            gap: 22px;
        }
        @media (max-width: 1100px) {
            body:not([data-focus-mode="true"]) header .container {
                border-radius: 24px;
                max-width: calc(100vw - 24px);
            }
            body:not([data-focus-mode="true"]) #site-nav {
                display: grid;
                grid-template-columns: 1fr auto;
                grid-template-areas: "brand toggle" "panel panel";
                gap: 10px;
                padding: 2px 0;
            }
            body:not([data-focus-mode="true"]) .nav-brand {
                grid-area: brand;
                justify-content: flex-start;
            }
            body:not([data-focus-mode="true"]) .nav-brand a {
                justify-content: flex-start;
            }
            body:not([data-focus-mode="true"]) .nav-toggle {
                display: inline-flex;
                border-radius: var(--ds-radius-sm, 3px);
                min-height: 44px;
            }
            body:not([data-focus-mode="true"]) .nav-shell {
                grid-area: panel;
                width: 100%;
                max-height: 0;
                opacity: 0;
                overflow: hidden;
                visibility: hidden;
                pointer-events: none;
                transform: translateY(-6px);
            }
            body:not([data-focus-mode="true"]) .nav-shell[data-open="true"] {
                max-height: calc(100vh - 110px);
                opacity: 1;
                visibility: visible;
                pointer-events: auto;
                transform: translateY(0);
                display: grid;
                gap: 12px;
                padding-top: 10px;
                overflow-y: auto;
            }
            body:not([data-focus-mode="true"]) .nav-track,
            body:not([data-focus-mode="true"]) .nav-links,
            body:not([data-focus-mode="true"]) .nav-account {
                width: 100%;
                flex-direction: column;
                align-items: stretch;
            }
            body:not([data-focus-mode="true"]) .nav-links {
                border-radius: 20px;
                gap: 6px;
            }
            body:not([data-focus-mode="true"]) .nav-links a {
                justify-content: flex-start;
                width: 100%;
                min-height: 46px;
            }
            body:not([data-focus-mode="true"]) .nav-links a span:last-child {
                display: block;
            }
            body:not([data-focus-mode="true"]) .nav-profile {
                max-width: none;
                width: 100%;
                justify-content: flex-start;
                border-radius: 16px;
            }
            body:not([data-focus-mode="true"]) .nav-profile > div {
                display: flex !important;
            }
        }
        @media (max-width: 820px) {
            .staff-panel--integrated .staff-panel__header,
            .staff-panel--integrated .staff-centers {
                grid-template-columns: 1fr;
            }
            .staff-dashboard-container {
                max-width: calc(100vw - 24px);
            }
            .staff-panel--integrated .staff-centers__nav {
                position: static;
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
            }
        }
        @media (max-width: 820px) {
            .promotion-tier-grid,
            .promotion-stats-grid {
                grid-template-columns: 1fr;
            }
        }
        @media (max-width: 1240px) {
            body:not([data-focus-mode="true"]) .nav-brand {
                min-width: 128px;
            }
            body:not([data-focus-mode="true"]) .nav-links a span:last-child {
                display: none;
            }
            body:not([data-focus-mode="true"]) .nav-links a {
                width: 40px;
                padding: 8px;
            }
        }
        @media (min-width: 720px) {
            .promo-card-body {
                grid-template-columns: minmax(0, 160px) minmax(0, 1fr);
                align-items: stretch;
            }
        }
        .card-header {
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .card-header--with-icon {
            flex-direction: row;
            align-items: flex-start;
            gap: 12px;
        }
        .card-header--with-icon .card-header-text {
            display: flex;
            flex-direction: column;
            gap: 6px;
            min-width: 0;
        }
        .card-icon {
            width: 42px;
            height: 42px;
            border-radius: 12px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            background: rgba(95, 227, 197, 0.12);
            border: 1px solid rgba(95, 227, 197, 0.25);
            color: var(--accent-primary);
            flex: 0 0 auto;
            transition:
                transform var(--motion-duration-short) var(--motion-ease-decelerate),
                box-shadow var(--motion-duration-short) var(--motion-ease-standard);
        }
        .card-icon svg {
            width: 20px;
            height: 20px;
        }
        .card:hover .card-icon,
        .section-block:hover .section-icon,
        .center-tab:hover .center-tab__icon,
        .center-tab.is-active .center-tab__icon {
            transform: translateY(-1px) scale(1.04);
            box-shadow: 0 8px 16px rgba(6, 10, 22, 0.22);
        }
        .card-subtitle {
            margin: 0;
            color: rgba(242, 242, 242, 0.68);
            font-size: var(--text-size-sm);
        }
        .card-badges {
            display: flex;
            gap: 8px;
            flex-wrap: wrap;
        }
        .card-body {
            display: flex;
            flex-direction: column;
            gap: 12px;
            color: var(--text-muted);
            font-size: var(--text-size-base);
        }
        .card code,
        .marketplace-card code,
        .meta-card code {
            word-break: break-all;
        }
        .card-footer {
            margin-top: 12px;
            padding-top: 12px;
            border-top: 1px solid rgba(255, 255, 255, 0.08);
            color: rgba(242, 242, 242, 0.72);
            font-size: var(--text-size-sm);
        }
        .card-actions {
            margin-top: auto;
            display: flex;
            flex-wrap: wrap;
            gap: 14px;
        }
        .guild-card {
            text-decoration: none;
            color: inherit;
            cursor: pointer;
        }
        .guild-card-header {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 12px;
        }
        .guild-card-header h3 {
            margin: 0;
        }
        .guild-card-meta {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 12px 16px;
        }
        .guild-card-stat {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        .guild-card-stat span {
            font-size: 0.7rem;
            letter-spacing: 0.18em;
            text-transform: uppercase;
            color: var(--text-subtle);
        }
        .guild-card-stat strong {
            font-size: 1.05rem;
            color: var(--text-strong);
        }
        .guild-card-stat code {
            font-size: 0.78rem;
            color: rgba(242, 242, 242, 0.68);
        }
        .guild-card-footer {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            margin-top: 4px;
            padding-top: 12px;
            border-top: 1px solid rgba(255, 255, 255, 0.08);
            color: var(--text-muted);
            font-size: 0.85rem;
        }
        .guild-search {
            margin-bottom: 18px;
        }
        .guild-search input {
            width: 100%;
        }
        .guild-overview-grid {
            display: grid;
            gap: 20px;
            grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
        }
        .guild-overview-card {
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            padding: 16px;
            background: rgba(255, 255, 255, 0.02);
        }
        .guild-overview-card h3 {
            margin-top: 0;
        }
        .guild-highlights {
            padding-left: 18px;
            margin: 0;
            color: rgba(242, 242, 242, 0.7);
        }
        .guild-media-grid {
            display: grid;
            gap: 12px;
            grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
        }
        .guild-media-card {
            border-radius: 12px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.08);
            background: rgba(255, 255, 255, 0.02);
        }
        .guild-media-card img {
            width: 100%;
            height: 140px;
            object-fit: cover;
            display: block;
        }
        .guild-links {
            list-style: none;
            padding: 0;
            margin: 0;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .guild-links a {
            color: var(--accent-primary);
            font-weight: 600;
        }
        .guild-card-arrow {
            font-size: 1.1rem;
            opacity: 0.7;
            transition: transform var(--motion-duration-short) var(--motion-ease-standard);
        }
        .guild-card:hover .guild-card-arrow {
            transform: translateX(4px);
            opacity: 1;
        }
        .support-hero {
            align-items: center;
            gap: 24px;
        }
        .support-search {
            display: flex;
            align-items: center;
            gap: 12px;
            margin-top: 16px;
            padding: 12px 14px;
            flex-wrap: wrap;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.04);
        }
        .support-search input {
            flex: 1;
            min-width: 220px;
            border: none;
            background: transparent;
            color: inherit;
            font-size: 1rem;
        }
        .support-search input::placeholder {
            color: var(--text-subtle);
        }
        .support-search input:focus {
            outline: none;
        }
        .support-summary {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
            gap: 12px;
        }
        .support-grid {
            display: grid;
            grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
            gap: 22px;
        }
        .support-panel__header {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 16px;
            margin-bottom: 16px;
        }
        .support-form {
            display: flex;
            flex-direction: column;
            gap: 16px;
        }
        .support-form-grid {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 14px;
        }
        .support-span-2 {
            grid-column: span 2;
        }
        .support-form-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            align-items: center;
        }
        .support-ticket-list {
            display: flex;
            flex-direction: column;
            gap: 14px;
        }
        .support-ticket-card {
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .support-ticket-card__header {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 12px;
        }
        .support-ticket-title {
            color: var(--text-strong);
            font-weight: 600;
            text-decoration: none;
        }
        .support-ticket-title:hover {
            text-decoration: underline;
        }
        .support-ticket-subtitle {
            color: var(--text-subtle);
            font-size: 0.85rem;
        }
        .support-ticket-summary {
            margin: 0;
            color: var(--text-muted);
            font-size: 0.95rem;
        }
        .support-ticket-meta {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            font-size: 0.8rem;
            color: var(--text-subtle);
        }
        .support-empty {
            padding: 18px;
            border-radius: 12px;
            border: 1px dashed rgba(255, 255, 255, 0.2);
            background: rgba(255, 255, 255, 0.04);
        }
        .support-help {
            margin-top: 24px;
        }
        .support-topic-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
            gap: 12px;
        }
        .support-topic {
            padding: 16px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.03);
            display: flex;
            gap: 12px;
            align-items: flex-start;
        }
        .support-topic-icon {
            width: 36px;
            height: 36px;
            border-radius: 12px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            background: rgba(255, 255, 255, 0.06);
            border: 1px solid rgba(255, 255, 255, 0.16);
            color: var(--accent-secondary);
            flex: 0 0 auto;
        }
        .support-topic-icon svg {
            width: 18px;
            height: 18px;
        }
        .ticket-detail {
            display: flex;
            flex-direction: column;
            gap: 18px;
        }
        .ticket-detail__header {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 16px;
        }
        .ticket-detail__subtitle {
            margin: 6px 0 0;
            color: var(--text-subtle);
        }
        .ticket-investigation-badge {
            display: inline-flex;
            align-items: center;
            width: fit-content;
            margin-top: 10px;
            padding: 6px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 196, 87, 0.35);
            background: rgba(255, 196, 87, 0.1);
            color: #ffd89a;
            font-size: 0.78rem;
            font-weight: 700;
            letter-spacing: 0.02em;
            text-transform: uppercase;
        }
        .ticket-detail-grid {
            display: grid;
            grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
            gap: 20px;
        }
        .ticket-detail-thread,
        .ticket-detail-sidebar {
            display: flex;
            flex-direction: column;
            gap: 18px;
        }
        .ticket-detail-meta {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 12px;
        }
        .ticket-detail-meta div {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        .ticket-detail-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin-top: 12px;
        }
        .ticket-turn-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            align-items: center;
        }
        .ticket-comment-list {
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .ticket-comment {
            padding: 12px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.03);
        }
        .ticket-comment__header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            margin-bottom: 6px;
        }
        .ticket-comment__author {
            display: flex;
            align-items: center;
            gap: 10px;
            min-width: 0;
        }
        .ticket-comment__avatar {
            width: 32px;
            height: 32px;
            border-radius: 10px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.2);
            background: rgba(255, 255, 255, 0.08);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-weight: 700;
            font-size: 0.82rem;
            color: #0b0d11;
            flex: 0 0 auto;
        }
        .ticket-comment__avatar img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        .ticket-comment__author-meta {
            display: flex;
            flex-direction: column;
            gap: 2px;
            min-width: 0;
        }
        .ticket-comment__author-id {
            font-size: 0.75rem;
            color: var(--text-subtle);
        }
        .ticket-comment__timestamp {
            font-size: 0.75rem;
            color: var(--text-subtle);
            white-space: nowrap;
        }
        .ticket-attachment-list {
            margin: 8px 0 0;
            padding-left: 18px;
            color: var(--text-subtle);
        }
        .ticket-reply-form {
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .ticket-reply-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            align-items: center;
        }
        .ticket-control-form {
            display: flex;
            flex-direction: column;
            gap: 12px;
            margin-bottom: 12px;
        }
        .ticket-filter-form {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 12px;
        }
        .ticket-filter-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            align-items: center;
        }
        .ticket-queue-chips {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 8px;
            margin-top: 14px;
            color: var(--text-subtle);
            font-size: 0.86rem;
        }
        .ticket-queue-chip {
            display: inline-flex;
            align-items: center;
            min-height: 30px;
            padding: 6px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.045);
            color: var(--text-strong);
            text-decoration: none;
        }
        .ticket-queue-chip:hover {
            border-color: rgba(255, 196, 87, 0.4);
            background: rgba(255, 196, 87, 0.09);
        }
        .ticket-management-stats {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
            gap: 12px;
            margin-bottom: 16px;
        }
        .capability-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            gap: 16px;
        }
        .capability-card.inactive {
            opacity: 0.55;
        }
        .guild-setup-tabs {
            display: grid;
            grid-template-columns: minmax(180px, 220px) minmax(0, 1fr);
            gap: 24px;
        }
        .guild-tabs {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .guild-tab {
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.03);
            color: rgba(242, 242, 242, 0.82);
            border-radius: 12px;
            padding: 10px 14px;
            text-align: left;
            font-weight: 600;
            transform: translateY(0);
            transition:
                background var(--motion-duration-short) var(--motion-ease-standard),
                border var(--motion-duration-short) var(--motion-ease-standard),
                color var(--motion-duration-short) var(--motion-ease-standard),
                box-shadow var(--motion-duration-medium) var(--motion-ease-standard),
                transform var(--motion-duration-medium) var(--motion-ease-decelerate);
            will-change: transform;
        }
        .guild-tab.is-active {
            background: rgba(255, 255, 255, 0.12);
            border-color: rgba(255, 255, 255, 0.25);
            color: #ffffff;
            transform: translateY(-6px);
            box-shadow: 0 18px 32px rgba(6, 10, 20, 0.35);
        }
        .guild-tab:hover {
            transform: translateY(-4px);
            border-color: rgba(255, 255, 255, 0.18);
            box-shadow: 0 18px 32px rgba(6, 10, 20, 0.28);
            color: #fff;
        }
        .guild-tab:active {
            transform: translateY(-2px);
        }
        .guild-setup-panel {
            display: none;
        }
        .guild-setup-panel.is-active {
            display: block;
            animation: motion-panel var(--motion-duration-medium) var(--motion-ease-decelerate) both;
            will-change: transform, opacity;
        }
        button {
            cursor: pointer;
            font-family: inherit;
        }
        .button,
        .apply-button,
        .search-button,
        .ghost-button {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            border-radius: var(--button-radius-pill);
            padding: 10px 22px;
            font-weight: 600;
            font-size: 0.95rem;
            line-height: 1;
            text-decoration: none;
            transition:
                transform var(--motion-duration-short) var(--motion-ease-decelerate),
                background var(--motion-duration-short) var(--motion-ease-standard),
                border var(--motion-duration-short) var(--motion-ease-standard),
                color var(--motion-duration-short) var(--motion-ease-standard),
                box-shadow var(--motion-duration-short) var(--motion-ease-standard);
        }
        .button-sm {
            padding: 8px 16px;
            font-size: 0.85rem;
        }
        .button-md {
            padding: 10px 22px;
        }
        .button-lg {
            padding: 12px 26px;
            font-size: 1.02rem;
        }
        .button-primary,
        .apply-button {
            background: linear-gradient(
                135deg,
                var(--button-primary-start),
                var(--button-primary-end)
            );
            color: var(--button-primary-ink);
            border: 1px solid var(--button-primary-border);
            box-shadow: var(--button-primary-shadow);
        }
        .button-secondary,
        .search-button {
            background: linear-gradient(
                135deg,
                var(--button-secondary-bg-a),
                var(--button-secondary-bg-b)
            );
            border: 1px solid var(--button-secondary-border);
            color: var(--text-strong);
            box-shadow: var(--button-secondary-shadow);
        }
        .button-ghost,
        .ghost-button {
            background: linear-gradient(135deg, rgba(255, 255, 255, 0.12), rgba(255, 255, 255, 0.04));
            border: 1px solid rgba(255, 255, 255, 0.24);
            color: var(--text-strong);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3), 0 16px 30px rgba(6, 9, 16, 0.32);
        }
        .button-danger,
        .ghost-button.danger {
            background: rgba(255, 107, 107, 0.12);
            border: 1px solid rgba(255, 107, 107, 0.38);
            color: var(--accent-danger);
        }
        .button:hover,
        .apply-button:hover,
        .search-button:hover,
        .ghost-button:hover,
        .button-ghost:hover {
            transform: translateY(-2px);
        }
        .button-primary:hover,
        .apply-button:hover {
            box-shadow: var(--button-primary-shadow-hover);
        }
        .button-ghost:hover,
        .ghost-button:hover {
            border-color: rgba(255, 255, 255, 0.4);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45), 0 22px 36px rgba(5, 8, 15, 0.4);
        }
        .button-secondary:hover,
        .search-button:hover {
            border-color: rgba(255, 255, 255, 0.38);
            background: linear-gradient(
                135deg,
                rgba(255, 255, 255, 0.22),
                rgba(255, 255, 255, 0.12)
            );
            box-shadow: 0 14px 30px rgba(18, 20, 32, 0.34);
        }
        .button:active,
        .apply-button:active,
        .search-button:active,
        .ghost-button:active,
        .button-ghost:active {
            transform: translateY(0);
            box-shadow: inset 0 1px 4px rgba(0, 0, 0, 0.25);
        }
        .button:focus-visible,
        .apply-button:focus-visible,
        .search-button:focus-visible,
        .ghost-button:focus-visible,
        .button-ghost:focus-visible {
            outline: 2px solid var(--focus-ring);
            outline-offset: 2px;
        }
        .button-danger:hover,
        .ghost-button.danger:hover {
            border-color: rgba(255, 107, 107, 0.55);
            color: #ffd1d1;
        }
        .button:disabled,
        .apply-button:disabled,
        .search-button:disabled,
        .ghost-button:disabled {
            opacity: 0.5;
            cursor: not-allowed;
            transform: none;
            box-shadow: none;
        }
        .button-full {
            width: 100%;
            justify-content: center;
        }
        .button-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
        }
        .ghost-button.copied,
        .button-copied {
            background: rgba(95, 227, 197, 0.18);
            border-color: rgba(95, 227, 197, 0.46);
            color: var(--accent-primary);
        }
        .bookmark-button.is-bookmarked {
            background: rgba(95, 227, 197, 0.18);
            border-color: rgba(95, 227, 197, 0.46);
            color: var(--accent-primary);
        }
        button,
        input[type="button"],
        input[type="submit"],
        input[type="reset"],
        .btn {
            font-family: inherit;
            border-radius: var(--button-radius-pill);
            border: 1px solid rgba(255, 255, 255, 0.18);
            background: linear-gradient(135deg, rgba(255, 255, 255, 0.16), rgba(255, 255, 255, 0.05));
            color: #f8fafc;
            padding: 10px 18px;
            font-weight: 600;
            letter-spacing: 0.01em;
            box-shadow: 0 12px 28px rgba(5, 8, 16, 0.3);
            transition:
                transform var(--motion-duration-short) var(--motion-ease-decelerate),
                box-shadow var(--motion-duration-short) var(--motion-ease-standard),
                border var(--motion-duration-short) var(--motion-ease-standard),
                background var(--motion-duration-short) var(--motion-ease-standard);
        }
        button:hover,
        input[type="button"]:hover,
        input[type="submit"]:hover,
        input[type="reset"]:hover,
        .btn:hover {
            transform: translateY(-1px);
            border-color: rgba(255, 255, 255, 0.3);
            box-shadow: 0 18px 34px rgba(5, 8, 16, 0.36);
        }
        button:active,
        input[type="button"]:active,
        input[type="submit"]:active,
        input[type="reset"]:active,
        .btn:active {
            transform: translateY(0);
            box-shadow: inset 0 1px 4px rgba(0, 0, 0, 0.35);
        }
        input:not([type="checkbox"]):not([type="radio"]),
        textarea,
        select {
            appearance: none;
            background: rgba(255, 255, 255, 0.05);
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 12px;
            padding: 12px 14px;
            color: #f2f2f2;
            font-family: inherit;
            font-size: var(--text-size-base);
            transition:
                border var(--motion-duration-short) var(--motion-ease-standard),
                box-shadow var(--motion-duration-short) var(--motion-ease-standard),
                background var(--motion-duration-short) var(--motion-ease-standard),
                transform var(--motion-duration-short) var(--motion-ease-decelerate);
        }
        textarea {
            resize: vertical;
            max-width: 100%;
            width: 100%;
        }
        input:not([type="checkbox"]):not([type="radio"]):focus,
        textarea:focus,
        select:focus {
            outline: none;
            border-color: rgba(95, 227, 197, 0.6);
            box-shadow: 0 0 0 1px rgba(95, 227, 197, 0.35), 0 12px 30px rgba(8, 11, 22, 0.35);
            transform: translateY(-1px);
        }
        input::placeholder,
        textarea::placeholder {
            color: rgba(242, 242, 242, 0.5);
        }
        input[type="color"] {
            padding: 6px;
            min-height: 44px;
            width: 100%;
            background: rgba(12, 14, 20, 0.6);
        }
        input[type="color"]::-webkit-color-swatch {
            border: none;
            border-radius: 10px;
        }
        input[type="color"]::-moz-color-swatch {
            border: none;
            border-radius: 10px;
        }
        .status-pill {
            display: inline-flex;
            align-items: center;
            padding: 6px 14px;
            min-height: 28px;
            border-radius: var(--ds-radius-sm, 3px);
            font-size: 0.82rem;
            line-height: 1.2;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            border: 1px solid rgba(255, 255, 255, 0.16);
            color: rgba(242, 242, 242, 0.8);
            white-space: nowrap;
            flex-shrink: 0;
        }
        .status-pill[data-status="Approved"] {
            border-color: rgba(95, 227, 197, 0.4);
            color: var(--accent-primary);
        }
        .status-pill[data-status="PendingReview"] {
            border-color: rgba(243, 192, 97, 0.4);
            color: var(--accent-warning);
        }
        .status-pill[data-status="Under Review"] {
            border-color: rgba(143, 184, 255, 0.48);
            color: #b8d2ff;
        }
        .status-pill[data-status="Pending"],
        .status-pill[data-status="Processing"],
        .status-pill[data-status="Held"] {
            border-color: rgba(243, 192, 97, 0.4);
            color: var(--accent-warning);
        }
        .status-pill[data-status="RevisionsRequired"],
        .status-pill[data-status="Rejected"],
        .status-pill[data-status="Suspended"],
        .status-pill[data-status="Failed"],
        .status-pill[data-status="Disputed"] {
            border-color: rgba(255, 107, 107, 0.4);
            color: var(--accent-danger);
        }
        .status-pill[data-status="Open"] {
            border-color: rgba(95, 227, 197, 0.4);
            color: var(--accent-primary);
        }
        .status-pill[data-status="Completed"],
        .status-pill[data-status="Released"] {
            border-color: rgba(95, 227, 197, 0.4);
            color: var(--accent-primary);
        }
        .status-pill[data-status="In Review"] {
            border-color: rgba(243, 192, 97, 0.4);
            color: var(--accent-warning);
        }
        .status-pill[data-status="Closed"] {
            border-color: rgba(255, 255, 255, 0.2);
            color: var(--text-subtle);
        }
        .status-pill[data-status="Archived"] {
            border-color: rgba(255, 255, 255, 0.2);
            color: var(--text-subtle);
        }
        .status-pill[data-status="Refunded"],
        .status-pill[data-status="Cancelled"] {
            border-color: rgba(255, 255, 255, 0.2);
            color: var(--text-subtle);
        }
        .status-description {
            margin: 12px 0;
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.98rem;
        }
        .status-feedback {
            margin: 0;
            color: var(--accent-danger);
            font-size: 0.9rem;
        }
        .share-group {
            margin-top: 18px;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .share-hint {
            color: var(--text-subtle);
            font-size: 0.85rem;
        }
        .quick-steps {
            margin: 16px 0 0;
            padding-left: 20px;
            display: grid;
            gap: 6px;
            color: var(--text-muted);
            font-size: 0.92rem;
        }
        .quick-steps li {
            margin: 0;
        }
        .viewer-banner {
            margin: 12px 0 0;
            padding: 12px 16px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.06);
            color: var(--text-muted);
            font-size: 0.9rem;
        }
        .viewer-banner.warning {
            background: rgba(243, 192, 97, 0.12);
            color: var(--accent-warning);
        }
        .viewer-banner.info {
            background: rgba(95, 227, 197, 0.12);
            color: var(--accent-primary);
        }
        .owner-note {
            margin: 12px 0 0;
            font-size: 0.9rem;
            color: var(--text-muted);
        }
        .owner-note.success {
            color: var(--accent-primary);
        }
        .builder-hero {
            margin-bottom: 48px;
        }
        .builder-grid {
            display: grid;
            grid-template-columns: minmax(0, 520px) minmax(0, 1fr);
            gap: 36px;
            align-items: flex-start;
        }
        .builder-form {
            display: flex;
            flex-direction: column;
            gap: 28px;
        }
        .builder-card {
            background: linear-gradient(135deg, rgba(255, 255, 255, 0.03), rgba(255, 255, 255, 0.01));
            border: 1px solid rgba(255, 255, 255, 0.07);
            border-radius: 20px;
            padding: 28px;
            display: flex;
            flex-direction: column;
            gap: 20px;
        }
        .template-toolbar {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            align-items: center;
        }
        .template-toolbar .ghost-button {
            padding: 6px 12px;
            font-size: 0.8rem;
        }
        .markdown-preview-card {
            border: 1px solid rgba(255, 255, 255, 0.1);
            border-radius: 16px;
            padding: 16px;
            background: rgba(255, 255, 255, 0.04);
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .markdown-preview-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 0.9rem;
            color: var(--text-muted);
        }
        .markdown-preview {
            min-height: 120px;
        }
        .draft-banner {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 16px;
            padding: 16px 18px;
            border-radius: 16px;
            border: 1px dashed rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.04);
        }
        .draft-banner .draft-actions {
            display: flex;
            gap: 8px;
            flex-wrap: wrap;
        }
        .host-preview {
            display: none;
            flex-direction: column;
            gap: 6px;
            margin-top: 8px;
        }
        .host-preview img {
            max-width: 180px;
            max-height: 140px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            object-fit: cover;
        }
        .host-preview a {
            color: var(--accent-primary);
            font-size: 0.9rem;
        }
        .builder-card-header h2 {
            margin: 0 0 6px;
            font-size: 1.3rem;
        }
        .builder-card-header .section-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-width: 30px;
            height: 24px;
            margin-right: 6px;
            padding: 0 6px;
            border-radius: 8px;
            border: 1px solid rgba(255, 255, 255, 0.16);
            background: rgba(255, 255, 255, 0.06);
            color: rgba(242, 242, 242, 0.88);
            font-size: 0.72rem;
            letter-spacing: 0.06em;
            vertical-align: middle;
        }
        .builder-card-header p {
            margin: 0;
            color: var(--text-subtle);
            font-size: 1rem;
            line-height: 1.55;
        }
        .admissions-bulletin-card {
            gap: 16px;
        }
        .admissions-bulletin-controls {
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .admissions-bulletin-toolbar {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
        }
        .admissions-bulletin-toolbar .ghost-button {
            padding: 6px 12px;
            font-size: 0.78rem;
        }
        .admissions-bulletin-preview {
            border: 1px solid var(--border-soft);
            border-radius: 12px;
            padding: 16px;
            background: rgba(255, 255, 255, 0.04);
            min-height: 120px;
        }
        .admissions-bulletin-meta {
            color: var(--text-subtle);
            font-size: 0.85rem;
        }
        .admissions-bulletin-card textarea {
            min-height: 160px;
        }
        .admissions-image-preview {
            margin-top: 10px;
            border-radius: 12px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(8, 10, 18, 0.6);
        }
        .admissions-image-preview img {
            width: 100%;
            display: block;
            max-height: 220px;
            object-fit: cover;
        }
        .builder-details {
            border: 1px solid var(--border-soft);
            border-radius: 16px;
            padding: 14px 16px;
            background: rgba(255, 255, 255, 0.03);
        }
        .builder-details summary {
            cursor: pointer;
            font-weight: 600;
            color: var(--text-strong);
        }
        .builder-details summary::marker {
            color: var(--text-muted);
        }
        .builder-details > * + * {
            margin-top: 12px;
        }
        .form-field {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .form-field.checkbox-field {
            flex-direction: row;
            align-items: center;
            gap: 12px;
        }
        .form-field.checkbox-field input[type="checkbox"] {
            width: 18px;
            height: 18px;
            margin: 0;
        }
        .form-field label {
            font-weight: 600;
            font-size: 1rem;
            color: rgba(242, 242, 242, 0.82);
        }
        .form-field label .field-required {
            color: var(--accent-danger);
            margin-left: 4px;
            font-size: 0.78rem;
            font-weight: 600;
        }
        .form-field input,
        .form-field textarea,
        .form-field select {
            background: rgba(255, 255, 255, 0.05);
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 12px;
            padding: 12px 14px;
            color: #f2f2f2;
            font-family: inherit;
            font-size: 1rem;
        }
        .form-field small {
            color: rgba(242, 242, 242, 0.55);
            font-size: 0.9rem;
        }
        .form-hint {
            color: rgba(242, 242, 242, 0.55);
            font-size: 0.82rem;
        }
        .field-row {
            display: flex;
            gap: 8px;
            align-items: center;
        }
        .field-row input,
        .field-row select {
            flex: 1;
        }
        .guild-config {
            display: flex;
            flex-direction: column;
            gap: 28px;
        }
        .guild-config-cards .card {
            gap: 14px;
        }
        .form-status {
            font-size: 0.9rem;
            color: rgba(242, 242, 242, 0.75);
        }
        .activities-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
            gap: 26px;
            align-items: start;
        }
        .activity-callout {
            gap: 18px;
        }
        .activity-form {
            gap: 18px;
            background: linear-gradient(140deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0.02));
            border: 1px solid rgba(255, 255, 255, 0.14);
        }
        .activity-form-header {
            display: flex;
            gap: 16px;
            align-items: flex-start;
            justify-content: space-between;
            flex-wrap: wrap;
        }
        .activity-form-header h3 {
            margin: 6px 0 6px;
            font-size: 1.25rem;
        }
        .activity-eyebrow {
            display: inline-block;
            text-transform: uppercase;
            letter-spacing: 0.32em;
            font-size: 0.7rem;
            color: rgba(95, 227, 197, 0.9);
        }
        .activity-pill {
            align-self: flex-start;
            padding: 6px 12px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(95, 227, 197, 0.35);
            background: rgba(95, 227, 197, 0.12);
            font-size: 0.75rem;
            color: rgba(242, 242, 242, 0.9);
            text-transform: uppercase;
            letter-spacing: 0.12em;
        }
        .activity-form-grid {
            display: grid;
            gap: 12px;
        }
        .activity-preview {
            display: flex;
            gap: 14px;
            align-items: center;
            padding: 12px;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.04);
        }
        .activity-thumbnail {
            width: 140px;
            aspect-ratio: 16 / 9;
            border-radius: 12px;
            overflow: hidden;
            background: linear-gradient(130deg, rgba(255, 255, 255, 0.08), rgba(0, 0, 0, 0.2));
            border: 1px solid rgba(255, 255, 255, 0.12);
            display: flex;
            align-items: center;
            justify-content: center;
        }
        .activity-thumbnail img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: none;
        }
        .activity-thumbnail-placeholder {
            text-transform: uppercase;
            letter-spacing: 0.22em;
            font-size: 0.68rem;
            color: rgba(242, 242, 242, 0.62);
            text-align: center;
            padding: 8px;
            display: flex;
            align-items: center;
            justify-content: center;
            width: 100%;
            height: 100%;
        }
        .activity-preview-meta {
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .activity-preview-meta strong {
            font-size: 1rem;
        }
        .activity-preview-meta span {
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.9rem;
        }
        @media (max-width: 720px) {
            .activity-preview {
                flex-direction: column;
                align-items: stretch;
            }
            .activity-thumbnail {
                width: 100%;
            }
        }
        .vindevs-shell {
            --stl-black: #0a0a0b;
            --stl-dark: #121319;
            --stl-red: #b01522;
            --stl-red-bright: #e11d48;
            --stl-white: #fdf7f2;
            --stl-line: rgba(255, 255, 255, 0.12);
            --stl-body: "Neue Haas Grotesk", "Manrope", "Segoe UI", sans-serif;
            --stl-display: "Publico", "Sora", "Manrope", serif;
            margin-left: calc(50% - 50vw);
            margin-right: calc(50% - 50vw);
            width: 100vw;
            padding: 64px 0 84px;
            background:
                radial-gradient(900px 360px at 8% 0%, rgba(225, 29, 72, 0.2), transparent 65%),
                radial-gradient(800px 440px at 92% 0%, rgba(15, 76, 129, 0.22), transparent 68%),
                linear-gradient(160deg, #0a0a0b 0%, #141822 55%, #0a0a0b 100%);
            color: var(--stl-white);
            position: relative;
            overflow: hidden;
        }
        .vindevs-shell::before {
            content: "";
            position: absolute;
            inset: 0;
            background:
                repeating-linear-gradient(
                    120deg,
                    rgba(255, 255, 255, 0.04),
                    rgba(255, 255, 255, 0.04) 1px,
                    transparent 1px,
                    transparent 120px
                ),
                linear-gradient(0deg, rgba(0, 0, 0, 0.4), transparent 40%);
            opacity: 0.6;
            pointer-events: none;
        }
        .vindevs-inner {
            max-width: 1200px;
            margin: 0 auto;
            padding: 0 22px;
            position: relative;
            z-index: 1;
            display: flex;
            flex-direction: column;
            gap: 48px;
        }
        .vindevs-shell * {
            font-family: var(--stl-body);
        }
        .vindevs-shell h1,
        .vindevs-shell h2,
        .vindevs-shell h3 {
            font-family: var(--stl-display);
            letter-spacing: -0.02em;
        }
        .stl-hero {
            display: grid;
            grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
            gap: 36px;
            align-items: stretch;
        }
        .stl-hero-content p {
            color: rgba(253, 247, 242, 0.76);
            line-height: 1.7;
            max-width: 520px;
        }
        .stl-hero-content h1 {
            font-size: clamp(2.6rem, 3.8vw, 3.6rem);
            margin: 12px 0 12px;
        }
        .stl-hero-media {
            min-height: 320px;
            border-radius: 24px;
            background: linear-gradient(135deg, rgba(225, 29, 72, 0.32), rgba(10, 14, 20, 0.95));
            border: 1px solid rgba(255, 255, 255, 0.14);
            position: relative;
            overflow: hidden;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 24px;
        }
        .stl-hero-media img {
            width: 100%;
            height: 100%;
            object-fit: contain;
            position: relative;
            z-index: 1;
        }
        .stl-hero-media span {
            position: relative;
            z-index: 1;
            width: 120px;
            height: 120px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.35);
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 2.1rem;
            font-weight: 700;
            color: rgba(255, 255, 255, 0.9);
            background: rgba(10, 12, 18, 0.7);
        }
        .stl-hero-media::after {
            content: "";
            position: absolute;
            inset: 0;
            background:
                linear-gradient(110deg, rgba(255, 255, 255, 0.12), transparent 55%),
                radial-gradient(60% 80% at 20% 20%, rgba(255, 255, 255, 0.2), transparent 60%);
            opacity: 0.6;
            z-index: 0;
        }
        .stl-eyebrow {
            text-transform: uppercase;
            letter-spacing: 0.32em;
            font-size: 0.72rem;
            color: rgba(225, 29, 72, 0.9);
        }
        .stl-hero-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            margin: 18px 0 8px;
        }
        .stl-hero-metrics {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
            gap: 12px;
            margin-top: 18px;
        }
        .stl-metric {
            padding: 12px 14px;
            border-radius: 16px;
            border: 1px solid var(--stl-line);
            background: rgba(10, 12, 18, 0.6);
        }
        .stl-metric span {
            display: block;
            text-transform: uppercase;
            letter-spacing: 0.22em;
            font-size: 0.7rem;
            color: rgba(255, 255, 255, 0.6);
            margin-bottom: 4px;
        }
        .stl-metric strong {
            font-size: 1.05rem;
        }
        .stl-section {
            display: flex;
            flex-direction: column;
            gap: 18px;
        }
        .stl-split {
            display: grid;
            grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.8fr);
            gap: 32px;
            align-items: start;
        }
        .stl-lead {
            font-size: 1.05rem;
            color: rgba(255, 255, 255, 0.78);
            line-height: 1.7;
        }
        .stl-module-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 16px;
        }
        .stl-module {
            padding: 16px;
            border-radius: 16px;
            border: 1px solid var(--stl-line);
            background: rgba(14, 16, 22, 0.75);
        }
        .stl-detail-card {
            padding: 22px;
            border-radius: 20px;
            border: 1px solid var(--stl-line);
            background: rgba(8, 10, 14, 0.82);
            box-shadow: 0 22px 60px rgba(0, 0, 0, 0.45);
        }
        .stl-detail-list {
            display: grid;
            gap: 12px;
            margin: 18px 0 0;
        }
        .stl-detail-list div {
            display: flex;
            justify-content: space-between;
            gap: 12px;
            border-bottom: 1px solid rgba(255, 255, 255, 0.08);
            padding-bottom: 8px;
        }
        .stl-detail-list div:last-child {
            border-bottom: none;
        }
        .stl-detail-list dt {
            text-transform: uppercase;
            letter-spacing: 0.22em;
            font-size: 0.72rem;
            color: rgba(255, 255, 255, 0.55);
        }
        .stl-detail-list dd {
            margin: 0;
            font-size: 0.95rem;
        }
        .stl-detail-actions {
            margin-top: 18px;
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
        }
        .stl-role-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 16px;
        }
        .stl-role-card {
            padding: 18px;
            border-radius: 16px;
            border: 1px solid rgba(225, 29, 72, 0.25);
            background: rgba(12, 14, 20, 0.7);
        }
        .stl-chip-grid {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
        }
        .stl-chip {
            padding: 8px 14px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(225, 29, 72, 0.3);
            background: rgba(225, 29, 72, 0.12);
            font-size: 0.85rem;
        }
        .stl-cta {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 24px;
            padding: 24px;
            border-radius: 24px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: linear-gradient(120deg, rgba(225, 29, 72, 0.2), rgba(8, 10, 14, 0.8));
        }
        .stl-cta-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
        }
        .stl-subtle {
            color: rgba(255, 255, 255, 0.72);
        }
        .vindevs-shell .button {
            border-radius: var(--ds-radius-sm, 3px);
            background: var(--stl-red);
            border: 1px solid rgba(225, 29, 72, 0.6);
            color: #fff;
        }
        .vindevs-shell .button-ghost {
            background: transparent;
            border: 1px solid rgba(255, 255, 255, 0.3);
            color: var(--stl-white);
        }
        .vindevs-shell .button:hover {
            transform: translateY(-1px);
            box-shadow: 0 12px 28px rgba(225, 29, 72, 0.25);
        }
        .smarty-shell {
            --smarty-blue: #93deff;
            --smarty-white: #f7f7f7;
            --smarty-ink: #323643;
            --smarty-text: #93deff;
            --smarty-text-soft: rgba(147, 222, 255, 0.72);
            --smarty-border: rgba(247, 247, 247, 0.18);
            margin-left: calc(50% - 50vw);
            margin-right: calc(50% - 50vw);
            width: 100vw;
            padding: 70px 0 84px;
            background:
                radial-gradient(900px 420px at 85% -10%, rgba(147, 222, 255, 0.18), transparent 62%),
                linear-gradient(160deg, #323643 0%, rgba(50, 54, 67, 0.92) 55%, #323643 100%);
            color: var(--smarty-text);
            position: relative;
            overflow: hidden;
        }
        .smarty-shell::before {
            content: "";
            position: absolute;
            inset: 0;
            background:
                repeating-linear-gradient(
                    90deg,
                    rgba(247, 247, 247, 0.08),
                    rgba(247, 247, 247, 0.08) 1px,
                    transparent 1px,
                    transparent 120px
                ),
                repeating-linear-gradient(
                    0deg,
                    rgba(147, 222, 255, 0.08),
                    rgba(147, 222, 255, 0.08) 1px,
                    transparent 1px,
                    transparent 120px
                );
            opacity: 0.4;
            pointer-events: none;
        }
        .smarty-inner {
            max-width: 1200px;
            margin: 0 auto;
            padding: 0 24px;
            position: relative;
            z-index: 1;
            display: flex;
            flex-direction: column;
            gap: 46px;
        }
        .smarty-shell * {
            font-family: var(--font-sans);
        }
        .smarty-hero {
            display: grid;
            grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.8fr);
            gap: 28px;
            align-items: start;
            padding: 26px;
            border-radius: 24px;
            border: 1px solid var(--smarty-border);
            background: rgba(50, 54, 67, 0.86);
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
        }
        .smarty-hero-brand {
            display: grid;
            grid-template-columns: 120px minmax(0, 1fr);
            gap: 22px;
            align-items: start;
        }
        .smarty-logo {
            width: 120px;
            height: 120px;
            border-radius: 24px;
            border: 2px solid rgba(147, 222, 255, 0.4);
            background: rgba(50, 54, 67, 0.7);
            display: flex;
            align-items: center;
            justify-content: center;
            overflow: hidden;
        }
        .smarty-logo img {
            width: 100%;
            height: 100%;
            object-fit: contain;
        }
        .smarty-logo span {
            font-size: 2rem;
            font-weight: 700;
            color: var(--smarty-text);
        }
        .smarty-eyebrow {
            text-transform: uppercase;
            letter-spacing: 0.28em;
            font-size: 0.7rem;
            color: var(--smarty-text-soft);
        }
        .smarty-hero h1 {
            margin: 10px 0 12px;
            font-size: clamp(2.4rem, 3.6vw, 3.2rem);
            color: var(--smarty-text);
        }
        .smarty-hero p {
            color: var(--smarty-text-soft);
            line-height: 1.7;
        }
        .smarty-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            margin-top: 16px;
        }
        .smarty-hero-stats {
            display: grid;
            gap: 12px;
        }
        .smarty-stat {
            padding: 16px;
            border-radius: 16px;
            border: 1px solid var(--smarty-border);
            background: rgba(50, 54, 67, 0.88);
            box-shadow: 0 16px 30px rgba(0, 0, 0, 0.35);
        }
        .smarty-stat span {
            display: block;
            text-transform: uppercase;
            letter-spacing: 0.2em;
            font-size: 0.68rem;
            color: var(--smarty-text-soft);
        }
        .smarty-section {
            display: flex;
            flex-direction: column;
            gap: 18px;
        }
        .smarty-board {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            gap: 16px;
        }
        .smarty-panel {
            padding: 18px;
            border-radius: 16px;
            border: 2px solid rgba(147, 222, 255, 0.25);
            background: rgba(50, 54, 67, 0.78);
        }
        .smarty-split {
            display: grid;
            grid-template-columns: minmax(0, 1fr) minmax(0, 0.7fr);
            gap: 24px;
            align-items: stretch;
        }
        .smarty-stack {
            display: flex;
            flex-direction: column;
            gap: 16px;
        }
        .smarty-detail {
            display: grid;
            gap: 10px;
        }
        .smarty-detail div {
            display: flex;
            justify-content: space-between;
            gap: 12px;
            padding-bottom: 6px;
            border-bottom: 1px solid rgba(147, 222, 255, 0.22);
        }
        .smarty-detail span {
            text-transform: uppercase;
            letter-spacing: 0.2em;
            font-size: 0.7rem;
            color: var(--smarty-text-soft);
        }
        .smarty-cta {
            padding: 22px;
            border-radius: 20px;
            border: 2px solid rgba(147, 222, 255, 0.35);
            background: linear-gradient(140deg, rgba(50, 54, 67, 0.94), rgba(50, 54, 67, 0.7));
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .smarty-chip-grid {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
        }
        .smarty-chip {
            padding: 8px 14px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(147, 222, 255, 0.35);
            background: rgba(147, 222, 255, 0.12);
            font-size: 0.85rem;
            color: var(--smarty-text);
        }
        .smarty-subtle {
            color: var(--smarty-text-soft);
        }
        .smarty-shell .button {
            background: transparent;
            color: var(--smarty-text);
            border: 2px solid var(--smarty-text);
            border-radius: var(--ds-radius-sm, 3px);
        }
        .smarty-shell .button-ghost {
            background: transparent;
            color: var(--smarty-text);
            border: 1px solid rgba(247, 247, 247, 0.5);
        }
        .smarty-shell .button:hover {
            background: rgba(147, 222, 255, 0.12);
            box-shadow: 0 12px 26px rgba(147, 222, 255, 0.18);
            transform: translateY(-1px);
        }
        .vuuk-shell {
            margin-left: calc(50% - 50vw);
            margin-right: calc(50% - 50vw);
            width: 100vw;
            padding: 70px 0 90px;
            background: #000;
            color: #fff;
            position: relative;
        }
        .vuuk-inner {
            max-width: 1100px;
            margin: 0 auto;
            padding: 0 24px;
            display: flex;
            flex-direction: column;
            gap: 40px;
        }
        .vuuk-shell * {
            font-family: var(--font-terminal);
        }
        .vuuk-hero {
            display: flex;
            flex-wrap: wrap;
            gap: 28px;
            justify-content: space-between;
            align-items: flex-start;
        }
        .vuuk-title {
            max-width: 520px;
        }
        .vuuk-eyebrow {
            text-transform: uppercase;
            letter-spacing: 0.35em;
            font-size: 0.72rem;
            color: rgba(255, 255, 255, 0.6);
        }
        .vuuk-title h1 {
            margin: 12px 0 12px;
            font-size: clamp(2.6rem, 4vw, 3.4rem);
            letter-spacing: 0.04em;
        }
        .vuuk-title p {
            color: rgba(255, 255, 255, 0.72);
            line-height: 1.7;
        }
        .vuuk-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            margin-top: 18px;
        }
        .vuuk-logo {
            width: 160px;
            height: 160px;
            border-radius: 12px;
            border: 2px solid #fff;
            display: flex;
            align-items: center;
            justify-content: center;
            overflow: hidden;
        }
        .vuuk-logo img {
            width: 100%;
            height: 100%;
            object-fit: contain;
        }
        .vuuk-logo span {
            font-size: 2rem;
        }
        .vuuk-line {
            height: 1px;
            background: rgba(255, 255, 255, 0.2);
        }
        .vuuk-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 16px;
        }
        .vuuk-stat {
            padding: 14px;
            border: 1px solid rgba(255, 255, 255, 0.3);
        }
        .vuuk-stat span {
            display: block;
            text-transform: uppercase;
            letter-spacing: 0.2em;
            font-size: 0.68rem;
            color: rgba(255, 255, 255, 0.6);
        }
        .vuuk-section {
            display: flex;
            flex-direction: column;
            gap: 16px;
        }
        .vuuk-principles {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 16px;
        }
        .vuuk-principles div {
            border: 1px solid rgba(255, 255, 255, 0.3);
            padding: 16px;
        }
        .vuuk-roster {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
        }
        .vuuk-chip {
            padding: 6px 12px;
            border: 1px solid #fff;
            font-size: 0.85rem;
        }
        .vuuk-cta {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: space-between;
            gap: 16px;
            padding: 18px;
            border: 1px solid #fff;
        }
        .vuuk-subtle {
            color: rgba(255, 255, 255, 0.65);
        }
        .vuuk-shell .button {
            border-radius: 0;
            background: #fff;
            color: #000;
            border: 1px solid #fff;
        }
        .vuuk-shell .button-ghost {
            background: transparent;
            color: #fff;
            border: 1px solid #fff;
        }
        .vuuk-shell .button:hover {
            transform: translateY(-1px);
        }
        @media (max-width: 900px) {
            .stl-hero,
            .stl-split {
                grid-template-columns: 1fr;
            }
            .stl-cta {
                flex-direction: column;
                align-items: flex-start;
            }
            .smarty-hero,
            .smarty-split {
                grid-template-columns: 1fr;
            }
            .smarty-hero-brand {
                grid-template-columns: 1fr;
            }
            .vuuk-hero {
                flex-direction: column;
                align-items: flex-start;
            }
            .vuuk-logo {
                width: 140px;
                height: 140px;
            }
        }
        .tag-editor {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            padding: 8px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.04);
            border: 1px dashed rgba(255, 255, 255, 0.12);
        }
        .tag-chip-container {
            display: flex;
            gap: 8px;
            flex-wrap: wrap;
        }
        .tag-chip,
        .preview-chip {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 6px 14px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.08);
            font-size: 0.85rem;
        }
        .preview-chip.muted {
            background: rgba(255, 255, 255, 0.04);
            color: rgba(242, 242, 242, 0.7);
        }
        .tag-chip-remove {
            background: transparent;
            border: none;
            color: rgba(242, 242, 242, 0.6);
            cursor: pointer;
            font-size: 0.85rem;
        }
        .empty-chip {
            font-size: 0.85rem;
            color: rgba(242, 242, 242, 0.55);
        }
        .family-panel {
            gap: 18px;
        }
        .family-summary {
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .family-summary-row {
            display: flex;
            align-items: flex-start;
            gap: 14px;
            flex-wrap: wrap;
        }
        .family-summary-label {
            font-size: 0.72rem;
            text-transform: uppercase;
            letter-spacing: 0.2em;
            color: rgba(242, 242, 242, 0.6);
            min-width: 90px;
        }
        .family-chip-container {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
        }
        .family-chip {
            display: inline-flex;
            align-items: center;
            gap: 10px;
            padding: 6px 12px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(95, 227, 197, 0.08);
            border: 1px solid rgba(95, 227, 197, 0.2);
            color: rgba(242, 242, 242, 0.9);
            font-size: 0.85rem;
        }
        .family-chip.neutral {
            background: rgba(255, 255, 255, 0.06);
            border-color: rgba(255, 255, 255, 0.12);
        }
        .family-chip-text {
            display: flex;
            flex-direction: column;
            gap: 2px;
            line-height: 1.1;
        }
        .family-chip-name {
            font-weight: 600;
        }
        .family-chip-meta {
            font-size: 0.72rem;
            color: rgba(242, 242, 242, 0.6);
            text-transform: uppercase;
            letter-spacing: 0.08em;
        }
        .family-avatar {
            width: 26px;
            height: 26px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.12);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 0.75rem;
            font-weight: 600;
        }
        .family-avatar img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            border-radius: var(--ds-radius-sm, 3px);
        }
        .family-tree-image-wrap {
            width: 100%;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: radial-gradient(circle at top, rgba(95, 227, 197, 0.08), rgba(12, 16, 32, 0.6));
            padding: 12px;
            box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.04);
        }
        .family-tree-image {
            width: 100%;
            height: auto;
            display: block;
            border-radius: 12px;
        }
        .media-builder,
        .link-builder {
            display: flex;
            flex-direction: column;
            gap: 16px;
        }
        .media-inputs,
        .link-inputs {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
            gap: 12px;
        }
        .media-upload {
            border: 1px dashed rgba(255, 255, 255, 0.12);
            border-radius: 12px;
            padding: 16px;
            background: rgba(255, 255, 255, 0.03);
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .media-upload-row {
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .media-upload-row small {
            color: rgba(242, 242, 242, 0.6);
            line-height: 1.4;
        }
        .media-upload-status {
            font-size: 0.85rem;
            margin: 0;
            color: rgba(242, 242, 242, 0.7);
        }
        .select-panel {
            position: relative;
            display: flex;
            flex-direction: column;
            gap: 6px;
            z-index: var(--layer-popover);
            width: 100%;
            min-width: 0;
            max-width: 100%;
        }
        .select-panel[data-open="true"] {
            z-index: calc(var(--layer-popover) + 1);
        }
        .select-panel[data-disabled="true"] {
            opacity: 0.5;
            cursor: not-allowed;
        }
        .select-panel-trigger {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            width: 100%;
            min-width: 0;
            max-width: 100%;
            box-sizing: border-box;
            padding: 12px 16px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(13, 14, 20, 0.7);
            color: rgba(242, 242, 242, 0.92);
            font-size: 0.95rem;
            font-weight: 500;
            transition: border 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
        }
        .select-panel-trigger:hover {
            border-color: rgba(255, 255, 255, 0.28);
            box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.14), 0 6px 16px rgba(8, 12, 18, 0.4);
        }
        .select-panel[data-open="true"] .select-panel-trigger {
            border-color: rgba(255, 255, 255, 0.38);
            background: rgba(14, 16, 24, 0.92);
            box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.2), 0 14px 28px rgba(8, 10, 20, 0.55);
        }
        .select-panel-value {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            flex: 1;
            min-width: 0;
        }
        .select-panel-value.select-panel-placeholder {
            color: rgba(242, 242, 242, 0.5);
        }
        .select-panel-caret {
            font-size: 0.8rem;
            color: rgba(242, 242, 242, 0.6);
            transition: transform 0.18s ease;
        }
        .select-panel[data-open="true"] .select-panel-caret {
            transform: rotate(180deg);
        }
        .select-panel-options {
            position: absolute;
            top: calc(100% + 8px);
            left: 0;
            right: 0;
            background: rgba(10, 12, 20, 0.95);
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 16px;
            padding: 10px;
            box-shadow: 0 20px 44px rgba(6, 10, 22, 0.55);
            display: none;
            flex-direction: column;
            gap: 8px;
            width: 100%;
            min-width: 100%;
            max-width: 100%;
            box-sizing: border-box;
            overflow: hidden;
            z-index: calc(var(--layer-popover) + 2);
            backdrop-filter: blur(10px);
        }
        .select-panel-search[hidden] {
            display: none !important;
        }
        .select-panel-search {
            position: sticky;
            top: 0;
            z-index: 1;
            padding-bottom: 6px;
            background: linear-gradient(180deg, rgba(10, 12, 20, 0.98), rgba(10, 12, 20, 0.88));
        }
        .select-panel-search-input {
            width: 100%;
            min-height: 42px;
            box-sizing: border-box;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(18, 21, 31, 0.92);
            color: rgba(242, 242, 242, 0.92);
            padding: 10px 12px;
            font-size: 0.92rem;
        }
        .select-panel-search-input::placeholder {
            color: rgba(242, 242, 242, 0.48);
        }
        .select-panel-search-input:focus-visible {
            outline: 2px solid var(--focus-ring);
            outline-offset: 2px;
        }
        .select-panel-options-list {
            display: flex;
            flex-direction: column;
            gap: 4px;
            max-height: 260px;
            overflow-y: auto;
            min-width: 0;
            overscroll-behavior: contain;
        }
        .select-panel-empty {
            padding: 10px 12px 4px;
            color: rgba(242, 242, 242, 0.56);
            font-size: 0.88rem;
        }
        .select-panel-trigger:focus-visible {
            outline: 2px solid var(--focus-ring);
            outline-offset: 2px;
        }
        .select-panel[data-open="true"] .select-panel-options {
            display: flex;
            animation: select-panel-fade-in 0.18s ease-out;
        }
        .select-panel-option {
            border: none;
            border-radius: 12px;
            background: transparent;
            color: rgba(242, 242, 242, 0.86);
            font-size: 0.92rem;
            padding: 10px 12px;
            text-align: left;
            display: flex;
            gap: 12px;
            align-items: center;
            justify-content: space-between;
            width: 100%;
            min-width: 0;
            box-sizing: border-box;
            cursor: pointer;
            transition: background 0.15s ease, color 0.15s ease, transform 0.15s ease;
        }
        .select-panel-option[hidden] {
            display: none !important;
        }
        .select-panel-option-label {
            flex: 1;
            min-width: 0;
            overflow-wrap: anywhere;
            line-height: 1.4;
        }
        .select-panel-option:hover,
        .select-panel-option.is-active {
            background: rgba(255, 255, 255, 0.12);
            color: rgba(242, 242, 242, 0.95);
        }
        .select-panel-option[aria-selected="true"]::after {
            content: "✔";
            font-size: 0.75rem;
            color: rgba(242, 242, 242, 0.9);
        }
        .select-panel-option:disabled {
            opacity: 0.45;
            cursor: not-allowed;
        }
        @keyframes select-panel-fade-in {
            from {
                opacity: 0;
                transform: translateY(-6px);
            }
            to {
                opacity: 1;
                transform: translateY(0);
            }
        }
        .media-list,
        .link-list {
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .media-card {
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 20px;
            overflow: hidden;
            background: rgba(255, 255, 255, 0.02);
            display: flex;
            flex-direction: column;
            box-shadow: 0 16px 34px rgba(6, 10, 22, 0.26);
            transition: transform 0.2s ease, box-shadow 0.2s ease;
        }
        .media-card:hover {
            transform: translateY(-3px);
            box-shadow: 0 20px 40px rgba(6, 10, 22, 0.34);
        }
        .media-card-model {
            padding: 0;
        }
        .media-card-model .model-three-frame {
            position: relative;
            width: 100%;
            aspect-ratio: 16 / 10;
            background: radial-gradient(circle at 20% -10%, rgba(255,255,255,0.14) 0%, rgba(13,15,23,0.9) 55%), radial-gradient(circle at 80% 120%, rgba(255,255,255,0.08) 0%, rgba(13,15,23,0.92) 50%), rgba(13, 15, 23, 0.94);
            overflow: hidden;
        }
        .media-card-model figcaption {
            padding: 16px 20px 0;
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.85rem;
        }
        .media-card-video .media-video-frame {
            position: relative;
            width: 100%;
            aspect-ratio: 16 / 9;
            background: radial-gradient(circle at 18% 12%, rgba(255,255,255,0.12) 0%, rgba(13,15,23,0.88) 60%), rgba(13, 15, 23, 0.92);
            overflow: hidden;
        }
        .media-card-video video,
        .media-card-video iframe {
            width: 100%;
            height: 100%;
            display: block;
            border: 0;
        }
        .media-card-video figcaption {
            padding: 16px 20px 20px;
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.85rem;
        }
        .model-control-row {
            display: flex;
            justify-content: flex-end;
            padding: 16px 20px 20px;
        }
        .model-three-toolbar {
            pointer-events: none;
            position: absolute;
            left: 16px;
            right: 16px;
            bottom: 16px;
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            align-items: center;
            justify-content: space-between;
        }
        .model-three-toolbar .model-three-buttons {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            pointer-events: all;
        }
        .model-three-button {
            background: rgba(255, 255, 255, 0.08);
            border: 1px solid rgba(255, 255, 255, 0.18);
            color: #f2f2f2;
            border-radius: var(--ds-radius-sm, 3px);
            padding: 6px 14px;
            font-size: 0.82rem;
            font-weight: 500;
            transition: background 0.2s ease, border 0.2s ease, transform 0.2s ease;
            cursor: pointer;
        }
        .model-three-button:hover,
        .model-three-button:focus-visible {
            background: rgba(255, 255, 255, 0.16);
            border-color: rgba(255, 255, 255, 0.28);
            transform: translateY(-1px);
        }
        .model-three-button:active {
            transform: translateY(0);
        }
        .model-three-button[aria-pressed="false"] {
            background: rgba(255, 255, 255, 0.04);
            color: rgba(242, 242, 242, 0.72);
        }
        .model-three-frame.is-light .model-three-button {
            background: rgba(0, 0, 0, 0.08);
            border: 1px solid rgba(0, 0, 0, 0.12);
            color: #0d0f17;
        }
        .model-three-frame.is-light .model-three-button[aria-pressed="false"] {
            background: rgba(0, 0, 0, 0.04);
            color: rgba(13, 15, 23, 0.8);
        }
        .model-three-hint {
            pointer-events: none;
            margin-left: auto;
            font-size: 0.78rem;
            color: rgba(242, 242, 242, 0.6);
            text-align: right;
        }
        .model-three-frame.is-light .model-three-hint {
            color: rgba(13, 15, 23, 0.7);
        }
        .model-three-frame.has-fallback canvas {
            opacity: 0;
            pointer-events: none;
        }
        .model-three-frame.has-fallback .model-three-toolbar,
        .model-three-frame.has-fallback .model-three-status {
            opacity: 0;
            pointer-events: none;
        }
        .model-three-frame.has-fallback .model-three-fallback {
            display: flex;
        }
        .model-three-fallback {
            position: absolute;
            inset: 0;
            display: none;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 16px;
            text-align: center;
            color: rgba(242, 242, 242, 0.8);
            padding: 20px;
            background: radial-gradient(circle at 50% 30%, rgba(255,255,255,0.12), rgba(13,15,23,0.92));
        }
        .model-three-fallback-media {
            width: min(240px, 80%);
            aspect-ratio: 4 / 3;
            border-radius: 16px;
            border: 1px dashed rgba(255, 255, 255, 0.2);
            background:
                radial-gradient(circle at 20% 20%, rgba(127, 184, 255, 0.45), rgba(13, 15, 23, 0.92)),
                radial-gradient(circle at 80% 80%, rgba(255, 197, 126, 0.2), rgba(13, 15, 23, 0.9));
            box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.06), 0 16px 30px rgba(3, 6, 14, 0.45);
            background-size: cover;
            background-position: center;
            position: relative;
            overflow: hidden;
        }
        .model-three-fallback-media::after {
            content: "3D";
            position: absolute;
            inset: auto 14px 12px auto;
            font-size: 0.72rem;
            letter-spacing: 0.2em;
            text-transform: uppercase;
            padding: 4px 8px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(12, 14, 20, 0.7);
            border: 1px solid rgba(255, 255, 255, 0.2);
        }
        .model-three-fallback-body {
            display: flex;
            flex-direction: column;
            gap: 8px;
            max-width: 320px;
        }
        .model-three-fallback-body strong {
            font-size: 1rem;
            letter-spacing: 0.02em;
        }
        .model-three-fallback a {
            color: #7fb8ff;
            text-decoration: underline;
        }
        @media (max-width: 640px) {
            .model-three-toolbar {
                flex-direction: column;
                align-items: stretch;
                gap: 10px;
            }
            .model-three-toolbar .model-three-buttons {
                justify-content: flex-start;
            }
            .model-three-hint {
                text-align: left;
            }
        }
        .model-viewer-overlay .model-viewer-modal {
            max-width: 880px;
            width: calc(100% - 40px);
            padding: 0;
            background: rgba(18, 18, 18, 0.95);
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 24px;
            overflow: hidden;
        }
        .model-viewer-overlay .model-backdrop,
        .model-viewer-overlay .modal-backdrop {
            backdrop-filter: blur(6px);
        }
        .model-viewer-modal .modal-close {
            position: absolute;
            top: 14px;
            right: 18px;
            z-index: 2;
            background: rgba(0,0,0,0.45);
            border-radius: var(--ds-radius-sm, 3px);
            width: 32px;
            height: 32px;
            display: flex;
            align-items: center;
            justify-content: center;
            border: 1px solid rgba(255,255,255,0.2);
        }
        .model-viewer-modal .model-three-frame {
            width: 100%;
            height: min(70vh, 640px);
            aspect-ratio: auto;
            border-radius: 0;
        }
        .model-three-frame canvas {
            width: 100% !important;
            height: 100% !important;
            display: block;
        }
        .model-three-status {
            position: absolute;
            left: 16px;
            bottom: calc(16px + 52px);
            padding: 10px 16px;
            border-radius: 12px;
            background: rgba(10, 12, 20, 0.78);
            border: 1px solid rgba(255, 255, 255, 0.12);
            font-size: 0.82rem;
            color: rgba(242, 242, 242, 0.86);
            display: none;
            align-items: center;
            gap: 8px;
            pointer-events: none;
        }
        .model-three-status[data-tone="error"] {
            border-color: rgba(255, 107, 107, 0.4);
            color: var(--accent-danger);
        }
        .model-three-status[data-tone="info"] {
            border-color: rgba(226, 182, 122, 0.2);
            color: var(--accent-secondary);
        }
        .model-modal-caption {
            padding: 18px 24px 24px;
            margin: 0;
            color: rgba(242, 242, 242, 0.78);
            font-size: 0.92rem;
            border-top: 1px solid rgba(255, 255, 255, 0.08);
            background: rgba(12, 14, 20, 0.85);
        }
        .media-thumb {
            width: 100%;
            background: rgba(255, 255, 255, 0.04);
            position: relative;
            display: flex;
            align-items: center;
            justify-content: center;
            min-height: 180px;
        }
        .media-thumb img {
            width: 100%;
            height: 200px;
            object-fit: cover;
            display: block;
        }
        .media-thumb video {
            width: 100%;
            height: 200px;
            object-fit: cover;
            display: block;
            background: rgba(11, 14, 22, 0.9);
        }
        .media-thumb audio {
            width: calc(100% - 28px);
            margin: 14px;
            display: block;
        }
        .case-status {
            display: inline-flex;
            align-items: center;
            padding: 6px 16px;
            border-radius: var(--ds-radius-sm, 3px);
            font-size: 0.82rem;
            letter-spacing: 0.05em;
            text-transform: uppercase;
            border: 1px solid rgba(255, 255, 255, 0.12);
        }
        .case-status-success {
            border-color: color-mix(in oklab, var(--ds-success) 40%, transparent);
            color: var(--ds-success);
        }
        .case-status-warning {
            border-color: color-mix(in oklab, var(--ds-warning) 40%, transparent);
            color: var(--ds-warning);
        }
        .case-status-danger {
            border-color: color-mix(in oklab, var(--ds-danger) 40%, transparent);
            color: var(--ds-danger);
        }
        .case-status-info {
            border-color: var(--ds-border-strong);
            color: var(--ds-text-muted);
        }
        .case-summary-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            gap: 18px;
        }
        .case-summary-card {
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            padding: 18px;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .case-summary-meta {
            color: rgba(242, 242, 242, 0.65);
            font-size: 0.85rem;
        }
        .case-summary-pair {
            display: flex;
            gap: 14px;
            flex-wrap: wrap;
        }
        .case-summary-pair div {
            display: flex;
            flex-direction: column;
            gap: 4px;
            font-size: 0.9rem;
        }
        .case-callout {
            margin: 0 0 16px;
            padding: 14px 16px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.04);
            color: rgba(242, 242, 242, 0.74);
            font-size: 0.9rem;
        }
        .case-message-feed {
            display: flex;
            flex-direction: column;
            gap: 14px;
            max-height: 480px;
            overflow-y: auto;
            padding-right: 4px;
        }
        .case-message {
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            padding: 14px 16px;
            display: flex;
            align-items: flex-start;
            gap: 12px;
        }
        .case-message-self {
            border-color: rgba(22, 245, 155, 0.4);
            background: rgba(22, 245, 155, 0.08);
        }
        .case-message-avatar {
            width: 42px;
            height: 42px;
            border-radius: 12px;
            overflow: hidden;
            flex: 0 0 42px;
            border: 1px solid rgba(255, 255, 255, 0.16);
            background: rgba(255, 255, 255, 0.06);
        }
        .case-message-avatar img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        .case-message-body {
            flex: 1;
            min-width: 0;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .case-message-meta {
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 0.85rem;
            color: rgba(242, 242, 242, 0.6);
            gap: 12px;
        }
        .case-message-meta-main {
            display: inline-flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 8px;
            font-weight: 600;
            color: rgba(242, 242, 242, 0.84);
        }
        .case-message-meta-main code {
            font-size: 0.8rem;
            opacity: 0.8;
        }
        .case-message-role-badge {
            display: inline-flex;
            align-items: center;
            height: 20px;
            padding: 0 8px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(96, 237, 205, 0.35);
            background: rgba(42, 133, 115, 0.2);
            color: #7af5d5;
            font-size: 0.72rem;
            letter-spacing: 0.04em;
            text-transform: uppercase;
        }
        .case-message p {
            margin: 0;
            white-space: pre-wrap;
            color: rgba(242, 242, 242, 0.86);
            line-height: 1.55;
            font-size: 0.98rem;
        }
        .case-message-reply {
            display: flex;
            flex-direction: column;
            gap: 4px;
            padding: 10px 12px;
            border-radius: 10px;
            border-left: 2px solid rgba(96, 237, 205, 0.52);
            background: rgba(255, 255, 255, 0.03);
        }
        .case-message-reply strong {
            font-size: 0.82rem;
            color: rgba(242, 242, 242, 0.86);
            letter-spacing: 0.01em;
        }
        .case-message-reply span {
            font-size: 0.84rem;
            color: rgba(242, 242, 242, 0.66);
            line-height: 1.45;
        }
        .case-message-attachments {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            margin-top: 2px;
        }
        .case-message-image {
            width: 120px;
            height: 84px;
            border-radius: 10px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.04);
            display: block;
        }
        .case-message-image img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        .case-message-file {
            display: inline-flex;
            align-items: center;
            min-height: 34px;
            padding: 0 12px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(96, 237, 205, 0.35);
            background: rgba(42, 133, 115, 0.16);
            color: #c6fff0;
            text-decoration: none;
            font-size: 0.82rem;
            font-weight: 600;
            letter-spacing: 0.01em;
        }
        .case-message-reactions {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin-top: 2px;
        }
        .case-reaction-pill {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            border-radius: var(--ds-radius-sm, 3px);
            padding: 4px 10px;
            border: 1px solid rgba(255, 255, 255, 0.18);
            background: rgba(255, 255, 255, 0.04);
            font-size: 0.82rem;
            color: rgba(242, 242, 242, 0.82);
        }
        .case-reaction-pill strong {
            font-size: 0.78rem;
            color: rgba(242, 242, 242, 0.9);
        }
        .case-message-reply-btn {
            align-self: flex-start;
        }
        .case-reply-banner {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            padding: 10px 12px;
            border-radius: 12px;
            border: 1px solid rgba(96, 237, 205, 0.32);
            background: rgba(42, 133, 115, 0.15);
        }
        .case-reply-banner[hidden] {
            display: none;
        }
        .case-reply-banner span {
            color: rgba(242, 242, 242, 0.84);
            font-size: 0.86rem;
            line-height: 1.45;
        }
        .case-attachment-drop {
            display: flex;
            flex-direction: column;
            gap: 8px;
            padding: 12px;
            border-radius: 12px;
            border: 1px dashed rgba(96, 237, 205, 0.36);
            background: rgba(255, 255, 255, 0.03);
            transition: border-color 0.2s ease, background-color 0.2s ease;
        }
        .case-attachment-drop input[type="file"] {
            display: block;
            width: 100%;
        }
        .case-attachment-drop.is-dragging {
            border-color: rgba(96, 237, 205, 0.72);
            background: rgba(26, 170, 149, 0.2);
        }
        .case-attachment-drop.is-uploading {
            opacity: 0.72;
            pointer-events: none;
        }
        .case-attachment-drop.is-disabled {
            opacity: 0.55;
            pointer-events: none;
        }
        .case-message-attachment-list {
            display: grid;
            gap: 8px;
        }
        .case-message-attachment-chip {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 8px 10px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.1);
            background: rgba(255, 255, 255, 0.03);
        }
        .case-message-attachment-preview {
            width: 44px;
            height: 44px;
            border-radius: 10px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.06);
            flex: 0 0 44px;
            display: grid;
            place-items: center;
        }
        .case-message-attachment-preview img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        .case-message-attachment-icon {
            font-size: 0.68rem;
            letter-spacing: 0.08em;
            font-weight: 700;
            color: rgba(242, 242, 242, 0.68);
        }
        .case-message-attachment-meta {
            min-width: 0;
            display: flex;
            flex-direction: column;
            gap: 2px;
        }
        .case-message-attachment-meta strong {
            font-size: 0.84rem;
            color: rgba(242, 242, 242, 0.84);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            max-width: 260px;
        }
        .case-message-attachment-meta span {
            font-size: 0.78rem;
            color: rgba(242, 242, 242, 0.65);
        }
        .case-message-attachment-remove {
            margin-left: auto;
            flex-shrink: 0;
        }
        @media (max-width: 560px) {
            .case-reply-banner {
                flex-direction: column;
                align-items: flex-start;
            }
            .case-message-attachment-chip {
                flex-wrap: wrap;
                align-items: flex-start;
            }
            .case-message-attachment-remove {
                margin-left: 0;
            }
            .case-message-attachment-meta strong {
                max-width: 100%;
            }
        }
        .case-message-form {
            margin-top: 18px;
            display: flex;
            flex-direction: column;
            gap: 14px;
        }
        .case-message-form textarea {
            width: 100%;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.05);
            color: #f2f2f2;
            padding: 12px 14px;
            font-family: inherit;
            resize: vertical;
        }
        .case-form-actions {
            display: flex;
            align-items: center;
            gap: 12px;
            flex-wrap: wrap;
        }
        .case-form-note {
            color: rgba(242, 242, 242, 0.65);
            font-size: 0.85rem;
        }
        .case-rating-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
            gap: 14px;
        }
        .case-rating-card {
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            padding: 14px;
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .case-rating-head {
            display: flex;
            align-items: center;
            gap: 10px;
        }
        .case-rating-avatar {
            width: 40px;
            height: 40px;
            border-radius: 10px;
            overflow: hidden;
            flex: 0 0 40px;
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.08);
        }
        .case-rating-avatar img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        .case-rating-meta {
            color: rgba(242, 242, 242, 0.68);
            font-size: 0.84rem;
            margin-top: 2px;
        }
        .case-rating-form {
            display: flex;
            align-items: flex-end;
            gap: 10px;
            flex-wrap: wrap;
        }
        .case-rating-form label {
            display: flex;
            flex-direction: column;
            gap: 6px;
            min-width: 120px;
        }
        .case-rating-target {
            display: flex;
            flex-direction: column;
            gap: 4px;
            padding: 12px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.04);
        }
        .case-rating-label {
            display: block;
            margin-bottom: 8px;
            font-weight: 600;
            color: rgba(242, 242, 242, 0.86);
        }
        .case-moon-options {
            display: grid;
            grid-template-columns: repeat(5, minmax(0, 1fr));
            gap: 10px;
        }
        .case-moon-option {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 4px;
            padding: 10px 8px;
            border-radius: 12px;
            min-height: 72px;
        }
        .case-moon-option.is-selected {
            border-color: rgba(95, 227, 197, 0.58);
            background: rgba(95, 227, 197, 0.14);
            color: #c9fff0;
            box-shadow: 0 0 0 1px rgba(95, 227, 197, 0.24) inset;
        }
        .case-moon-icon {
            font-size: 1.2rem;
            line-height: 1;
        }
        .case-moon-label {
            font-size: 0.72rem;
            line-height: 1.25;
            text-align: center;
            color: rgba(242, 242, 242, 0.78);
        }
        .case-rating-modal-card {
            width: min(640px, 100%);
        }
        @media (max-width: 760px) {
            .case-moon-options {
                grid-template-columns: repeat(3, minmax(0, 1fr));
            }
        }
        @media (max-width: 520px) {
            .case-moon-options {
                grid-template-columns: repeat(2, minmax(0, 1fr));
            }
        }
        .case-attachments {
            list-style: none;
            padding: 0;
            margin: 0;
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .case-attachment {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 16px;
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            padding: 16px;
        }
        .case-attachment div {
            display: flex;
            flex-direction: column;
            gap: 4px;
            color: rgba(242, 242, 242, 0.75);
            font-size: 0.9rem;
        }
        .case-validation-entry {
            margin-top: 16px;
            border-radius: 16px;
            border: 1px solid rgba(96, 237, 205, 0.28);
            background: rgba(28, 190, 170, 0.11);
            padding: 14px 16px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 16px;
        }
        .case-validation-entry div {
            display: flex;
            flex-direction: column;
            gap: 4px;
            color: rgba(242, 242, 242, 0.86);
        }
        .case-validation-entry span {
            color: rgba(242, 242, 242, 0.74);
            font-size: 0.88rem;
        }
        .case-modal {
            position: fixed;
            inset: 0;
            z-index: 1200;
            display: grid;
            place-items: center;
            padding: 20px;
        }
        .case-modal[hidden] {
            display: none;
        }
        .case-modal-backdrop {
            position: absolute;
            inset: 0;
            background: rgba(4, 7, 12, 0.72);
            backdrop-filter: blur(3px);
        }
        .case-modal-card {
            position: relative;
            width: min(680px, 100%);
            max-height: min(88vh, 760px);
            overflow-y: auto;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: linear-gradient(
                    145deg,
                    rgba(21, 28, 40, 0.96),
                    rgba(7, 12, 21, 0.96)
                ),
                var(--card-bg, rgba(8, 11, 17, 0.95));
            padding: 18px;
            box-shadow: 0 26px 50px rgba(0, 0, 0, 0.52);
        }
        .case-modal-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            margin-bottom: 10px;
        }
        .case-modal-header h3 {
            margin: 0;
        }
        .case-modal-note {
            margin: 0 0 12px;
            color: rgba(242, 242, 242, 0.72);
            font-size: 0.92rem;
            line-height: 1.5;
        }
        body.modal-open {
            overflow: hidden;
        }
        .middleman-card .card-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
        }
        .middleman-card .card-header h3 {
            margin: 0;
        }
        .middleman-card-meta {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
            gap: 12px;
            margin: 0;
        }
        .middleman-card-meta div {
            display: flex;
            flex-direction: column;
            gap: 4px;
            font-size: 0.88rem;
            color: rgba(242, 242, 242, 0.75);
        }
        .middleman-card-meta dt {
            font-weight: 600;
            color: rgba(242, 242, 242, 0.7);
        }
        .middleman-card-meta dd {
            margin: 0;
        }
        .middleman-card .card-actions {
            justify-content: flex-end;
            margin-top: 4px;
        }
        .media-meta-badge {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 0 8px;
            margin-right: 8px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.1);
            color: rgba(242, 242, 242, 0.75);
            font-size: 0.75rem;
            font-weight: 600;
            letter-spacing: 0.08em;
            text-transform: uppercase;
        }
        .scamlog-grid {
            margin-top: 18px;
        }
        .scamlog-preview {
            margin: 0;
            color: rgba(242, 242, 242, 0.78);
            font-size: 0.95rem;
            line-height: 1.6;
        }
        .scamlog-meta {
            margin-top: 12px;
            display: flex;
            flex-wrap: wrap;
            gap: 8px 16px;
            font-size: 0.82rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            color: rgba(242, 242, 242, 0.55);
        }
        .media-type {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 4px 10px;
            margin: 16px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.08);
            font-size: 0.78rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
        }
        .media-body {
            padding: 16px;
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .media-body strong {
            font-size: 1rem;
        }
        .media-meta {
            color: rgba(242, 242, 242, 0.55);
            font-size: 0.85rem;
            word-break: break-all;
        }
        .media-controls {
            display: flex;
            gap: 8px;
            padding: 12px 16px 16px;
            flex-wrap: wrap;
        }
        .circle-button {
            width: 32px;
            height: 32px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.04);
            color: #f2f2f2;
        }
        .circle-button.handle,
        .circle-button.pin {
            width: auto;
            padding: 0 10px;
            font-size: 0.75rem;
        }
        .circle-button.handle {
            cursor: grab;
        }
        .circle-button.handle:active {
            cursor: grabbing;
        }
        .circle-button.pin.is-active {
            border-color: rgba(95, 227, 197, 0.45);
            color: var(--accent-primary);
        }
        .circle-button.danger {
            border-color: rgba(255, 107, 107, 0.4);
            color: var(--accent-danger);
        }
        .media-card.is-dragging {
            opacity: 0.6;
            border-style: dashed;
        }
        .media-card.is-drop-target {
            border-color: rgba(95, 227, 197, 0.6);
            box-shadow: 0 0 0 2px rgba(95, 227, 197, 0.2);
        }
        .media-featured-pill {
            position: absolute;
            top: 12px;
            left: 12px;
            padding: 4px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(95, 227, 197, 0.2);
            color: var(--accent-primary);
            font-size: 0.7rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
        }
        .link-card {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 12px;
            padding: 16px;
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            background: rgba(255, 255, 255, 0.02);
        }
        .host-input-row {
            display: flex;
            align-items: center;
            gap: 10px;
        }
        .host-badge {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 4px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.2);
            background: rgba(255, 255, 255, 0.06);
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.7rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            min-width: 72px;
        }
        .host-badge[data-tone="ok"] {
            border-color: rgba(95, 227, 197, 0.5);
            background: rgba(95, 227, 197, 0.15);
            color: var(--accent-primary);
        }
        .host-badge[data-tone="error"] {
            border-color: rgba(255, 107, 107, 0.5);
            background: rgba(255, 107, 107, 0.15);
            color: var(--accent-danger);
        }
        .host-badge[data-tone="warn"] {
            border-color: rgba(245, 210, 22, 0.5);
            background: rgba(245, 210, 22, 0.12);
            color: #f5d216;
        }
        .importer-panel .status-pill {
            margin-left: 8px;
            vertical-align: middle;
        }
        .importer-preview {
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 12px;
            padding: 14px;
            background: rgba(255, 255, 255, 0.03);
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .importer-preview a {
            color: var(--accent-primary);
            font-size: 0.92rem;
            font-weight: 600;
            word-break: break-all;
        }
        .importer-preview-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            flex-wrap: wrap;
        }
        .link-info {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        .link-info a {
            color: rgba(242, 242, 242, 0.75);
            font-size: 0.9rem;
            word-break: break-all;
        }
        .toggle-field {
            display: flex;
            align-items: center;
            gap: 12px;
            font-size: 0.9rem;
            color: rgba(242, 242, 242, 0.7);
        }
        .toggle-field input {
            width: 18px;
            height: 18px;
        }
        .builder-preview {
            position: sticky;
            top: 96px;
            background: linear-gradient(160deg, rgba(255, 255, 255, 0.04), rgba(255, 255, 255, 0.01));
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 24px;
            padding: 24px;
            display: flex;
            flex-direction: column;
            gap: 24px;
        }
        .preview-header {
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .preview-hero h2 {
            margin: 0 0 8px;
            font-size: 1.7rem;
        }
        .preview-hero p {
            margin: 0 0 12px;
            color: rgba(242, 242, 242, 0.7);
            font-size: 1rem;
            line-height: 1.55;
        }
        .preview-meta {
            display: flex;
            gap: 16px;
            flex-wrap: wrap;
            color: rgba(242, 242, 242, 0.65);
            font-size: 0.9rem;
        }
        .preview-hero-media {
            margin-top: 14px;
            display: flex;
        }
        .preview-featured-card {
            position: relative;
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            overflow: hidden;
            background: rgba(255, 255, 255, 0.02);
            width: 100%;
        }
        .preview-featured-card img {
            width: 100%;
            height: 160px;
            object-fit: cover;
            display: block;
        }
        .preview-media-frame {
            width: 100%;
            min-height: 150px;
            background: rgba(8, 10, 18, 0.72);
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 10px;
        }
        .preview-media-frame video {
            width: 100%;
            height: 160px;
            object-fit: cover;
        }
        .preview-media-frame.audio {
            min-height: 92px;
            padding: 16px;
        }
        .preview-media-frame audio {
            width: 100%;
        }
        .preview-media-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-width: 80px;
            min-height: 36px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.08);
            border: 1px solid rgba(255, 255, 255, 0.16);
            color: rgba(242, 242, 242, 0.88);
            letter-spacing: 0.08em;
            text-transform: uppercase;
            font-size: 0.72rem;
        }
        .preview-featured-tag {
            position: absolute;
            top: 12px;
            left: 12px;
            padding: 4px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(95, 227, 197, 0.2);
            color: var(--accent-primary);
            font-size: 0.7rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
        }
        .preview-featured-badge {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            margin: 18px 16px 8px;
            padding: 4px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.08);
            font-size: 0.72rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
        }
        .preview-featured-card p {
            margin: 0;
            padding: 0 16px 14px;
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.92rem;
        }
        .preview-featured-caption {
            margin: 0 16px 16px;
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.92rem;
        }
        .preview-body {
            display: flex;
            flex-direction: column;
            gap: 24px;
        }
        .preview-markdown.markdown-body p,
        .preview-markdown.markdown-body ul {
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.97rem;
        }
        .preview-links {
            list-style: none;
            padding: 0;
            margin: 0;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .preview-links a {
            color: var(--accent-primary);
            font-weight: 600;
        }
        .preview-chip-row {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
        }
        .preview-gallery {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
            gap: 16px;
        }
        .preview-gallery-card {
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            overflow: hidden;
            background: rgba(255, 255, 255, 0.02);
            display: flex;
            flex-direction: column;
            gap: 0;
            position: relative;
        }
        .preview-gallery-card img {
            width: 100%;
            height: 140px;
            object-fit: cover;
            display: block;
        }
        .preview-gallery-card p {
            margin: 0;
            padding: 12px;
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.9rem;
        }
        .preview-gallery-badge {
            margin: 12px;
            padding: 4px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.08);
            font-size: 0.75rem;
            text-transform: uppercase;
        }
        .preview-gallery-caption {
            margin: 0 12px 12px;
            color: rgba(242, 242, 242, 0.65);
            font-size: 0.9rem;
        }
        .builder-empty {
            padding: 16px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.03);
            color: rgba(242, 242, 242, 0.65);
            font-size: 0.9rem;
        }
        .portfolio-search {
            display: flex;
            flex-direction: column;
            gap: 12px;
            margin-bottom: 32px;
        }
        .portfolio-search input[type="search"] {
            width: 100%;
            padding: 12px 16px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.04);
            color: #f2f2f2;
            font-size: 1rem;
        }
        .focus-filter {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
        }
        .chip-scroll {
            overflow-x: auto;
            padding-bottom: 4px;
            -webkit-overflow-scrolling: touch;
        }
        .chip-scroll::-webkit-scrollbar {
            height: 6px;
        }
        .filter-chip {
            padding: 6px 14px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid rgba(255, 255, 255, 0.12);
            color: rgba(242, 242, 242, 0.75);
            font-size: 0.85rem;
        }
        .filter-chip.active {
            background: rgba(95, 227, 197, 0.16);
            border-color: rgba(95, 227, 197, 0.4);
            color: var(--accent-primary);
        }
        .portfolio-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
            gap: 28px;
        }
        .marketplace-hero {
            grid-template-columns: minmax(0, 1fr) minmax(200px, 300px);
            gap: clamp(28px, 4vw, 48px);
            margin-bottom: 48px;
        }
        body[data-page="marketplace"] .marketplace-hero .hero-content {
            max-width: 820px;
            gap: 18px;
        }
        body[data-page="marketplace"] .marketplace-hero h1 {
            max-width: 760px;
            margin-bottom: 4px;
        }
        body[data-page="marketplace"] .marketplace-hero p {
            max-width: 68ch;
            margin: 0;
        }
        body[data-page="marketplace"] .page-menu {
            align-items: center;
            gap: 4px 18px;
            padding: 0;
            margin-top: 6px;
            border: 0;
            border-radius: 0;
            background: transparent;
            box-shadow: none;
        }
        body[data-page="marketplace"] .page-menu a {
            padding: 0 0 3px;
            border: 0;
            border-radius: 0;
            color: var(--text-subtle);
            font-size: 0.86rem;
            letter-spacing: 0.04em;
            text-transform: none;
        }
        body[data-page="marketplace"] .page-menu a::after {
            left: 0;
            right: 0;
            bottom: 0;
            height: 1px;
            background: rgba(247, 244, 239, 0.58);
        }
        body[data-page="marketplace"] .page-menu a:hover,
        body[data-page="marketplace"] .page-menu a:focus {
            border-color: transparent;
            background: transparent;
            color: var(--text-strong);
        }
        body[data-page="marketplace"] .marketplace-hero-actions {
            flex-direction: row;
            flex-wrap: wrap;
            gap: 10px;
            margin-top: 2px;
        }
        body[data-page="marketplace"] .marketplace-hero-actions :is(.button, .apply-button, .ghost-button) {
            min-height: 42px;
            padding: 10px 18px;
            box-shadow: none;
        }
        body[data-page="marketplace"] .marketplace-hero-actions :is(.button-secondary, .ghost-button) {
            background: rgba(255, 255, 255, 0.055);
            border-color: rgba(255, 255, 255, 0.16);
        }
        .marketplace-hero-actions {
            display: flex;
            flex-direction: column;
            gap: 16px;
            align-items: flex-start;
        }
        .marketplace-shell {
            display: grid;
            grid-template-columns: minmax(280px, 400px) minmax(0, 1fr);
            gap: 44px;
            align-items: start;
            margin-top: 40px;
        }
        .marketplace-panel {
            padding: 32px;
        }
        .marketplace-panel:hover {
            transform: none;
            border-color: rgba(255, 255, 255, 0.18);
            box-shadow: var(--shadow-soft);
        }
        .marketplace-panel-filters {
            position: sticky;
            top: 110px;
        }
        .marketplace-panel-spotlight .section-body {
            padding-top: 0;
        }
        .marketplace-panel-filters .section-header {
            margin-bottom: 12px;
        }
        .marketplace-controls {
            gap: 36px;
        }
        .marketplace-filter-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
            gap: 28px;
        }
        .marketplace-filter-grid .apply-button {
            grid-column: 1 / -1;
            justify-self: flex-start;
            max-width: 220px;
        }
        .marketplace-panel-filters .marketplace-filter-grid {
            grid-template-columns: 1fr;
        }
        .marketplace-filter {
            display: flex;
            flex-direction: column;
            gap: 8px;
            font-size: 0.9rem;
            color: var(--text-muted);
        }
        .marketplace-filter .filter-label {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            font-weight: 600;
            color: var(--text-strong);
        }
        .marketplace-filter .filter-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 18px;
            height: 18px;
            color: var(--text-muted);
        }
        .marketplace-filter .filter-icon svg {
            width: 16px;
            height: 16px;
        }
        .marketplace-filter select,
        .marketplace-filter input[type="search"] {
            padding: 12px 16px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.16);
            background: rgba(255, 255, 255, 0.05);
            color: var(--text-strong);
            font-family: inherit;
        }
        .marketplace-filter-search {
            grid-column: 1 / -1;
        }
        .marketplace-panel-filters .marketplace-filter-search {
            grid-column: auto;
        }
        .marketplace-filter-actions {
            margin-top: 18px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            flex-wrap: wrap;
        }
        .marketplace-filter-status {
            color: var(--text-subtle);
            font-size: 0.85rem;
        }
        .marketplace-results-meta {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            margin-bottom: 24px;
            color: var(--text-subtle);
            font-size: 0.9rem;
        }
        .marketplace-view-toggle {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 6px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.06);
            border: 1px solid rgba(255, 255, 255, 0.12);
            color: var(--text-subtle);
            font-size: 0.8rem;
            flex-wrap: wrap;
        }
        .marketplace-view-toggle .ghost-button {
            padding: 6px 12px;
            font-size: 0.78rem;
            line-height: 1;
            border-radius: var(--ds-radius-sm, 3px);
        }
        .marketplace-view-toggle .ghost-button.is-active {
            background: rgba(95, 227, 197, 0.18);
            border-color: rgba(95, 227, 197, 0.42);
            color: var(--text-strong);
        }
        .marketplace-view-toggle[data-premium="false"] .ghost-button {
            opacity: 0.5;
            cursor: not-allowed;
            pointer-events: none;
        }
        .marketplace-view-lock {
            font-size: 0.7rem;
            letter-spacing: 0.16em;
            text-transform: uppercase;
            color: var(--accent-secondary);
        }
        .marketplace-spotlight {
            display: flex;
            flex-direction: column;
            gap: 16px;
        }
        .marketplace-spotlight-meta {
            display: flex;
            justify-content: space-between;
            gap: 16px;
            align-items: center;
        }
        .marketplace-spotlight-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
        }
        .marketplace-apply-fallback {
            display: flex;
            flex-direction: column;
            gap: 12px;
            padding: 16px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.04);
        }
        .marketplace-apply-fallback label {
            display: flex;
            flex-direction: column;
            gap: 8px;
            color: var(--text-muted);
            font-size: 0.9rem;
        }
        .marketplace-grid {
            grid-template-columns: repeat(auto-fit, minmax(420px, 1fr));
            gap: 32px;
            align-items: start;
            align-content: start;
            grid-auto-rows: auto;
        }
        .marketplace-grid[data-view="list"] {
            grid-template-columns: minmax(0, 1fr);
        }
        .marketplace-grid[data-view="list"] .marketplace-card {
            display: grid;
            grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.8fr);
            gap: 16px;
        }
        .marketplace-grid[data-view="list"] .marketplace-card-top,
        .marketplace-grid[data-view="list"] .marketplace-card-media,
        .marketplace-grid[data-view="list"] .marketplace-card-body {
            grid-column: 1;
        }
        .marketplace-grid[data-view="list"] .marketplace-card-footer,
        .marketplace-grid[data-view="list"] .marketplace-card-actions-shell {
            grid-column: 2;
            align-self: stretch;
        }
        .marketplace-grid[data-view="list"] .marketplace-card-actions {
            grid-template-columns: minmax(0, 1fr);
        }
        .marketplace-grid[data-view="gallery"] {
            grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
        }
        .marketplace-grid[data-view="gallery"] .marketplace-card-summary {
            -webkit-line-clamp: 3;
        }
        .marketplace-grid[data-view="gallery"] .marketplace-card-detail,
        .marketplace-grid[data-view="gallery"] .marketplace-card-footer-meta {
            display: none;
        }
        .marketplace-grid.loading {
            position: relative;
        }
        .marketplace-grid.loading::after {
            content: none;
        }
        .marketplace-builder {
            display: grid;
            grid-template-columns: minmax(0, 1.25fr) minmax(240px, 0.85fr);
            gap: 28px;
            align-items: start;
        }
        .marketplace-preview {
            position: sticky;
            top: 110px;
            align-self: start;
        }
        #listing-confirm-preview .marketplace-card {
            margin-top: 12px;
        }
        .marketplace-card {
            gap: 20px;
            overflow: hidden;
            word-break: break-word;
            position: relative;
            padding: 24px;
            border-radius: 20px;
            border: 1px solid rgba(255, 255, 255, 0.1);
            background:
                radial-gradient(circle at top left, rgba(255, 255, 255, 0.04), transparent 42%),
                linear-gradient(160deg, rgba(18, 22, 31, 0.94), rgba(11, 14, 21, 0.98));
            box-shadow: 0 24px 60px rgba(6, 10, 22, 0.28);
        }
        .marketplace-card.premium {
            --premium-accent: var(--accent-secondary);
            --marketplace-accent: var(--premium-accent);
            border: 1px solid color-mix(in srgb, var(--marketplace-accent) 42%, rgba(255, 255, 255, 0.1));
            box-shadow:
                inset 4px 0 0 var(--marketplace-accent),
                0 22px 52px color-mix(in srgb, var(--marketplace-accent) 18%, transparent),
                0 18px 48px rgba(6, 10, 22, 0.25);
            background:
                radial-gradient(circle at top left, color-mix(in srgb, var(--marketplace-accent) 18%, transparent), transparent 42%),
                linear-gradient(155deg, rgba(18, 22, 31, 0.96), color-mix(in srgb, var(--marketplace-accent) 10%, rgba(11, 14, 21, 0.98)));
        }
        .marketplace-card-top {
            display: flex;
            justify-content: space-between;
            gap: 16px;
            align-items: flex-start;
        }
        .marketplace-card-title {
            display: flex;
            flex-direction: column;
            gap: 8px;
            min-width: 0;
        }
        .marketplace-card-eyebrow {
            font-size: 0.72rem;
            letter-spacing: 0.18em;
            text-transform: uppercase;
            color: var(--text-subtle);
        }
        .marketplace-card-badges {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            justify-content: flex-end;
        }
        .marketplace-card-badges .badge {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            white-space: nowrap;
        }
        .marketplace-card.premium .marketplace-card-top h3 {
            color: var(--premium-accent);
        }
        .marketplace-card-top h3 {
            margin: 0;
            font-size: 1.3rem;
        }
        .marketplace-card-tagline {
            margin: 0;
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.95rem;
        }
        .marketplace-card-meta {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin: 0;
            color: var(--text-subtle);
            font-size: 0.82rem;
            word-break: break-word;
        }
        .marketplace-card-body {
            display: flex;
            flex-direction: column;
            gap: 14px;
        }
        .marketplace-card-body .decoration-pill {
            align-self: flex-start;
        }
        .marketplace-card-media {
            border-radius: 16px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.1);
            background: rgba(255, 255, 255, 0.03);
            min-height: 180px;
        }
        .marketplace-card-media img {
            display: block;
            width: 100%;
            height: 100%;
            min-height: 180px;
            max-height: 320px;
            object-fit: cover;
        }
        .marketplace-card-media--spotlight img {
            max-height: 420px;
        }
        .marketplace-card-summary {
            color: var(--text-muted);
            font-size: 0.95rem;
            line-height: 1.6;
            margin: 0;
            word-break: break-word;
            max-height: 188px;
            overflow: hidden;
            padding: 14px 16px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.08);
            background: rgba(255, 255, 255, 0.035);
        }
        .marketplace-card-summary.markdown-body h1,
        .marketplace-card-summary.markdown-body h2,
        .marketplace-card-summary.markdown-body h3,
        .marketplace-card-summary.markdown-body h4 {
            margin: 0 0 8px;
            color: var(--text-strong);
            letter-spacing: 0;
            line-height: 1.25;
        }
        .marketplace-card-summary.markdown-body h1 {
            font-size: 1.08rem;
            padding-bottom: 7px;
            border-bottom: 1px solid rgba(255, 255, 255, 0.12);
        }
        .marketplace-card-summary.markdown-body h2 {
            font-size: 1rem;
        }
        .marketplace-card-summary.markdown-body h3,
        .marketplace-card-summary.markdown-body h4 {
            font-size: 0.94rem;
        }
        .marketplace-card-summary.markdown-body p,
        .marketplace-card-summary.markdown-body ul,
        .marketplace-card-summary.markdown-body ol,
        .marketplace-card-summary.markdown-body blockquote,
        .marketplace-card-summary.markdown-body pre {
            margin-bottom: 8px;
        }
        .marketplace-card-summary.markdown-body > :last-child {
            margin-bottom: 0;
        }
        .profile-about-body {
            margin-top: 2px;
            max-width: 72ch;
        }
        .profile-about-body.markdown-body h1,
        .profile-about-body.markdown-body h2,
        .profile-about-body.markdown-body h3 {
            margin-top: 4px;
            margin-bottom: 8px;
            letter-spacing: 0;
            line-height: 1.2;
        }
        .profile-about-body.markdown-body h1 {
            font-size: 1.22rem;
        }
        .profile-about-body.markdown-body h2 {
            font-size: 1.08rem;
        }
        .profile-about-body.markdown-body h3 {
            font-size: 1rem;
        }
        .profile-about-body.markdown-body p,
        .profile-about-body.markdown-body ul,
        .profile-about-body.markdown-body ol,
        .profile-about-body.markdown-body blockquote {
            margin-bottom: 10px;
        }
        .marketplace-card-tags {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
        }
        .marketplace-intent-chip {
            background: rgba(95, 227, 197, 0.16);
            border: 1px solid rgba(95, 227, 197, 0.32);
            color: var(--accent-primary);
            font-weight: 600;
        }
        .preview-chip.verification-chip {
            font-weight: 600;
            border: 1px solid rgba(255, 255, 255, 0.18);
        }
        .preview-chip.verification-chip.verified {
            background: rgba(78, 203, 145, 0.16);
            border-color: rgba(78, 203, 145, 0.4);
            color: #4ecb91;
        }
        .preview-chip.verification-chip.unverified {
            background: rgba(255, 94, 94, 0.14);
            border-color: rgba(255, 94, 94, 0.35);
            color: #ff8c8c;
        }
        .badge.neutral {
            background: rgba(255, 255, 255, 0.05);
            border: 1px solid rgba(255, 255, 255, 0.12);
            color: var(--text-muted);
        }
        .badge.premium {
            background: rgba(226, 182, 122, 0.14);
            border: 1px solid rgba(226, 182, 122, 0.4);
            color: var(--accent-secondary);
            box-shadow: 0 8px 18px rgba(226, 182, 122, 0.22);
            padding: 6px 16px;
            min-width: 112px;
            text-transform: uppercase;
            letter-spacing: 0.18em;
        }
        .marketplace-card-footer {
            display: flex;
            flex-direction: column;
            gap: 14px;
        }
        .marketplace-card-detail {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
            gap: 12px;
            padding: 14px 16px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.04);
        }
        .marketplace-card-footer-meta {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            font-size: 0.88rem;
            color: var(--text-muted);
        }
        .marketplace-card-footer-meta strong {
            color: var(--text-strong);
            font-weight: 600;
        }
        .marketplace-card-detail-item {
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .marketplace-card-detail-item span {
            font-size: 0.7rem;
            letter-spacing: 0.18em;
            text-transform: uppercase;
            color: var(--text-subtle);
        }
        .marketplace-card-detail-item strong {
            font-size: 0.95rem;
            color: var(--text-strong);
        }
        .marketplace-card-actions-shell {
            margin-top: 2px;
            padding-top: 16px;
            border-top: 1px solid rgba(255, 255, 255, 0.08);
        }
        .marketplace-card-actions {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
            gap: 12px;
            align-items: center;
        }
        .marketplace-card-actions .apply-button {
            grid-column: span 1;
        }
        .marketplace-card-actions :is(button,a) {
            width: 100%;
            justify-content: center;
            white-space: nowrap;
        }
        .asset-hero {
            display: grid;
            grid-template-columns: minmax(0, 1fr) minmax(280px, 356px);
            gap: clamp(24px, 4vw, 56px);
            align-items: start;
            margin-bottom: 0;
            padding-top: clamp(8px, 1.6vw, 20px);
        }
        .asset-hero .hero-content {
            max-width: 880px;
            gap: 18px;
        }
        .asset-hero h1 {
            max-width: 720px;
            margin-bottom: 6px;
        }
        .asset-hero p {
            max-width: 72ch;
        }
        .asset-hero-card {
            align-self: start;
            padding: 22px;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.045);
            box-shadow: 0 18px 50px rgba(5, 8, 14, 0.32);
        }
        .asset-hero-card h3 {
            margin: 0 0 12px;
            font-size: 1.34rem;
        }
        .asset-hero-card p {
            margin: 0;
            font-size: 0.96rem;
            line-height: 1.55;
        }
        .asset-hero-card ul {
            margin: 14px 0 0;
            padding-left: 18px;
            color: var(--text-muted);
            display: flex;
            flex-direction: column;
            gap: 7px;
            font-size: 0.9rem;
            line-height: 1.45;
        }
        .asset-market-shell {
            display: grid;
            grid-template-columns: minmax(280px, 360px) minmax(0, 1fr);
            gap: clamp(24px, 3.5vw, 40px);
            align-items: start;
            margin-top: clamp(34px, 5vw, 56px);
        }
        .asset-panel {
            position: sticky;
            top: 96px;
            gap: 18px;
            padding: 24px;
            border-radius: 20px;
            max-height: calc(100dvh - 116px);
            overflow-y: auto;
            scrollbar-gutter: stable;
        }
        .asset-panel .section-title {
            margin: 0;
            font-size: 1.34rem;
            line-height: 1.15;
        }
        .asset-filter {
            display: flex;
            flex-direction: column;
            gap: 7px;
            margin-bottom: 0;
            font-size: 0.9rem;
            color: var(--text-muted);
        }
        .asset-filter .filter-label {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            font-weight: 600;
            color: var(--text-strong);
        }
        .asset-filter .filter-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 18px;
            height: 18px;
            color: var(--text-muted);
        }
        .asset-filter .filter-icon svg {
            width: 16px;
            height: 16px;
        }
        .asset-filter input,
        .asset-filter select {
            width: 100%;
            min-height: 46px;
            padding: 10px 14px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.16);
            background: rgba(7, 9, 14, 0.64);
            color: var(--text-strong);
            font-family: inherit;
            outline: none;
            transition: border-color 160ms var(--motion-ease-standard), background 160ms var(--motion-ease-standard);
        }
        .asset-filter input::placeholder {
            color: rgba(247, 244, 239, 0.46);
        }
        .asset-filter input:focus,
        .asset-filter select:focus {
            border-color: rgba(95, 227, 197, 0.48);
            background: rgba(10, 13, 19, 0.9);
        }
        .asset-filter-status {
            color: var(--text-subtle);
            font-size: 0.85rem;
            margin-top: 8px;
        }
        .asset-category-chips {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin: 0;
        }
        .asset-chip {
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.055);
            color: var(--text-muted);
            border-radius: var(--ds-radius-sm, 3px);
            padding: 7px 11px;
            font: inherit;
            font-size: 0.82rem;
            font-weight: 700;
            line-height: 1;
            cursor: pointer;
            transition: transform 160ms var(--motion-ease-decelerate), border-color 160ms var(--motion-ease-standard), background 160ms var(--motion-ease-standard), color 160ms var(--motion-ease-standard);
        }
        .asset-chip:hover,
        .asset-chip:focus-visible,
        .asset-chip.active {
            transform: translateY(-1px);
            border-color: rgba(95, 227, 197, 0.42);
            background: rgba(95, 227, 197, 0.13);
            color: var(--text-strong);
        }
        .asset-price-row {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 12px;
            margin: 0;
        }
        .asset-price-row .asset-filter {
            min-width: 0;
        }
        .asset-trust-strip,
        .asset-create-notice,
        .asset-payout-calculator {
            border: 1px solid rgba(95, 227, 197, 0.18);
            background: rgba(95, 227, 197, 0.07);
            border-radius: 12px;
            padding: 13px 14px;
            color: var(--text-muted);
            font-size: 0.87rem;
            line-height: 1.5;
        }
        .asset-trust-strip strong,
        .asset-create-notice strong {
            display: block;
            color: var(--text-strong);
            margin-bottom: 4px;
        }
        .asset-payout-calculator {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 12px;
            margin: 4px 0 16px;
        }
        .asset-payout-calculator strong {
            display: block;
            color: var(--text-strong);
            margin-top: 3px;
        }
        .asset-results {
            min-width: 0;
        }
        .asset-results-meta {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            margin-bottom: 22px;
            color: var(--text-subtle);
            font-size: 0.9rem;
        }
        .asset-results-meta > span {
            font-weight: 700;
        }
        .asset-results-meta .ghost-button {
            min-height: 40px;
            padding: 8px 14px;
        }
        .asset-cart-pill {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-width: 28px;
            padding: 2px 8px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.08);
            color: var(--text-strong);
            font-size: 0.75rem;
        }
        .asset-cart-pill--total {
            background: rgba(95, 227, 197, 0.18);
            color: var(--accent-primary);
        }
        .asset-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
            gap: 22px;
        }
        .asset-card {
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 20px;
            overflow: hidden;
            display: flex;
            flex-direction: column;
            min-height: 100%;
            box-shadow: var(--shadow-soft);
            position: relative;
        }
        .asset-card.decorated {
            border-color: rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.045);
        }
        .asset-card.decorated::before,
        .asset-preview-card.decorated::before,
        .asset-detail-hero.decorated::before {
            content: none;
        }
        .asset-card.decorated > *,
        .asset-preview-card.decorated > *,
        .asset-detail-hero.decorated > * {
            position: relative;
            z-index: 1;
        }
        .asset-card-thumb {
            position: relative;
            height: 180px;
            overflow: hidden;
            background: rgba(255, 255, 255, 0.02);
        }
        .asset-card-thumb img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        .asset-thumb-fallback {
            display: flex;
            align-items: center;
            justify-content: center;
            height: 100%;
            color: var(--text-subtle);
            font-size: 0.9rem;
        }
        .asset-card-watermark {
            position: absolute;
            inset: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 1.6rem;
            letter-spacing: 0.18em;
            text-transform: uppercase;
            color: rgba(255, 255, 255, 0.2);
            opacity: 0.8;
            pointer-events: none;
            mix-blend-mode: screen;
        }
        .asset-watermark-image img {
            max-width: 70%;
            max-height: 70%;
            opacity: 0.35;
        }
        .asset-card-body {
            padding: 18px 18px 20px;
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .asset-card-meta-row,
        .asset-seller-row,
        .asset-trust-metrics {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            flex-wrap: wrap;
        }
        .asset-card-eyebrow {
            font-size: 0.7rem;
            letter-spacing: 0.18em;
            text-transform: uppercase;
            color: var(--text-subtle);
        }
        .asset-card-body h3 {
            margin: 0;
            font-size: 1.1rem;
        }
        .asset-card.decorated .asset-card-body h3,
        .asset-preview-card.decorated h3,
        .asset-detail-hero.decorated h1 {
            color: var(--decoration-accent, var(--text-strong));
        }
        .asset-card-price {
            margin: 0;
            font-weight: 600;
            color: var(--text-strong);
        }
        .asset-card.decorated .asset-card-price,
        .asset-detail-hero.decorated .asset-detail-price {
            color: var(--decoration-accent, var(--text-strong));
        }
        .asset-rating {
            color: var(--text-muted);
            font-size: 0.78rem;
            font-weight: 600;
        }
        .asset-rating.muted {
            color: var(--text-subtle);
            font-weight: 500;
        }
        .asset-seller-row {
            justify-content: flex-start;
            color: var(--text-subtle);
            font-size: 0.82rem;
        }
        .asset-seller-row--detail {
            font-size: 0.9rem;
        }
        .asset-seller-badge {
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.06);
            color: var(--text-muted);
            padding: 3px 8px;
            font-size: 0.72rem;
            font-weight: 700;
        }
        .asset-card.decorated .decoration-pill,
        .asset-detail-hero.decorated .decoration-pill,
        .asset-preview-card.decorated .decoration-pill {
            border-color: color-mix(in srgb, var(--decoration-accent, var(--accent-primary)) 38%, rgba(255, 255, 255, 0.14));
            color: var(--decoration-accent, var(--accent-primary));
            background: rgba(255, 255, 255, 0.055);
        }
        .asset-seller-badge--premium {
            border-color: rgba(226, 182, 122, 0.45);
            background: rgba(226, 182, 122, 0.12);
            color: var(--accent-secondary);
        }
        .asset-policy-note {
            margin: 0;
            color: var(--text-subtle);
            font-size: 0.8rem;
        }
        .asset-card-summary {
            margin: 0;
            color: var(--text-muted);
            font-size: 0.92rem;
            line-height: 1.5;
        }
        .asset-card-tags {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
        }
        .asset-card-actions {
            display: flex;
            gap: 10px;
            flex-wrap: wrap;
            margin-top: auto;
        }
        .asset-like-button.is-liked {
            border-color: rgba(255, 110, 146, 0.62);
            background: rgba(255, 110, 146, 0.22);
            color: #ffd8e4;
        }
        .asset-remove-button {
            border-color: rgba(255, 92, 92, 0.52);
            color: #ffd2d2;
        }
        .asset-remove-button:hover,
        .asset-remove-button:focus-visible {
            background: rgba(255, 92, 92, 0.22);
            border-color: rgba(255, 92, 92, 0.72);
        }
        .asset-empty {
            min-height: 214px;
            padding: 34px;
            border-radius: 16px;
            border: 1px dashed rgba(255, 255, 255, 0.18);
            background: rgba(255, 255, 255, 0.025);
            text-align: center;
            color: var(--text-muted);
            align-items: center;
            justify-content: center;
            flex-direction: column;
            gap: 14px;
        }
        .asset-empty h3,
        .asset-empty p {
            margin: 0;
        }
        .asset-empty h3 {
            font-size: 1.42rem;
        }
        .asset-empty-actions {
            display: flex;
            justify-content: center;
            flex-wrap: wrap;
            gap: 10px;
            margin-top: 2px;
        }
        .asset-empty-actions {
            display: flex;
            justify-content: center;
            gap: 12px;
            flex-wrap: wrap;
            margin-top: 16px;
        }
        .asset-cart {
            position: fixed;
            right: 32px;
            top: 110px;
            width: min(420px, 92vw);
            background: #0f1118;
            border: 1px solid rgba(255, 255, 255, 0.14);
            border-radius: 20px;
            box-shadow: 0 24px 60px rgba(6, 10, 22, 0.45);
            padding: 20px;
            display: flex;
            flex-direction: column;
            gap: 16px;
            opacity: 0;
            pointer-events: none;
            transform: translateY(-10px);
            transition: all 0.25s ease;
            z-index: 30;
        }
        .asset-cart.open {
            opacity: 1;
            pointer-events: auto;
            transform: translateY(0);
        }
        .asset-cart-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        .asset-cart-summary {
            display: flex;
            justify-content: space-between;
            gap: 12px;
            padding: 12px 14px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.05);
            border: 1px solid rgba(255, 255, 255, 0.08);
        }
        .asset-cart-body {
            display: flex;
            flex-direction: column;
            gap: 12px;
            max-height: 360px;
            overflow-y: auto;
        }
        .asset-cart-item {
            display: grid;
            grid-template-columns: 64px minmax(0, 1fr) auto;
            gap: 12px;
            padding: 12px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid rgba(255, 255, 255, 0.08);
            align-items: center;
        }
        .asset-cart-thumb {
            width: 64px;
            height: 64px;
            border-radius: 12px;
            overflow: hidden;
            background: rgba(255, 255, 255, 0.06);
            display: flex;
            align-items: center;
            justify-content: center;
        }
        .asset-cart-thumb img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        .asset-cart-thumb-fallback {
            font-size: 0.7rem;
            color: var(--text-subtle);
        }
        .asset-cart-meta {
            display: flex;
            flex-direction: column;
            gap: 4px;
            min-width: 0;
        }
        .asset-cart-title {
            font-size: 0.95rem;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .asset-cart-subtle {
            color: var(--text-subtle);
            font-size: 0.8rem;
        }
        .asset-cart-price {
            color: var(--accent-primary);
            font-weight: 600;
            font-size: 0.9rem;
        }
        .asset-cart-footer {
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .asset-builder {
            display: grid;
            grid-template-columns: minmax(0, 1.1fr) minmax(240px, 0.9fr);
            gap: 28px;
            align-items: start;
            margin-top: 32px;
        }
        .asset-create-hero {
            margin-bottom: 24px;
        }
        .asset-create-hero h1 {
            max-width: 760px;
        }
        .asset-create-hero p {
            max-width: 680px;
        }
        .asset-form {
            padding: 28px;
        }
        .asset-form-actions {
            display: flex;
            gap: 12px;
            flex-wrap: wrap;
            align-items: center;
            margin-top: 18px;
        }
        .asset-form h2 {
            margin-top: 0;
        }
        .asset-prompt-builder {
            border: 1px solid rgba(255, 255, 255, 0.12);
            background:
                radial-gradient(700px 260px at 50% -80px, rgba(255, 255, 255, 0.08), transparent 70%),
                rgba(255, 255, 255, 0.035);
            border-radius: 20px;
            padding: 18px;
            margin: 0 0 24px;
        }
        .asset-prompt-head h2 {
            margin: 4px 0 6px;
            font-size: 1.35rem;
        }
        .asset-prompt-head p {
            color: var(--text-muted);
            margin: 0 0 16px;
            max-width: 62ch;
        }
        .asset-prompt-field {
            display: flex;
            flex-direction: column;
            gap: 8px;
            color: var(--text-muted);
            font-size: 0.9rem;
            font-weight: 600;
        }
        .asset-prompt-field :is(input, textarea, select) {
            width: 100%;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(5, 7, 12, 0.42);
            color: var(--text-strong);
            font: inherit;
            padding: 14px 16px;
            outline: none;
            transition: border-color 0.18s ease, background 0.18s ease;
        }
        .asset-prompt-field textarea {
            resize: vertical;
            min-height: 138px;
            font-size: 1rem;
            line-height: 1.55;
        }
        .asset-prompt-field :is(input, textarea, select):focus {
            border-color: rgba(255, 255, 255, 0.34);
            background: rgba(5, 7, 12, 0.58);
        }
        .asset-prompt-grid {
            display: grid;
            grid-template-columns: 0.8fr 0.9fr auto;
            gap: 12px;
            align-items: end;
            margin-top: 12px;
        }
        .asset-prompt-file {
            min-height: 48px;
            justify-content: center;
            white-space: nowrap;
        }
        .asset-builder--composer {
            grid-template-columns: minmax(0, 780px) minmax(320px, 440px);
            max-width: 1380px;
            margin: 40px auto 0;
            gap: 34px;
        }
        .asset-composer-form {
            padding: 0;
            border: 0;
            background: transparent;
            box-shadow: none;
        }
        .asset-composer-stage {
            margin: 0;
            padding: 0;
            border: 0;
            background: transparent;
        }
        .asset-composer-topline {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin-bottom: 18px;
        }
        .asset-composer-topline span {
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.045);
            color: var(--text-muted);
            padding: 7px 10px;
            font-size: 0.78rem;
            font-weight: 700;
        }
        .asset-composer-stage .asset-prompt-head {
            margin-bottom: 18px;
        }
        .asset-composer-stage .asset-prompt-head h2 {
            max-width: 760px;
            font-size: 2.15rem;
            letter-spacing: -0.02em;
            line-height: 1.05;
        }
        .asset-composer-stage .asset-prompt-head p {
            font-size: 1rem;
        }
        .asset-prompt-field--main {
            border: 1px solid rgba(255, 255, 255, 0.13);
            background:
                radial-gradient(740px 260px at 50% -120px, rgba(255, 255, 255, 0.09), transparent 72%),
                rgba(12, 14, 18, 0.92);
            border-radius: 24px;
            padding: 20px 22px 18px;
            box-shadow: 0 24px 80px rgba(0, 0, 0, 0.32);
        }
        .asset-prompt-field--main span {
            color: var(--text-strong);
            font-size: 0.98rem;
        }
        .asset-prompt-field--main textarea {
            min-height: 210px;
            border: 0;
            border-radius: 0;
            background: transparent;
            padding: 8px 0 0;
            font-size: 1.08rem;
            line-height: 1.6;
        }
        .asset-prompt-field--main textarea:focus {
            background: transparent;
        }
        .asset-composer-quick-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 14px;
            margin-top: 14px;
        }
        .asset-composer-quick-grid .asset-prompt-field {
            border: 1px solid rgba(255, 255, 255, 0.11);
            background: rgba(255, 255, 255, 0.045);
            border-radius: 20px;
            padding: 14px 16px;
        }
        .asset-composer-quick-grid .asset-prompt-field :is(input, select) {
            border: 0;
            border-radius: 0;
            background: transparent;
            padding: 0;
            min-height: 30px;
            font-size: 1.05rem;
        }
        .asset-composer-upload-grid {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 14px;
            margin-top: 14px;
        }
        .asset-upload-block--composer {
            margin: 0;
            min-height: 185px;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            border-radius: 24px;
            background: rgba(255, 255, 255, 0.045);
        }
        .asset-upload-block--composer h3 {
            margin: 0 0 6px;
        }
        .asset-upload-block--composer .file-picker-button {
            background: rgba(255, 255, 255, 0.09);
            color: var(--text-strong);
        }
        .asset-payout-calculator--composer {
            margin: 14px 0 0;
            border-color: rgba(255, 255, 255, 0.11);
            background: rgba(255, 255, 255, 0.035);
        }
        .asset-advanced-fields {
            margin-top: 16px;
            border: 1px solid rgba(255, 255, 255, 0.11);
            border-radius: 20px;
            background: rgba(255, 255, 255, 0.035);
            overflow: hidden;
        }
        .asset-advanced-fields summary {
            list-style: none;
            cursor: pointer;
            padding: 18px 20px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 16px;
        }
        .asset-advanced-fields summary::-webkit-details-marker {
            display: none;
        }
        .asset-advanced-fields summary span {
            color: var(--text-strong);
            font-weight: 800;
        }
        .asset-advanced-fields summary small {
            color: var(--text-subtle);
            max-width: 420px;
            text-align: right;
            line-height: 1.45;
        }
        .asset-advanced-fields[open] summary {
            border-bottom: 1px solid rgba(255, 255, 255, 0.09);
        }
        .asset-advanced-content {
            padding: 18px 20px 22px;
        }
        .asset-builder--composer .asset-form-actions {
            padding-top: 18px;
        }
        .asset-builder--composer .asset-side {
            padding: 22px;
            border-radius: 24px;
            background: rgba(255, 255, 255, 0.035);
        }
        .asset-builder--composer .asset-preview-card {
            border-radius: 24px;
            background: rgba(255, 255, 255, 0.04);
        }
        .asset-builder--composer .asset-preview-card.decorated {
            border-color: color-mix(in srgb, var(--decoration-accent, var(--text-muted)) 48%, rgba(255, 255, 255, 0.14));
            background: rgba(255, 255, 255, 0.04);
        }
        .asset-builder--composer .asset-preview-thumb {
            height: 220px;
            background: rgba(255, 255, 255, 0.035);
        }
        .asset-builder--composer .asset-preview-body {
            padding: 20px;
        }
        .asset-builder--composer .asset-preview-body h3 {
            font-size: 1.45rem;
            margin-bottom: 12px;
        }
        .asset-builder--composer .asset-license-card {
            border-radius: 20px;
            background: rgba(255, 255, 255, 0.035);
        }
        .asset-sell-shell {
            width: min(1120px, calc(100vw - 48px));
            margin: 48px auto 0;
        }
        .asset-sell-form {
            display: flex;
            flex-direction: column;
            gap: 18px;
        }
        .asset-sell-command {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 18px;
        }
        .asset-sell-heading {
            text-align: center;
            max-width: 760px;
        }
        .asset-sell-eyebrow {
            display: inline-flex;
            margin-bottom: 12px;
            color: var(--text-subtle);
            font-size: 0.86rem;
            font-weight: 700;
            letter-spacing: 0.08em;
            text-transform: uppercase;
        }
        .asset-sell-heading h1 {
            margin: 0;
            font-size: 3rem;
            line-height: 1.04;
            letter-spacing: -0.04em;
        }
        .asset-sell-heading p {
            max-width: 640px;
            margin: 14px auto 0;
            color: var(--text-muted);
            line-height: 1.55;
        }
        .asset-command-box {
            width: min(920px, 100%);
            border: 1px solid rgba(255, 255, 255, 0.13);
            border-radius: 24px;
            background: rgba(9, 11, 16, 0.96);
            box-shadow: 0 26px 90px rgba(0, 0, 0, 0.36);
            overflow: hidden;
        }
        .asset-command-box textarea {
            width: 100%;
            min-height: 230px;
            resize: vertical;
            border: 0;
            background: transparent;
            color: var(--text-strong);
            font: inherit;
            font-size: 1.08rem;
            line-height: 1.65;
            padding: 26px 28px 18px;
            outline: none;
        }
        .asset-command-box textarea::placeholder {
            color: rgba(242, 242, 242, 0.38);
        }
        .asset-command-toolbar {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 12px;
            border-top: 1px solid rgba(255, 255, 255, 0.08);
            background: rgba(255, 255, 255, 0.035);
        }
        .asset-command-chip,
        .asset-command-field,
        .asset-command-submit {
            min-height: 42px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.06);
            color: var(--text-strong);
            font: inherit;
            font-weight: 700;
        }
        .asset-command-chip {
            padding: 0 15px;
            cursor: pointer;
        }
        .asset-command-field {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 0 13px;
        }
        .asset-command-field span {
            color: var(--text-subtle);
            font-size: 0.78rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
        }
        .asset-command-field input,
        .asset-command-field select {
            width: 86px;
            border: 0;
            background: transparent !important;
            box-shadow: none !important;
            color: var(--text-strong);
            font: inherit;
            font-weight: 700;
            min-height: auto;
            padding: 0 !important;
            outline: none;
        }
        .asset-command-field--select {
            margin-right: auto;
        }
        .asset-command-field--select select {
            width: 112px;
        }
        .asset-command-submit {
            padding: 0 18px;
            border-color: rgba(255, 255, 255, 0.86);
            background: rgba(255, 255, 255, 0.94);
            color: #090d10;
            cursor: pointer;
        }
        .asset-hidden-file-input {
            position: absolute;
            width: 1px;
            height: 1px;
            opacity: 0;
            pointer-events: none;
        }
        .asset-sell-status-grid {
            width: min(920px, 100%);
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 12px;
        }
        .asset-sell-status-card,
        .asset-sell-preview,
        .asset-sell-metrics {
            border: 1px solid rgba(255, 255, 255, 0.1);
            border-radius: 20px;
            background: rgba(255, 255, 255, 0.035);
            padding: 16px;
        }
        .asset-sell-status-card > span,
        .asset-sell-preview-head span,
        .asset-sell-metrics span {
            display: block;
            color: var(--text-subtle);
            font-size: 0.76rem;
            font-weight: 800;
            letter-spacing: 0.08em;
            text-transform: uppercase;
        }
        .asset-sell-status-card strong,
        .asset-sell-metrics strong {
            display: block;
            margin-top: 5px;
            color: var(--text-strong);
        }
        .asset-sell-status-card p {
            margin: 8px 0 0;
            color: var(--text-muted);
            font-size: 0.88rem;
            line-height: 1.5;
        }
        .asset-sell-support {
            display: grid;
            grid-template-columns: minmax(0, 1.25fr) minmax(280px, 0.75fr);
            gap: 14px;
            align-items: stretch;
        }
        .asset-sell-preview-head {
            display: flex;
            justify-content: space-between;
            gap: 12px;
            margin-bottom: 12px;
        }
        .asset-sell-preview-head em {
            color: var(--decoration-accent, var(--accent-primary));
            font-style: normal;
            font-size: 0.82rem;
            font-weight: 700;
        }
        .asset-sell-preview .asset-preview-card {
            display: grid;
            grid-template-columns: 190px minmax(0, 1fr);
            min-height: 190px;
            margin: 0;
            border-radius: 16px;
            background: rgba(255, 255, 255, 0.035);
        }
        .asset-sell-preview .asset-preview-thumb {
            height: 100%;
        }
        .asset-sell-preview .asset-preview-body {
            display: flex;
            flex-direction: column;
            justify-content: center;
            padding: 18px;
        }
        .asset-sell-preview .asset-preview-body h3 {
            font-size: 1.35rem;
            margin-bottom: 10px;
        }
        .asset-sell-metrics {
            display: grid;
            gap: 10px;
        }
        .asset-sell-metrics div {
            padding: 11px 12px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.04);
        }
        .asset-sell-shell .asset-advanced-fields {
            width: min(920px, 100%);
            margin: 0 auto;
        }
        .asset-sell-shell .asset-form-actions {
            justify-content: center;
            margin-top: 0;
        }
        .asset-upload-block {
            margin-top: 24px;
            padding: 16px;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.03);
        }
        .file-picker {
            display: inline-flex;
            align-items: center;
            gap: 12px;
            cursor: pointer;
        }
        .file-picker input[type="file"] {
            position: absolute;
            width: 1px;
            height: 1px;
            opacity: 0;
            pointer-events: none;
        }
        .file-picker-button {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 10px 16px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.18);
            background: rgba(255, 255, 255, 0.06);
            color: var(--text-primary);
            font-weight: 600;
            transition: transform 0.2s ease, border-color 0.2s ease;
        }
        .file-picker:hover .file-picker-button {
            border-color: rgba(255, 255, 255, 0.4);
            transform: translateY(-1px);
        }
        .asset-upload-list {
            display: flex;
            flex-direction: column;
            gap: 10px;
            margin-top: 12px;
        }
        .asset-upload-item {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            padding: 10px 12px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.04);
            color: var(--text-muted);
            font-size: 0.9rem;
        }
        .asset-upload-item strong {
            color: var(--text-primary);
            font-weight: 600;
        }
        .asset-upload-meta {
            display: block;
            margin-top: 4px;
            font-size: 0.78rem;
            color: var(--text-subtle);
        }
        .asset-upload-status {
            color: var(--text-subtle);
            font-size: 0.85rem;
            margin-top: 8px;
        }
        .asset-side {
            position: sticky;
            top: 110px;
        }
        .asset-license-card {
            padding: 16px;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.04);
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .asset-guidelines {
            list-style: none;
            padding: 0;
            margin: 0 0 16px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            color: var(--text-muted);
            font-size: 0.92rem;
        }
        .asset-guidelines li::before {
            content: "-";
            margin-right: 8px;
            color: var(--accent-secondary);
        }
        .asset-preview-card {
            margin-top: 12px;
            border-radius: 16px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.12);
            position: relative;
        }
        .asset-preview-thumb {
            height: 160px;
            background: rgba(255, 255, 255, 0.04);
            display: flex;
            align-items: center;
            justify-content: center;
            color: var(--text-subtle);
            position: relative;
            overflow: hidden;
        }
        .asset-preview-thumb img {
            width: 100%;
            height: 100%;
            object-fit: cover;
        }
        .asset-preview-body {
            padding: 16px;
        }
        .asset-detail-hero {
            display: grid;
            grid-template-columns: minmax(320px, 0.95fr) minmax(0, 1.05fr);
            gap: 28px;
            align-items: center;
            margin-top: 12px;
            position: relative;
            border-radius: 20px;
            padding: 18px;
        }
        .asset-detail-hero.decorated {
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.03);
            overflow: hidden;
        }
        .asset-detail-media {
            position: relative;
            border-radius: 16px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.12);
            aspect-ratio: 1 / 1;
            max-height: 560px;
            background: rgba(255, 255, 255, 0.035);
        }
        .asset-detail-media img {
            width: 100%;
            height: 100%;
            display: block;
            object-fit: cover;
        }
        .asset-detail-summary {
            display: flex;
            flex-direction: column;
            gap: 14px;
        }
        .asset-detail-description {
            color: var(--text-muted);
            line-height: 1.6;
        }
        .asset-detail-blocks {
            display: flex;
            flex-direction: column;
            gap: 18px;
        }
        .asset-detail-grid {
            display: flex;
            flex-direction: column;
            gap: 22px;
        }
        .asset-detail-block {
            padding: 0;
        }
        .asset-detail-block h3 {
            margin: 0 0 10px;
            font-size: 1rem;
            letter-spacing: 0.03em;
            color: var(--text-muted);
        }
        .asset-detail-block p {
            margin: 0;
            color: var(--text-default);
            line-height: 1.7;
            font-size: 1.02rem;
        }
        .asset-detail-price {
            font-size: 1.2rem;
            color: var(--text-strong);
            font-weight: 600;
        }
        .asset-detail-rating {
            margin: -6px 0 0;
            color: var(--text-muted);
            font-size: 0.95rem;
        }
        .asset-price-compare {
            margin-left: 8px;
            color: var(--text-subtle);
            text-decoration: line-through;
            font-weight: 500;
            font-size: 0.95rem;
        }
        .asset-detail-actions {
            display: flex;
            gap: 12px;
            flex-wrap: wrap;
            align-items: center;
        }
        .asset-gallery-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            gap: 16px;
        }
        .asset-gallery-grid img {
            width: 100%;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.12);
        }
        .asset-license-badge {
            font-size: 0.85rem;
            color: var(--accent-secondary);
        }
        .asset-detail-commerce {
            display: grid;
            grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
            gap: 18px;
            margin-top: 24px;
        }
        .asset-purchase-panel,
        .asset-seller-panel {
            position: sticky;
            top: 110px;
        }
        .asset-trust-metrics span {
            padding: 8px 10px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.05);
            color: var(--text-muted);
            font-size: 0.84rem;
        }
        .asset-public-review-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
            gap: 14px;
        }
        .asset-review-public,
        .asset-review-form {
            border: 1px solid rgba(255, 255, 255, 0.1);
            border-radius: 16px;
            background: rgba(255, 255, 255, 0.04);
            padding: 16px;
        }
        .asset-review-public p {
            color: var(--text-muted);
            line-height: 1.55;
        }
        .asset-review-public-score {
            color: var(--accent-secondary);
            font-weight: 800;
        }
        .asset-review-form {
            margin-top: 18px;
            display: grid;
            gap: 12px;
        }
        .asset-review-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
            gap: 20px;
        }
        .asset-review-shell {
            display: flex;
            flex-direction: column;
            gap: 18px;
        }
        .asset-review-header {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .asset-review-tabs {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
        }
        .asset-review-tabs .ghost-button.active {
            border-color: var(--accent-primary);
            color: var(--accent-primary);
        }
        .asset-review-section h3 {
            margin-top: 0;
        }
        .asset-review-card {
            display: grid;
            grid-template-columns: minmax(180px, 240px) minmax(0, 1fr);
            gap: 22px;
            padding: 20px;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.035);
            min-width: 0;
            align-items: start;
        }
        .asset-review-card--license {
            display: flex;
            flex-direction: column;
            gap: 16px;
        }
        .asset-review-header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 12px;
        }
        .asset-review-id {
            display: block;
            font-size: 0.8rem;
            color: var(--text-subtle);
            word-break: break-word;
        }
        .asset-review-meta-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
            gap: 12px;
        }
        .asset-review-meta-grid--compact {
            grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
        }
        .asset-review-meta {
            padding: 10px 12px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid rgba(255, 255, 255, 0.08);
            display: flex;
            flex-direction: column;
            gap: 4px;
            min-width: 0;
        }
        .asset-review-label {
            font-size: 0.7rem;
            letter-spacing: 0.12em;
            text-transform: uppercase;
            color: var(--text-subtle);
        }
        .asset-review-value {
            color: var(--text-strong);
            font-size: 0.92rem;
            word-break: break-word;
            overflow-wrap: anywhere;
        }
        .asset-review-answers {
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .asset-review-block {
            padding: 12px 14px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.08);
            background: rgba(255, 255, 255, 0.02);
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .asset-review-text {
            margin: 0;
            color: var(--text-muted);
            font-size: 0.9rem;
            line-height: 1.55;
            white-space: pre-wrap;
            overflow-wrap: anywhere;
            word-break: break-word;
        }
        .asset-review-docs {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
        }
        .asset-review-docs a {
            padding: 6px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.05);
            font-size: 0.8rem;
            max-width: 100%;
            overflow-wrap: anywhere;
            word-break: break-word;
        }
        .asset-review-thumb img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            border-radius: 12px;
        }
        .asset-review-thumb {
            position: relative;
            overflow: hidden;
            aspect-ratio: 1 / 1;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.035);
        }
        .asset-review-body {
            display: flex;
            flex-direction: column;
            gap: 10px;
            min-width: 0;
        }
        .asset-review-card-head {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 14px;
        }
        .asset-review-body h3 {
            margin: 0 0 4px;
            font-size: 1.45rem;
        }
        .asset-review-body > .subtle {
            margin: 0;
        }
        .asset-review-body p {
            overflow-wrap: anywhere;
            word-break: break-word;
        }
        .asset-review-details {
            display: flex;
            flex-direction: column;
            gap: 6px;
            font-size: 0.85rem;
            color: var(--text-muted);
        }
        .asset-review-detail strong {
            color: var(--text-subtle);
            margin-right: 6px;
        }
        .asset-review-actions {
            display: flex;
            gap: 10px;
            flex-wrap: wrap;
            align-items: center;
        }
        .asset-license-actions {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .asset-review-card--license .asset-license-actions {
            border-top: 1px solid rgba(255, 255, 255, 0.08);
            padding-top: 12px;
        }
        .asset-review-notes {
            width: 100%;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.04);
            padding: 10px 12px;
            color: var(--text-strong);
        }
        @media (max-width: 920px) {
            .asset-hero,
            .asset-detail-hero,
            .asset-builder,
            .asset-market-shell,
            .asset-detail-commerce,
            .asset-payout-calculator,
            .asset-prompt-grid,
            .asset-composer-upload-grid,
            .asset-sell-status-grid,
            .asset-sell-support,
            .asset-sell-preview .asset-preview-card {
                grid-template-columns: 1fr;
            }
            .asset-sell-shell {
                width: min(100%, calc(100vw - 28px));
                margin-top: 28px;
            }
            .asset-sell-heading {
                text-align: left;
            }
            .asset-sell-heading h1 {
                font-size: 2.2rem;
            }
            .asset-command-toolbar {
                align-items: stretch;
                flex-direction: column;
            }
            .asset-command-field,
            .asset-command-chip,
            .asset-command-submit {
                width: 100%;
                justify-content: center;
            }
            .asset-panel,
            .asset-side,
            .asset-purchase-panel,
            .asset-seller-panel {
                position: static;
            }
            .asset-cart {
                right: 16px;
                left: 16px;
                width: auto;
            }
            .asset-hero {
                padding-top: 0;
            }
            .asset-market-shell {
                margin-top: 28px;
            }
            .asset-panel {
                max-height: none;
                overflow: visible;
            }
            .asset-results-meta {
                align-items: stretch;
                flex-direction: column;
            }
            .asset-review-card {
                grid-template-columns: 1fr;
            }
            .asset-advanced-fields summary {
                align-items: flex-start;
                flex-direction: column;
            }
            .asset-advanced-fields summary small {
                text-align: left;
            }
        }
        @media (max-width: 640px) {
            .asset-price-row {
                grid-template-columns: 1fr;
            }
            .asset-empty {
                min-height: 240px;
                padding: 26px 18px;
            }
            .asset-empty-actions :is(.apply-button, .ghost-button),
            .asset-results-meta .ghost-button {
                width: 100%;
            }
        }
        .marketplace-card-portfolio {
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            gap: 10px;
            padding: 16px;
            border-radius: 16px;
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid rgba(255, 255, 255, 0.12);
            font-size: 0.9rem;
            color: var(--text-muted);
        }
        .marketplace-card-portfolio-header {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        .marketplace-card-portfolio-label {
            font-size: 0.7rem;
            letter-spacing: 0.18em;
            text-transform: uppercase;
            color: var(--text-subtle);
        }
        .marketplace-card-portfolio p {
            margin: 0;
            color: var(--text-muted);
            font-size: 0.88rem;
        }
        .marketplace-card-portfolio-meta {
            gap: 6px;
        }
        .marketplace-card-portfolio a {
            color: var(--accent-primary);
            font-weight: 600;
        }
        .marketplace-detail-modal {
            max-width: 980px;
            width: min(980px, 100%);
            resize: none;
            overflow-x: hidden;
            overflow-y: auto;
        }
        .marketplace-apply-modal {
            max-width: 720px;
            width: min(720px, 100%);
        }
        .marketplace-detail-header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            gap: 12px;
        }
        .marketplace-detail-eyebrow {
            display: flex;
            align-items: center;
            gap: 10px;
            flex-wrap: wrap;
        }
        .marketplace-detail-date {
            color: var(--text-subtle);
            font-size: 0.85rem;
        }
        .marketplace-detail-tags {
            display: flex;
            gap: 8px;
            flex-wrap: wrap;
        }
        .marketplace-detail-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 16px;
            margin-top: 12px;
        }
        .marketplace-detail-label {
            font-size: 0.7rem;
            letter-spacing: 0.18em;
            text-transform: uppercase;
            color: var(--text-subtle);
        }
        .marketplace-detail-subtext {
            font-size: 0.85rem;
            color: var(--text-muted);
        }
        .marketplace-detail-payment {
            list-style: none;
            padding: 0;
            margin: 0;
            display: flex;
            flex-direction: column;
            gap: 6px;
            color: var(--text-muted);
            font-size: 0.85rem;
        }
        .marketplace-detail-portfolio {
            margin-top: 12px;
            display: flex;
            flex-direction: column;
            gap: 6px;
            padding: 12px 14px;
            border-radius: 12px;
            border: 1px dashed rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.04);
            color: var(--text-muted);
        }
        .marketplace-detail-media {
            margin-top: 16px;
            border-radius: 16px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.1);
            background: rgba(255, 255, 255, 0.03);
        }
        .marketplace-detail-media img {
            display: block;
            width: 100%;
            max-height: 420px;
            object-fit: cover;
        }
        .marketplace-detail-portfolio a {
            color: var(--accent-primary);
            font-weight: 600;
            display: inline-flex;
            align-items: center;
            gap: 6px;
        }
        .marketplace-detail-profile {
            margin-top: 12px;
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .marketplace-detail-recent {
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .profile-recent-row {
            padding: 12px 14px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid rgba(255, 255, 255, 0.12);
        }
        .profile-recent-row strong {
            display: block;
        }
        .profile-recent-row .subtle {
            margin: 6px 0 0;
            font-size: 0.78rem;
        }
        .markdown-body h1,
        .markdown-body h2,
        .markdown-body h3,
        .markdown-body h4 {
            margin: 0 0 12px;
            color: var(--text-strong);
            letter-spacing: -0.01em;
        }
        .markdown-body h1 {
            font-size: 1.65rem;
        }
        .markdown-body h2 {
            font-size: 1.4rem;
        }
        .markdown-body h3 {
            font-size: 1.2rem;
        }
        .markdown-body h4 {
            font-size: 1.05rem;
        }
        .markdown-body p {
            margin: 0 0 12px;
            color: var(--text-muted);
            line-height: 1.65;
        }
        .markdown-body ul {
            padding-left: 20px;
            margin: 0 0 16px;
            color: var(--text-muted);
        }
        .markdown-body ol {
            padding-left: 22px;
            margin: 0 0 16px;
            color: var(--text-muted);
        }
        .markdown-body blockquote {
            margin: 0 0 16px;
            padding: 12px 16px;
            border-left: 3px solid rgba(95, 227, 197, 0.6);
            background: rgba(95, 227, 197, 0.08);
            color: var(--text-muted);
            border-radius: 12px;
        }
        .markdown-body code {
            background: rgba(255, 255, 255, 0.08);
            padding: 2px 6px;
            border-radius: 6px;
            font-size: 0.85rem;
        }
        .markdown-body a {
            color: var(--accent-primary);
            text-decoration: underline;
        }
        .markdown-body pre {
            margin: 0 0 16px;
            padding: 14px 16px;
            border-radius: 12px;
            background: rgba(10, 12, 20, 0.7);
            border: 1px solid rgba(255, 255, 255, 0.08);
            overflow-x: auto;
            color: var(--text-strong);
        }
        .markdown-body pre code {
            display: block;
            background: transparent;
            padding: 0;
            font-size: 0.85rem;
            line-height: 1.6;
        }
        .markdown-body .subtext {
            margin: 0 0 10px;
            color: var(--text-subtle);
            font-size: 0.85rem;
        }
        .marketplace-detail-meta {
            display: flex;
            flex-direction: column;
            gap: 8px;
            margin-top: 12px;
        }
        .marketplace-detail-meta ul {
            list-style: none;
            padding: 0;
            margin: 0;
            display: flex;
            flex-direction: column;
            gap: 6px;
            color: var(--text-muted);
        }
        .marketplace-detail-actions {
            display: flex;
            gap: 12px;
            flex-wrap: wrap;
            margin-top: 12px;
        }
        .marketplace-apply-copy {
            margin: 0;
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.9rem;
        }
        .marketplace-form-note {
            color: var(--text-subtle);
            font-size: 0.82rem;
        }
        .marketplace-create-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            gap: 16px;
        }
        @media (min-width: 1200px) {
            .marketplace-card-actions {
                grid-template-columns: repeat(3, minmax(0, 1fr));
            }
            .marketplace-card-actions .apply-button {
                grid-column: span 1;
            }
        }
        .portfolio-card {
            background: transparent;
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 20px;
            padding: 24px;
            display: flex;
            flex-direction: column;
            gap: 16px;
            overflow: hidden;
            word-break: break-word;
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 18px 46px rgba(7, 10, 22, 0.28);
        }
        .portfolio-card h2 {
            margin: 0;
        }
        .portfolio-tagline {
            margin: 0;
            color: var(--portfolio-text-color);
            opacity: 0.92;
            font-size: 1.08rem;
            line-height: 1.55;
        }
        .portfolio-snippet {
            color: rgba(242, 242, 242, 0.65);
            font-size: 0.92rem;
        }
        .portfolio-card-meta {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            color: rgba(242, 242, 242, 0.65);
            font-size: 0.85rem;
        }
        .portfolio-card-footer {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            flex-wrap: wrap;
            font-size: 0.85rem;
            color: rgba(242, 242, 242, 0.55);
        }
        .portfolio-hero {
            gap: 40px;
            align-items: flex-start;
        }
        .portfolio-page {
            --portfolio-font-body: var(--font-sans);
            --portfolio-font-display: var(--font-display);
            --portfolio-text-color: rgba(242, 242, 242, 0.9);
            --portfolio-heading-color: #f5f6ff;
            --immersive-nav-primary-rgb: 95, 227, 197;
            --immersive-nav-secondary-rgb: 126, 166, 255;
            --immersive-nav-ink-rgb: 247, 244, 239;
            --immersive-nav-shadow-rgb: 8, 10, 16;
            --immersive-nav-surface-rgb: 16, 24, 32;
            --immersive-nav-canvas-rgb: 8, 10, 16;
            --immersive-nav-border-rgb: 115, 160, 176;
            --portfolio-scene-background:
                radial-gradient(120% 90% at 22% 8%, rgba(226, 182, 122, 0.22), transparent 62%),
                radial-gradient(100% 78% at 84% 16%, rgba(95, 227, 197, 0.18), transparent 64%),
                linear-gradient(150deg, rgba(12, 14, 22, 0.95), rgba(8, 10, 16, 0.98));
            --portfolio-scene-accent: rgba(126, 166, 255, 0.45);
            --portfolio-motion-preset: default;
            position: relative;
            isolation: isolate;
        }
        .portfolio-page .portfolio-shell {
            position: relative;
            z-index: 2;
        }
        .portfolio-scene {
            position: fixed;
            inset: 0;
            pointer-events: none;
            overflow: hidden;
            z-index: 0;
        }
        .portfolio-page:not(.portfolio-page-decorated) .portfolio-scene {
            display: none;
        }
        .portfolio-scene::before,
        .portfolio-scene::after {
            content: "";
            position: absolute;
            inset: -6%;
            pointer-events: none;
        }
        .portfolio-scene::before {
            background: var(--portfolio-scene-background);
            background-size: 132% 132%;
            background-repeat: no-repeat;
            opacity: 0.42;
            filter: saturate(1.04);
            transform: translate3d(0, 0, 0);
        }
        .portfolio-scene::after {
            background:
                radial-gradient(58% 42% at 14% 16%, var(--portfolio-scene-accent), transparent 72%),
                radial-gradient(64% 52% at 86% 18%, var(--portfolio-scene-accent), transparent 78%);
            opacity: 0.08;
            transform: translate3d(0, 0, 0);
        }
        .portfolio-page.portfolio-page-decorated .portfolio-scene::before {
            opacity: 0.56;
        }
        .portfolio-page.portfolio-page-decorated .portfolio-hero h1,
        .portfolio-page.portfolio-page-decorated .portfolio-tagline {
            transform: translate3d(0, 0, 0);
            will-change: transform, opacity;
        }
        .portfolio-page.portfolio-page-decorated.portfolio-motion-terminal .portfolio-shell h1,
        .portfolio-page.portfolio-page-decorated.portfolio-motion-terminal .portfolio-shell h2 {
            text-shadow: 0 0 18px rgba(125, 255, 182, 0.24);
        }
        .portfolio-page.portfolio-page-decorated.portfolio-motion-cosmic .portfolio-shell h1,
        .portfolio-page.portfolio-page-decorated.portfolio-motion-cosmic .portfolio-shell h2 {
            text-shadow:
                0 0 12px rgba(181, 149, 255, 0.26),
                0 0 24px rgba(126, 203, 255, 0.2);
        }
        .portfolio-page.portfolio-page-decorated.portfolio-motion-blueprint .portfolio-shell h1,
        .portfolio-page.portfolio-page-decorated.portfolio-motion-blueprint .portfolio-shell h2 {
            text-shadow: 0 0 14px rgba(126, 203, 255, 0.28);
        }
        .portfolio-shell .section-block,
        .portfolio-shell .hero,
        .portfolio-shell .meta-card,
        .portfolio-shell .media-card,
        .portfolio-shell .portfolio-tagline,
        .portfolio-shell .portfolio-about,
        .portfolio-shell .status-description,
        .portfolio-shell .portfolio-engagement p {
            font-family: var(--portfolio-font-body);
            color: var(--portfolio-text-color);
        }
        .portfolio-shell h1,
        .portfolio-shell h2,
        .portfolio-shell h3 {
            font-family: var(--portfolio-font-display);
            color: var(--portfolio-heading-color);
            letter-spacing: -0.01em;
        }
        .portfolio-page.portfolio-page-decorated .portfolio-shell.portfolio-shell-decorated {
            padding: 0;
            border-radius: 0;
        }
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .hero,
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .section-block,
        .portfolio-page.portfolio-page-decorated .portfolio-shell .meta-card,
        .portfolio-page.portfolio-page-decorated .portfolio-shell .media-card {
            background: transparent;
            border-color: transparent;
            box-shadow: none;
            backdrop-filter: none;
        }
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .hero,
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .section-block {
            border-radius: 0;
        }
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .hero {
            padding: 0 0 26px;
            margin-bottom: 14px;
            border-bottom: 1px solid rgba(255, 255, 255, 0.12);
        }
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .section-block {
            padding: 24px 0;
            margin-top: 0;
            border-top: 1px solid rgba(255, 255, 255, 0.08);
        }
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .section-block.portfolio-engagement {
            margin-top: 14px;
            padding: 16px 18px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 16px;
            background:
                linear-gradient(145deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0.02)),
                radial-gradient(120% 100% at 18% 15%, rgba(255, 255, 255, 0.06), transparent 65%);
        }
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .section-block.portfolio-engagement h2 {
            margin-bottom: 8px;
        }
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .section-block.portfolio-engagement p {
            display: inline-flex;
            align-items: center;
            gap: 10px;
            margin: 0;
            padding: 8px 12px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.04);
            color: rgba(242, 242, 242, 0.9);
            font-weight: 600;
        }
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .section-block:hover,
        .portfolio-page.portfolio-page-decorated .portfolio-shell > .hero:hover,
        .portfolio-page.portfolio-page-decorated .portfolio-shell .meta-card:hover,
        .portfolio-page.portfolio-page-decorated .portfolio-shell .media-card:hover {
            transform: none;
            border-color: transparent;
            box-shadow: none;
        }
        .portfolio-hero .hero-col {
            flex: 1 1 60%;
            display: flex;
            flex-direction: column;
            gap: 18px;
        }
        .portfolio-hero .hero-meta {
            flex: 1 1 40%;
            display: flex;
            flex-direction: column;
            gap: 20px;
        }
        .portfolio-eyebrow-grid {
            display: flex;
            align-items: center;
            gap: 10px;
            flex-wrap: wrap;
            text-transform: uppercase;
            letter-spacing: 0.12em;
            font-size: 0.74rem;
        }
        .portfolio-hero-emblem {
            width: 56px;
            height: 56px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.2);
            display: inline-grid;
            place-items: center;
            background: linear-gradient(145deg, rgba(255, 255, 255, 0.12), rgba(255, 255, 255, 0.02));
            box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.06);
        }
        .portfolio-hero-emblem-core {
            width: 26px;
            height: 26px;
            border-radius: var(--ds-radius-sm, 3px);
            background:
                radial-gradient(circle at 32% 30%, rgba(255, 255, 255, 0.95), rgba(255, 255, 255, 0.22) 34%, transparent 54%),
                radial-gradient(circle at 65% 68%, var(--decoration-accent, #7ea6ff), rgba(12, 16, 26, 0.4) 70%);
            box-shadow:
                inset 0 0 0 1px rgba(255, 255, 255, 0.26),
                0 10px 18px rgba(0, 0, 0, 0.34);
        }
        .status-line {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 16px;
        }
        .share-buttons {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
        }
        .hero-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 16px;
        }
        .portfolio-page.portfolio-import-mode .portfolio-scene {
            display: none;
        }
        .portfolio-page.portfolio-import-mode {
            width: calc(100vw - clamp(20px, 3.6vw, 48px));
            max-width: 1800px;
            margin-left: 50%;
            transform: translateX(-50%);
        }
        body[data-immersive-portfolio="true"] main > .container {
            max-width: none;
            padding-left: clamp(10px, 1.8vw, 24px);
            padding-right: clamp(10px, 1.8vw, 24px);
        }
        body[data-immersive-portfolio="true"] main {
            padding: 16px 0 24px;
        }
        body[data-immersive-portfolio="true"] main::before {
            opacity: 0.14;
        }
        .portfolio-import-mode .portfolio-shell {
            gap: 0;
        }
        .portfolio-import-mode .portfolio-hero,
        .portfolio-import-mode .portfolio-contact,
        .portfolio-import-mode .portfolio-engagement {
            display: none;
        }
        .portfolio-import-mode .portfolio-hero + .portfolio-immersive-section {
            margin-top: 0;
        }
        .portfolio-immersive-section {
            position: relative;
            display: flex;
            flex-direction: column;
            gap: 0;
            padding: 0;
            margin: 0;
            border: 0;
            background: transparent;
            box-shadow: none;
            overflow: visible;
        }
        .portfolio-immersive-overlay {
            position: sticky;
            top: clamp(10px, 1.6vw, 20px);
            z-index: 6;
            display: flex;
            flex-direction: column;
            align-items: stretch;
            gap: 12px;
            margin: 0;
            padding: clamp(14px, 1.9vw, 22px);
            border-radius: 20px 20px 0 0;
            border: 1px solid rgba(var(--immersive-nav-border-rgb), 0.58);
            border-bottom: 0;
            background:
                linear-gradient(
                    148deg,
                    rgba(var(--immersive-nav-surface-rgb), 0.92),
                    rgba(var(--immersive-nav-primary-rgb), 0.24)
                ),
                linear-gradient(
                    180deg,
                    rgba(var(--immersive-nav-canvas-rgb), 0.9),
                    rgba(var(--immersive-nav-shadow-rgb), 0.88)
                );
            backdrop-filter: blur(16px) saturate(135%);
            box-shadow: 0 16px 36px rgba(3, 7, 16, 0.52);
        }
        .portfolio-immersive-head {
            max-width: min(980px, 100%);
            margin: 0;
            padding: 0;
            border: 0;
            background: transparent;
            box-shadow: none;
        }
        .portfolio-immersive-head h2 {
            margin: 0;
            font-size: clamp(1.12rem, 1.85vw, 1.46rem);
            color: rgb(var(--immersive-nav-ink-rgb));
        }
        .portfolio-immersive-head p {
            margin: 8px 0 0;
            color: rgba(var(--immersive-nav-ink-rgb), 0.86);
            max-width: 72ch;
            font-size: 0.94rem;
            line-height: 1.5;
        }
        .portfolio-immersive-options {
            width: 100%;
            display: grid;
            grid-template-columns: repeat(4, minmax(0, 1fr));
            gap: 10px;
        }
        .portfolio-immersive-options .apply-button,
        .portfolio-immersive-options .ghost-button {
            justify-content: center;
            text-align: center;
            min-height: 44px;
            border-radius: var(--ds-radius-sm, 3px);
            border-color: rgba(var(--immersive-nav-border-rgb), 0.62);
            color: rgb(var(--immersive-nav-ink-rgb));
            background: linear-gradient(
                135deg,
                rgba(var(--immersive-nav-shadow-rgb), 0.82),
                rgba(var(--immersive-nav-primary-rgb), 0.24)
            );
            backdrop-filter: blur(10px) saturate(125%);
            box-shadow: 0 10px 20px rgba(4, 8, 18, 0.3);
        }
        .portfolio-immersive-options .apply-button {
            background: linear-gradient(
                120deg,
                rgba(var(--immersive-nav-secondary-rgb), 0.5),
                rgba(var(--immersive-nav-primary-rgb), 0.4)
            );
        }
        .portfolio-immersive-options .ghost-button:hover,
        .portfolio-immersive-options .ghost-button:focus-visible,
        .portfolio-immersive-options .apply-button:hover,
        .portfolio-immersive-options .apply-button:focus-visible {
            border-color: rgba(var(--immersive-nav-border-rgb), 0.82);
            box-shadow: 0 14px 30px rgba(4, 8, 18, 0.44);
            filter: brightness(1.07);
        }
        .portfolio-immersive-note {
            margin: 0;
            padding: 9px 12px;
            border-radius: 12px;
            border: 1px solid rgba(var(--immersive-nav-secondary-rgb), 0.34);
            background: rgba(var(--immersive-nav-shadow-rgb), 0.54);
            color: rgba(var(--immersive-nav-ink-rgb), 0.86);
            font-size: 0.82rem;
            line-height: 1.45;
        }
        .portfolio-immersive-frame-shell {
            position: relative;
            border-radius: 0 0 20px 20px;
            overflow: hidden;
            min-height: calc(100vh - 228px);
            min-height: calc(100dvh - 228px);
            border: 1px solid rgba(var(--immersive-nav-border-rgb), 0.58);
            border-top: 0;
            background:
                linear-gradient(
                    180deg,
                    rgba(var(--immersive-nav-canvas-rgb), 0.98),
                    rgba(var(--immersive-nav-shadow-rgb), 0.95)
                );
            box-shadow: 0 30px 70px rgba(3, 6, 14, 0.58);
        }
        .portfolio-immersive-frame {
            width: 100%;
            height: 100%;
            min-height: calc(100vh - 228px);
            min-height: calc(100dvh - 228px);
            border: 0;
            display: block;
            background: rgb(var(--immersive-nav-shadow-rgb));
        }
        .portfolio-assets-section {
            display: flex;
            flex-direction: column;
            gap: 16px;
        }
        .portfolio-assets-header {
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .portfolio-assets-header h2 {
            margin: 0;
        }
        .portfolio-assets-header p {
            margin: 0;
            color: rgba(242, 242, 242, 0.74);
            line-height: 1.5;
            font-size: 0.92rem;
        }
        .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section {
            margin-top: 0;
            padding: clamp(18px, 2vw, 28px) clamp(18px, 2vw, 28px) clamp(22px, 2.2vw, 32px);
            border-radius: 0;
            border: 1px solid rgba(var(--immersive-nav-border-rgb), 0.52);
            border-top: 0;
            background:
                linear-gradient(
                    180deg,
                    rgba(var(--immersive-nav-canvas-rgb), 0.92),
                    rgba(var(--immersive-nav-shadow-rgb), 0.9)
                ),
                radial-gradient(
                    120% 72% at 14% 8%,
                    rgba(var(--immersive-nav-primary-rgb), 0.18),
                    transparent 64%
                );
            box-shadow: none;
        }
        .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section + .portfolio-assets-section {
            border-top: 1px solid rgba(var(--immersive-nav-border-rgb), 0.24);
        }
        .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section:last-of-type {
            border-radius: 0 0 20px 20px;
        }
        .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section .asset-grid {
            gap: 20px;
        }
        .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section .asset-card {
            background:
                linear-gradient(
                    145deg,
                    rgba(var(--immersive-nav-surface-rgb), 0.72),
                    rgba(var(--immersive-nav-shadow-rgb), 0.68)
                );
            border-color: rgba(var(--immersive-nav-border-rgb), 0.42);
            box-shadow: 0 18px 34px rgba(4, 8, 18, 0.32);
        }
        .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section .asset-card-thumb {
            background: rgba(var(--immersive-nav-canvas-rgb), 0.65);
        }
        .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section .asset-card-actions .ghost-button {
            border-color: rgba(var(--immersive-nav-border-rgb), 0.58);
            color: rgba(var(--immersive-nav-ink-rgb), 0.92);
            background: rgba(var(--immersive-nav-shadow-rgb), 0.6);
        }
        .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section .asset-like-button.is-liked {
            border-color: rgba(var(--immersive-nav-secondary-rgb), 0.72);
            background: rgba(var(--immersive-nav-secondary-rgb), 0.28);
            color: rgb(var(--immersive-nav-ink-rgb));
        }
        .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section .asset-remove-button {
            border-color: rgba(255, 107, 107, 0.58);
        }
        .portfolio-about-section {
            margin-bottom: 40px;
        }
        .portfolio-about {
            color: var(--portfolio-text-color);
            font-size: 1.08rem;
            white-space: normal;
            line-height: 1.7;
        }
        .portfolio-about.markdown-body p,
        .portfolio-about.markdown-body ul {
            color: var(--portfolio-text-color);
        }
        .portfolio-focus-tools {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
            gap: 32px;
            margin-bottom: 40px;
        }
        .portfolio-focus-tools h2 {
            margin: 0 0 12px;
        }
        .portfolio-gallery {
            margin-bottom: 40px;
        }
        .portfolio-media-hint {
            margin: 8px 0 14px;
            font-size: 0.96rem;
            color: rgba(242, 242, 242, 0.72);
            line-height: 1.5;
        }
        .portfolio-media-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
            gap: 24px;
            align-items: stretch;
        }
        .media-card figcaption {
            font-size: 0.95rem;
            line-height: 1.5;
        }
        .media-card-audio .media-audio-frame {
            padding: 18px;
            border-radius: 12px;
            margin: 14px;
            background: rgba(7, 10, 18, 0.78);
            border: 1px solid rgba(255, 255, 255, 0.1);
        }
        .media-card-audio audio {
            width: 100%;
        }
        .media-card-document .media-card-doc-frame {
            margin: 14px;
            border-radius: 12px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.1);
            min-height: 280px;
            background: rgba(255, 255, 255, 0.03);
        }
        .media-card-document .media-card-doc-frame iframe {
            width: 100%;
            height: 320px;
            border: 0;
            display: block;
            background: #fff;
        }
        .media-card-document figcaption {
            padding: 0 18px 18px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            color: rgba(242, 242, 242, 0.78);
        }
        .media-card-alt .media-card-body {
            padding: 24px;
            display: flex;
            flex-direction: column;
            gap: 16px;
            background: rgba(255, 255, 255, 0.02);
            height: 100%;
        }
        .media-card-body a {
            color: var(--accent-primary);
            font-weight: 600;
            font-size: 0.92rem;
        }
        .portfolio-links ul {
            list-style: none;
            padding: 0;
            margin: 0;
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .portfolio-links a {
            color: var(--accent-primary);
            font-weight: 600;
            font-size: 1rem;
        }
        .portfolio-contact {
            display: flex;
            flex-direction: column;
            gap: 16px;
            margin-bottom: 32px;
        }
        .meta-card {
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 16px;
            padding: 16px;
            background: rgba(255, 255, 255, 0.02);
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .meta-card strong {
            font-size: 1.05rem;
            line-height: 1.45;
            word-break: break-word;
        }
        .meta-card a {
            color: var(--accent-primary);
            font-weight: 600;
            word-break: break-all;
        }
        .portfolio-engagement {
            margin-bottom: 32px;
        }
        .portfolio-engagement p {
            margin: 0;
            color: rgba(242, 242, 242, 0.7);
            font-size: 0.98rem;
        }
        .preview-highlight-card {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 12px 18px;
            border-radius: 12px;
            background: rgba(95, 227, 197, 0.12);
            border: 1px solid rgba(95, 227, 197, 0.3);
            color: var(--accent-primary);
            font-weight: 600;
        }
        .portfolio-review-card {
            display: flex;
            flex-direction: column;
            gap: 16px;
            background: linear-gradient(135deg, rgba(255, 255, 255, 0.04), rgba(255, 255, 255, 0.02));
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 20px;
            padding: 20px;
        }
        .portfolio-review-header {
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .portfolio-review-header p {
            margin: 6px 0;
            color: rgba(242, 242, 242, 0.68);
            font-size: 0.9rem;
        }
        .portfolio-review-links {
            display: flex;
            gap: 12px;
            align-items: center;
            flex-wrap: wrap;
            font-size: 0.85rem;
            color: rgba(242, 242, 242, 0.6);
        }
        .portfolio-review-form {
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .portfolio-review-form textarea {
            background: rgba(255, 255, 255, 0.05);
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: 12px;
            padding: 12px;
            color: #f2f2f2;
            font-family: inherit;
        }
        .portfolio-review-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
        }
        .portfolio-review-status {
            font-size: 0.9rem;
        }
        .portfolio-review-tagline {
            color: rgba(242, 242, 242, 0.68);
            font-size: 0.95rem;
        }
        .portfolio-review-summary {
            color: rgba(242, 242, 242, 0.65);
            font-size: 0.9rem;
        }
        .highlight-panel ul {
            margin: 12px 0 0;
            padding-left: 20px;
            color: rgba(242, 242, 242, 0.65);
            font-size: 0.92rem;
            line-height: 1.6;
        }
        .highlight-actions {
            display: flex;
            gap: 12px;
            flex-wrap: wrap;
            margin-top: 16px;
        }
        .staff-skill-card {
            gap: 16px;
        }
        .skill-card-header {
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .skill-card-header h3 {
            margin: 0;
        }
        .skill-card-applicant {
            color: var(--text-subtle);
            font-size: 0.88rem;
        }
        .skill-card-meta {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
            gap: 12px;
            margin: 0;
        }
        .skill-card-meta dt {
            font-size: 0.78rem;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: var(--text-subtle);
            margin: 0 0 4px;
        }
        .staff-department-section {
            margin-top: 24px;
        }
        .staff-department-grid {
            grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
        }
        .staff-department-card h3 {
            margin: 0;
        }
        .staff-panel {
            position: relative;
            padding: 28px;
            border-radius: var(--radius-xl);
            border: 1px solid var(--border-soft);
            background: linear-gradient(
                    135deg,
                    rgba(95, 227, 197, 0.12),
                    rgba(12, 14, 20, 0.85) 45%,
                    rgba(226, 182, 122, 0.18)
                ),
                rgba(12, 14, 20, 0.75);
            box-shadow: var(--shadow-soft);
            overflow: hidden;
            display: flex;
            flex-direction: column;
            max-height: calc(100vh - var(--nav-height) - 32px);
        }
        .staff-panel .section-block {
            max-width: 100%;
        }
        .staff-panel::before {
            content: "";
            position: absolute;
            inset: 0;
            background: radial-gradient(
                    520px 320px at 12% 10%,
                    rgba(95, 227, 197, 0.18),
                    transparent 60%
                ),
                radial-gradient(
                    480px 360px at 92% 0%,
                    rgba(226, 182, 122, 0.18),
                    transparent 62%
                );
            opacity: 0.8;
            pointer-events: none;
        }
        .staff-panel__header {
            position: relative;
            z-index: 1;
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 24px;
            flex-wrap: wrap;
            padding-top: 18px;
        }
        .staff-panel__controls {
            position: absolute;
            top: 16px;
            left: 16px;
            display: flex;
            gap: 8px;
            z-index: 2;
        }
        .staff-panel__controls [data-panel-return] {
            display: none;
        }
        .panel-control {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 6px 12px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.16);
            background: rgba(12, 14, 20, 0.72);
            color: var(--text-subtle);
            font-size: 0.78rem;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            cursor: pointer;
        }
        .panel-control__icon {
            width: 18px;
            height: 18px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
        }
        .panel-control__icon svg {
            width: 16px;
            height: 16px;
        }
        .panel-control:hover {
            color: #f7f4ef;
            border-color: rgba(95, 227, 197, 0.4);
        }
        .staff-panel__intro h2 {
            margin: 10px 0 6px;
            font-size: clamp(1.6rem, 2vw, 2rem);
        }
        .staff-panel__badge {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 6px 12px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.16);
            background: rgba(15, 18, 26, 0.65);
            font-size: 0.72rem;
            letter-spacing: 0.12em;
            text-transform: uppercase;
            color: var(--text-subtle);
        }
        .staff-panel__badge .badge-icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 22px;
            height: 22px;
            border-radius: 8px;
            background: rgba(255, 255, 255, 0.12);
        }
        .staff-panel__badge svg {
            width: 14px;
            height: 14px;
        }
        .staff-panel__stats {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
            gap: 12px;
            min-width: min(420px, 100%);
        }
        .panel-stat {
            padding: 12px 14px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(12, 14, 20, 0.6);
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        .panel-stat span {
            color: var(--text-subtle);
            font-size: 0.78rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
        }
        .panel-stat strong {
            font-size: 1.2rem;
        }
        .center-chips {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin-top: 12px;
        }
        .center-chip {
            padding: 4px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.16);
            background: rgba(12, 14, 20, 0.55);
            font-size: 0.75rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            color: var(--text-subtle);
        }
        .staff-centers {
            position: relative;
            z-index: 1;
            margin-top: 24px;
            display: grid;
            grid-template-columns: minmax(200px, 260px) 1fr;
            gap: 24px;
            align-items: start;
            flex: 1;
            min-height: 0;
        }
        .staff-centers__nav {
            display: flex;
            flex-direction: column;
            gap: 10px;
            position: sticky;
            top: calc(var(--nav-height) + 20px);
        }
        .center-tab {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 12px 14px;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.1);
            background: rgba(12, 14, 20, 0.6);
            color: var(--text-muted);
            font-weight: 600;
            font-size: 0.9rem;
            text-align: left;
            cursor: pointer;
            transition:
                background var(--motion-duration-short) var(--motion-ease-standard),
                color var(--motion-duration-short) var(--motion-ease-standard),
                border-color var(--motion-duration-short) var(--motion-ease-standard);
        }
        .center-tab__icon {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 26px;
            height: 26px;
            border-radius: 10px;
            background: rgba(255, 255, 255, 0.08);
            border: 1px solid rgba(255, 255, 255, 0.12);
        }
        .center-tab__icon svg {
            width: 16px;
            height: 16px;
        }
        .center-tab.is-active,
        .center-tab:hover {
            border-color: rgba(95, 227, 197, 0.4);
            color: #f7f4ef;
            background: linear-gradient(
                135deg,
                rgba(95, 227, 197, 0.22),
                rgba(12, 14, 20, 0.85)
            );
        }
        .staff-center {
            display: none;
            animation: motion-fade-up 320ms var(--motion-ease-decelerate);
        }
        .staff-center.is-active {
            display: block;
        }
        .staff-centers__content {
            min-height: 0;
            overflow: auto;
            padding-right: 4px;
            max-height: calc(100vh - var(--nav-height) - 260px);
        }
        .staff-panel--fullscreen {
            position: fixed;
            inset: 0;
            margin: 0;
            border-radius: 0;
            max-height: none;
            width: 100%;
            height: 100%;
            z-index: 9000;
            animation: staffDock 360ms var(--motion-ease-decelerate);
            background: #0b0d11;
            border: 0;
            box-shadow: none;
        }
        .staff-panel--fullscreen::before {
            opacity: 0;
        }
        .staff-panel--fullscreen .staff-panel__controls [data-panel-return] {
            display: inline-flex;
        }
        body.staff-panel-fullscreen {
            overflow: hidden;
            background: #0b0d11;
        }
        body.staff-panel-fullscreen #site-nav,
        body.staff-panel-fullscreen header[data-nav-mode],
        body.staff-panel-fullscreen .nav-reveal,
        body.staff-panel-fullscreen .nav-dock-indicator {
            display: none;
        }
        body.staff-panel-fullscreen main {
            padding: 0 !important;
        }
        body.staff-panel-fullscreen .staff-centers__content {
            max-height: calc(100vh - 220px);
        }
        .center-stack {
            display: flex;
            flex-direction: column;
            gap: 22px;
        }
        .mini-tab-group {
            display: flex;
            flex-direction: column;
            gap: 18px;
        }
        .mini-tabs {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            padding: 8px;
            border-radius: 16px;
            border: 1px solid rgba(255, 255, 255, 0.1);
            background: rgba(12, 14, 20, 0.6);
        }
        .mini-tab {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 8px 14px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid transparent;
            background: transparent;
            color: var(--text-subtle);
            font-weight: 600;
            font-size: 0.85rem;
            cursor: pointer;
        }
        .mini-tab__icon {
            width: 18px;
            height: 18px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
        }
        .mini-tab__icon svg {
            width: 16px;
            height: 16px;
        }
        .mini-tab.is-active,
        .mini-tab:hover {
            color: #f7f4ef;
            border-color: rgba(255, 255, 255, 0.2);
            background: rgba(95, 227, 197, 0.18);
        }
        .mini-panel {
            display: none;
        }
        .mini-panel.is-active {
            display: block;
        }
        .footprint-member {
            display: flex;
            align-items: center;
            gap: 12px;
        }
        .avatar-chip {
            width: 36px;
            height: 36px;
            border-radius: var(--ds-radius-sm, 3px);
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.18);
            background: rgba(255, 255, 255, 0.08);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-weight: 700;
        }
        .avatar-chip img {
            width: 100%;
            height: 100%;
            object-fit: cover;
        }
        .avatar-chip--fallback {
            color: rgba(255, 255, 255, 0.72);
            font-size: 0.85rem;
        }
        .userbase-hero {
            display: flex;
            gap: 14px;
            align-items: center;
            margin-bottom: 10px;
        }
        .userbase-avatar {
            width: 48px;
            height: 48px;
            border-radius: 16px;
            overflow: hidden;
            border: 1px solid rgba(255, 255, 255, 0.18);
            background: rgba(255, 255, 255, 0.08);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-weight: 700;
        }
        .userbase-avatar img {
            width: 100%;
            height: 100%;
            object-fit: cover;
        }
        .userbase-avatar--fallback {
            color: rgba(255, 255, 255, 0.8);
        }
        .detail-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
            gap: 12px;
        }
        .detail-item {
            display: flex;
            flex-direction: column;
            gap: 4px;
            padding: 10px 12px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.08);
            background: rgba(12, 14, 20, 0.4);
        }
        .detail-item span {
            font-size: 0.72rem;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            color: var(--text-subtle);
        }
        .detail-item strong {
            font-size: 0.92rem;
            color: var(--text-strong);
            word-break: break-word;
        }
        .detail-list {
            list-style: none;
            padding: 0;
            margin: 0;
            display: flex;
            flex-direction: column;
            gap: 6px;
            color: var(--text-subtle);
            font-size: 0.9rem;
        }
        @keyframes staffDock {
            0% {
                opacity: 0;
                transform: translateY(16px) scale(0.98);
            }
            100% {
                opacity: 1;
                transform: translateY(0) scale(1);
            }
        }
        @media (max-width: 900px) {
            .staff-centers {
                grid-template-columns: 1fr;
            }
            .staff-centers__nav {
                flex-direction: row;
                overflow-x: auto;
                position: static;
            }
            .center-tab {
                flex: 1 0 auto;
                justify-content: center;
                text-align: center;
            }
            .staff-panel__controls {
                position: static;
                margin-bottom: 12px;
            }
            .staff-panel__header {
                padding-top: 0;
            }
            .staff-centers__content {
                max-height: none;
            }
        }
        .skill-card-meta dd {
            margin: 0;
            font-size: 0.92rem;
            color: var(--text-muted);
        }
        .skill-portfolio {
            display: flex;
            flex-direction: column;
            gap: 6px;
            padding: 12px 14px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.03);
            border: 1px solid rgba(255, 255, 255, 0.08);
        }
        .skill-portfolio strong {
            font-size: 0.92rem;
        }
        .skill-portfolio-meta {
            margin: 0;
            color: var(--text-subtle);
            font-size: 0.85rem;
        }
        .skill-portfolio-empty {
            color: var(--text-subtle);
            font-size: 0.9rem;
        }
        .skill-role-status {
            font-size: 0.9rem;
        }
        .skill-motivation {
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.08);
            background: rgba(255, 255, 255, 0.02);
            padding: 12px 14px;
        }
        .skill-motivation summary {
            cursor: pointer;
            font-weight: 600;
            color: var(--text-muted);
            outline: none;
        }
        .skill-motivation[open] summary {
            margin-bottom: 8px;
        }
        .skill-motivation p {
            margin: 0;
            color: var(--text-muted);
            font-size: 0.92rem;
            line-height: 1.5;
            white-space: pre-line;
        }
        .skill-card-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 12px;
            margin-top: 8px;
        }
        .search-bar {
            display: flex;
            gap: 12px;
            margin-bottom: 24px;
            flex-wrap: wrap;
        }
        .search-bar input {
            flex: 1 1 220px;
            padding: 10px 14px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.1);
            background: rgba(255, 255, 255, 0.06);
            color: #f2f2f2;
        }
        .badge {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 4px 10px;
            border-radius: var(--ds-radius-sm, 3px);
            font-size: var(--text-size-xs);
            letter-spacing: 0.05em;
            text-transform: uppercase;
        }
        .badge.warning {
            background: rgba(255, 107, 107, 0.16);
            color: var(--accent-danger);
            border: 1px solid rgba(255, 107, 107, 0.4);
        }
        .modal {
            position: fixed;
            inset: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 24px;
            box-sizing: border-box;
            z-index: var(--layer-modal);
            opacity: 0;
            visibility: hidden;
            pointer-events: none;
            transition:
                opacity var(--motion-duration-medium) var(--motion-ease-standard),
                visibility 0s linear var(--motion-duration-medium);
        }
        .modal.active {
            opacity: 1;
            visibility: visible;
            pointer-events: auto;
            transition:
                opacity var(--motion-duration-medium) var(--motion-ease-standard),
                visibility 0s linear 0s;
        }
        .modal-backdrop {
            position: absolute;
            inset: 0;
            background: rgba(4, 8, 16, 0.82);
            backdrop-filter: none;
            opacity: 0;
            z-index: 0;
            transition: opacity var(--motion-duration-medium) var(--motion-ease-standard);
        }
        .modal.active .modal-backdrop {
            opacity: 1;
        }
        .modal-content {
            position: relative;
            background: linear-gradient(160deg, rgba(18, 20, 28, 0.995), rgba(12, 14, 20, 0.985));
            border: 1px solid var(--border-soft);
            border-radius: var(--radius-xl);
            padding: 32px 32px 28px;
            padding-top: 52px;
            max-width: 880px;
            width: min(880px, 100%);
            min-width: min(560px, 100%);
            max-height: min(92vh, 920px);
            min-height: 260px;
            overflow-x: hidden;
            overflow-y: auto;
            resize: none;
            overscroll-behavior: contain;
            display: flex;
            flex-direction: column;
            gap: 18px;
            z-index: 2;
            box-sizing: border-box;
            box-shadow: var(--shadow-strong);
            transform: translateY(32px) scale(0.98);
            opacity: 0;
            transition:
                transform var(--motion-duration-long) var(--motion-ease-decelerate),
                opacity var(--motion-duration-medium) var(--motion-ease-standard);
            will-change: transform, opacity;
            backdrop-filter: none;
        }
        .modal.active .modal-content {
            transform: translateY(0) scale(1);
            opacity: 1;
        }
        .modal-content h3 {
            margin: 0;
        }
        .modal-content label {
            display: flex;
            flex-direction: column;
            gap: 8px;
            color: var(--text-muted);
            font-size: 0.9rem;
        }
        .modal-content input,
        .modal-content textarea {
            padding: 10px 14px;
            border-radius: 12px;
            border: 1px solid rgba(255, 255, 255, 0.12);
            background: rgba(255, 255, 255, 0.05);
            color: #f2f2f2;
            font-family: inherit;
        }
        .modal-close {
            position: absolute;
            top: 16px;
            right: 16px;
            width: 36px;
            height: 36px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.08);
            border: 1px solid rgba(255, 255, 255, 0.12);
            color: rgba(242, 242, 242, 0.75);
            font-size: 1.1rem;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            transition:
                background var(--motion-duration-short) var(--motion-ease-standard),
                border var(--motion-duration-short) var(--motion-ease-standard);
        }
        .modal-close:hover {
            border-color: rgba(255, 255, 255, 0.22);
            background: rgba(255, 255, 255, 0.16);
        }
        footer {
            border-top: 1px solid var(--border-soft);
            padding: 24px 0;
            margin-top: 48px;
            color: var(--text-subtle);
            font-size: 0.85rem;
        }
        .footer-content {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            flex-wrap: wrap;
        }
        .footer-link {
            color: var(--text-subtle);
            text-decoration: none;
        }
        .footer-link:hover,
        .footer-link:focus-visible {
            color: var(--text-strong);
        }
        .motion-element {
            opacity: 1;
            transform: none;
        }
        :is(body,:root)[data-hype-theme="cmd-terminal"] {
            --hype-primary-rgb: var(--theme-accent-rgb, 125, 255, 182);
            --hype-secondary-rgb: 94, 214, 156;
            --hype-ambient: #050907;
            --bg-primary: #070b08;
            --bg-gradient: radial-gradient(140% 140% at 10% -10%, rgba(var(--hype-primary-rgb), 0.22), transparent 60%), radial-gradient(120% 120% at 90% 8%, rgba(94, 214, 156, 0.16), transparent 60%), #070b08;
            --bg-pattern:
                repeating-linear-gradient(0deg, rgba(var(--hype-primary-rgb), 0.14) 0, rgba(var(--hype-primary-rgb), 0.14) 1px, transparent 1px, transparent 6px),
                repeating-linear-gradient(90deg, rgba(var(--hype-primary-rgb), 0.08) 0, rgba(var(--hype-primary-rgb), 0.08) 1px, transparent 1px, transparent 48px);
            --bg-pattern-size: 100% 100%, 100% 100%;
            --bg-pattern-size-mobile: 100% 100%, 100% 100%;
            --accent-primary: var(--theme-accent, #7dffb6);
            --accent-secondary: #b8ffd9;
            --font-sans: var(--font-terminal);
            --font-display: var(--font-terminal);
            --text-strong: #e8ffe9;
            --text-muted: rgba(232, 255, 233, 0.78);
            --text-subtle: rgba(232, 255, 233, 0.62);
            --nav-border: rgba(125, 255, 182, 0.18);
            --nav-surface: rgba(6, 10, 8, 0.82);
        }
        :is(body,:root)[data-hype-theme="simplistic"] {
            --hype-primary-rgb: var(--theme-accent-rgb, 226, 182, 122);
            --hype-secondary-rgb: 255, 255, 255;
            --hype-ambient: #0e1013;
            --bg-primary: #0e1013;
            --bg-gradient: radial-gradient(120% 120% at 50% -18%, rgba(255, 255, 255, 0.08), transparent 60%), #0e1013;
            --bg-pattern:
                linear-gradient(180deg, rgba(255, 255, 255, 0.04), rgba(255, 255, 255, 0)),
                radial-gradient(360px 240px at 80% 20%, rgba(226, 182, 122, 0.1), transparent 70%);
            --bg-pattern-size: 100% 100%, 100% 100%;
            --bg-pattern-size-mobile: 100% 100%, 100% 100%;
            --accent-primary: var(--theme-accent, #e2b67a);
            --accent-secondary: #f1e5d4;
        }
        :is(body,:root)[data-hype-theme="micro-grid"] {
            --hype-primary-rgb: var(--theme-accent-rgb, 154, 185, 255);
            --hype-secondary-rgb: 126, 203, 255;
            --hype-ambient: #0a0e16;
            --bg-primary: #0b0f17;
            --bg-gradient: radial-gradient(120% 120% at 20% 0%, rgba(154, 185, 255, 0.22), transparent 60%), radial-gradient(120% 120% at 90% 10%, rgba(126, 203, 255, 0.18), transparent 65%), #0b0f17;
            --bg-pattern:
                repeating-linear-gradient(0deg, rgba(var(--hype-primary-rgb), 0.18) 0, rgba(var(--hype-primary-rgb), 0.18) 1px, transparent 1px, transparent 18px),
                repeating-linear-gradient(90deg, rgba(var(--hype-primary-rgb), 0.14) 0, rgba(var(--hype-primary-rgb), 0.14) 1px, transparent 1px, transparent 18px);
            --bg-pattern-size: 100% 100%, 100% 100%;
            --bg-pattern-size-mobile: 100% 100%, 100% 100%;
            --accent-primary: var(--theme-accent, #9ab9ff);
            --accent-secondary: #c5d6ff;
        }
        :is(body,:root)[data-hype-theme="galaxy"] {
            --hype-primary-rgb: var(--theme-accent-rgb, 181, 149, 255);
            --hype-secondary-rgb: 120, 210, 255;
            --hype-ambient: #05070f;
            --bg-primary: #05070f;
            --bg-gradient: radial-gradient(130% 120% at 18% 8%, rgba(181, 149, 255, 0.26), transparent 60%), radial-gradient(120% 120% at 88% 14%, rgba(120, 210, 255, 0.2), transparent 65%), #05070f;
            --bg-pattern:
                radial-gradient(2px 2px at 20% 30%, rgba(255, 255, 255, 0.6), transparent 60%),
                radial-gradient(2px 2px at 70% 60%, rgba(255, 255, 255, 0.5), transparent 60%),
                radial-gradient(2px 2px at 40% 80%, rgba(255, 255, 255, 0.5), transparent 60%),
                radial-gradient(380px 280px at 70% 20%, rgba(181, 149, 255, 0.14), transparent 70%);
            --bg-pattern-size: 100% 100%, 100% 100%, 100% 100%, 100% 100%;
            --bg-pattern-size-mobile: 100% 100%, 100% 100%, 100% 100%, 100% 100%;
            --accent-primary: var(--theme-accent, #b595ff);
            --accent-secondary: #8fd2ff;
        }
        :is(body,:root)[data-hype-theme="blueprint"] {
            --hype-primary-rgb: var(--theme-accent-rgb, 126, 203, 255);
            --hype-secondary-rgb: 92, 168, 255;
            --hype-ambient: #071528;
            --bg-primary: #071528;
            --bg-gradient: radial-gradient(120% 140% at 20% 10%, rgba(126, 203, 255, 0.2), transparent 60%), radial-gradient(120% 120% at 88% 8%, rgba(92, 168, 255, 0.18), transparent 65%), #071528;
            --bg-pattern:
                repeating-linear-gradient(0deg, rgba(126, 203, 255, 0.22) 0, rgba(126, 203, 255, 0.22) 1px, transparent 1px, transparent 26px),
                repeating-linear-gradient(90deg, rgba(126, 203, 255, 0.18) 0, rgba(126, 203, 255, 0.18) 1px, transparent 1px, transparent 26px),
                repeating-linear-gradient(0deg, rgba(126, 203, 255, 0.12) 0, rgba(126, 203, 255, 0.12) 1px, transparent 1px, transparent 130px),
                repeating-linear-gradient(90deg, rgba(126, 203, 255, 0.12) 0, rgba(126, 203, 255, 0.12) 1px, transparent 1px, transparent 130px);
            --bg-pattern-size: 100% 100%, 100% 100%, 100% 100%, 100% 100%;
            --bg-pattern-size-mobile: 100% 100%, 100% 100%, 100% 100%, 100% 100%;
            --accent-primary: var(--theme-accent, #7ecbff);
            --accent-secondary: #b7e4ff;
        }
        :is(body,:root)[data-hype-theme="holographic"] {
            --hype-primary-rgb: var(--theme-accent-rgb, 143, 246, 255);
            --hype-secondary-rgb: 186, 148, 255;
            --hype-ambient: #0b0c12;
            --bg-primary: #0b0c12;
            --bg-gradient: conic-gradient(from 140deg at 40% 20%, rgba(143, 246, 255, 0.2), rgba(186, 148, 255, 0.18), rgba(255, 195, 232, 0.2), rgba(143, 246, 255, 0.2));
            --bg-pattern:
                linear-gradient(120deg, rgba(255, 255, 255, 0.06), rgba(143, 246, 255, 0.12), rgba(255, 195, 232, 0.12)),
                radial-gradient(320px 220px at 80% 10%, rgba(186, 148, 255, 0.18), transparent 70%);
            --bg-pattern-size: 100% 100%, 100% 100%;
            --bg-pattern-size-mobile: 100% 100%, 100% 100%;
            --accent-primary: var(--theme-accent, #8ff6ff);
            --accent-secondary: #f1b7ff;
        }
        :is(body,:root)[data-hype-theme="arcade"] {
            --hype-primary-rgb: var(--theme-accent-rgb, 255, 141, 232);
            --hype-secondary-rgb: 255, 214, 106;
            --hype-ambient: #0d0a12;
            --bg-primary: #0d0a12;
            --bg-gradient: radial-gradient(120% 120% at 16% 10%, rgba(255, 141, 232, 0.24), transparent 60%), radial-gradient(120% 120% at 86% 18%, rgba(255, 214, 106, 0.2), transparent 65%), #0d0a12;
            --bg-pattern:
                repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.08) 0, rgba(255, 255, 255, 0.08) 1px, transparent 1px, transparent 12px),
                repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.06) 0, rgba(255, 255, 255, 0.06) 1px, transparent 1px, transparent 12px);
            --bg-pattern-size: 100% 100%, 100% 100%;
            --bg-pattern-size-mobile: 100% 100%, 100% 100%;
            --accent-primary: var(--theme-accent, #ff8de8);
            --accent-secondary: #ffd66a;
        }
        :is(body,:root)[data-hype-mode="true"] {
            --hype-bg-a: var(--hype-bg-a, radial-gradient(130% 150% at 12% 4%, rgba(var(--hype-primary-rgb), 0.24), transparent 58%));
            --hype-bg-b: var(--hype-bg-b, radial-gradient(130% 130% at 88% 14%, rgba(var(--hype-secondary-rgb), 0.3), transparent 62%));
            --hype-bg-c: var(--hype-bg-c, linear-gradient(140deg, rgba(255, 255, 255, 0.04), rgba(var(--hype-primary-rgb), 0.05)));
            background: var(--hype-bg-a), var(--hype-bg-b), var(--hype-bg-c), var(--hype-ambient, #0a0c10);
            transition: background var(--motion-duration-long) var(--motion-ease-decelerate);
        }
        :is(body,:root)[data-hype-mode="true"]::before {
            animation: none;
            opacity: 0.88;
            mix-blend-mode: screen;
        }
        :is(body,:root)[data-hype-mode="true"]::after {
            opacity: 0.6;
            mix-blend-mode: screen;
            filter: none;
        }
        :is(body,:root)[data-hype-transition="enter"] {
            animation: none;
        }
        :is(body,:root)[data-hype-transition="enter"]::before {
            opacity: 1;
        }
        :is(body,:root)[data-hype-mode="true"] header {
            box-shadow: none;
            backdrop-filter: none;
        }
        :is(body,:root)[data-hype-mode="true"] header .container {
            border-color: rgba(var(--hype-secondary-rgb), 0.26);
            background: linear-gradient(140deg, rgba(var(--hype-primary-rgb), 0.12), rgba(var(--hype-secondary-rgb), 0.08));
            box-shadow: var(--shadow-strong);
            backdrop-filter: blur(20px) saturate(140%);
        }
        :is(body,:root)[data-hype-mode="true"] .hero,
        :is(body,:root)[data-hype-mode="true"] .panel,
        :is(body,:root)[data-hype-mode="true"] .card,
        :is(body,:root)[data-hype-mode="true"] .section-block,
        :is(body,:root)[data-hype-mode="true"] .stat-card,
        :is(body,:root)[data-hype-mode="true"] .portfolio-card,
        :is(body,:root)[data-hype-mode="true"] .marketplace-card {
            animation: none;
            box-shadow: 0 28px 70px rgba(8, 10, 20, 0.55);
            border-color: rgba(var(--hype-secondary-rgb), 0.24);
        }
        :is(body,:root)[data-hype-mode="true"] .apply-button {
            box-shadow:
                0 16px 32px rgba(var(--hype-primary-rgb), 0.25),
                0 0 0 1px rgba(var(--hype-primary-rgb), 0.35);
            animation: none;
        }
        :is(body,:root)[data-hype-mode="true"] .ghost-button {
            animation: none;
        }
        :is(body,:root)[data-hype-mode="true"] .nav-brand a {
            text-shadow: 0 0 18px rgba(var(--hype-secondary-rgb), 0.55);
        }
        :is(body,:root)[data-hype-mode="true"] .page-menu a::after {
            transform: scaleX(1);
            opacity: 1;
        }
        body[data-page="marketplace"][data-hype-theme],
        body[data-page="marketplace"][data-hype-mode="true"] {
            --bg-gradient: #10151a;
            --bg-pattern:
                linear-gradient(rgba(255, 255, 255, 0.035) 1px, transparent 1px),
                linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
            --bg-pattern-size: 92px 92px, 92px 92px;
            --bg-pattern-size-mobile: 72px 72px, 72px 72px;
        }
        body[data-page="marketplace"] .marketplace-hero .page-menu {
            gap: 4px 18px;
            padding: 0;
            margin-top: 6px;
            border: 0;
            border-radius: 0;
            background: transparent;
            box-shadow: none;
        }
        body[data-page="marketplace"] .marketplace-hero .page-menu a {
            padding: 0 0 3px;
            border: 0;
            border-radius: 0;
            background: transparent;
            color: var(--text-subtle);
            font-size: 0.86rem;
            letter-spacing: 0.04em;
            text-transform: none;
        }
        body[data-page="marketplace"] .marketplace-hero .page-menu a::after {
            left: 0;
            right: 0;
            bottom: 0;
            height: 1px;
            background: rgba(247, 244, 239, 0.58);
            opacity: 0;
            transform: scaleX(0.35);
        }
        body[data-page="marketplace"] .marketplace-hero .page-menu a:hover,
        body[data-page="marketplace"] .marketplace-hero .page-menu a:focus {
            border-color: transparent;
            background: transparent;
            color: var(--text-strong);
        }
        body[data-page="marketplace"] .marketplace-hero .page-menu a:hover::after,
        body[data-page="marketplace"] .marketplace-hero .page-menu a:focus::after {
            opacity: 1;
            transform: scaleX(1);
        }
        body[data-page="marketplace"] .marketplace-hero-actions :is(.button, .apply-button, .ghost-button) {
            box-shadow: none;
        }
        .hype-cutscene {
            position: fixed;
            inset: 0;
            display: none;
            align-items: center;
            justify-content: center;
            padding: 24px;
            z-index: 80;
            pointer-events: none;
        }
        .hype-cutscene[data-active="true"] {
            display: flex;
            pointer-events: auto;
        }
        .hype-cutscene::before {
            content: "";
            position: absolute;
            inset: 0;
            background: radial-gradient(120% 120% at 50% 40%, rgba(16, 25, 52, 0.7), rgba(5, 6, 12, 0.9));
            backdrop-filter: blur(18px);
            opacity: 0;
            transition: opacity var(--motion-duration-long) var(--motion-ease-standard);
        }
        .hype-cutscene[data-active="true"]::before {
            opacity: 1;
        }
        .hype-core {
            position: relative;
            background: linear-gradient(
                135deg,
                rgba(255, 255, 255, 0.08),
                rgba(var(--hype-primary-rgb), 0.16)
            );
            border: 1px solid rgba(255, 255, 255, 0.1);
            box-shadow: 0 20px 60px rgba(6, 10, 22, 0.6);
            border-radius: 20px;
            padding: 28px;
            max-width: 520px;
            width: min(520px, 100%);
            z-index: 2;
            opacity: 0;
            transform: translateY(28px) scale(0.98);
            transition:
                opacity var(--motion-duration-medium) var(--motion-ease-standard),
                transform var(--motion-duration-long) var(--motion-ease-decelerate);
            overflow: hidden;
        }
        .hype-cutscene[data-active="true"] .hype-core {
            opacity: 1;
            transform: translateY(0) scale(1);
        }
        .hype-core::before,
        .hype-core::after {
            content: "";
            position: absolute;
            inset: -40%;
            background: conic-gradient(
                from 90deg,
                rgba(var(--hype-primary-rgb), 0.16),
                rgba(var(--hype-secondary-rgb), 0.16),
                rgba(var(--hype-primary-rgb), 0.12)
            );
            filter: blur(30px);
            opacity: 0.7;
            animation: hype-ribbon 18s linear infinite;
            z-index: -1;
        }
        .hype-core::after {
            animation-direction: reverse;
            opacity: 0.5;
        }
        .hype-core h3 {
            margin: 6px 0 8px 0;
            letter-spacing: -0.02em;
        }
        .hype-core p {
            margin: 0 0 8px 0;
            color: rgba(242, 242, 242, 0.78);
        }
        .hype-core .hype-note {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 6px 12px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.08);
            border: 1px dashed rgba(255, 255, 255, 0.18);
            font-size: 0.9rem;
            margin-bottom: 10px;
        }
        .hype-core .hype-actions {
            display: flex;
            gap: 12px;
            flex-wrap: wrap;
            margin-top: 12px;
        }
        .hype-core .hype-actions button {
            pointer-events: auto;
        }
        .hype-burst {
            position: absolute;
            inset: -40%;
            background: radial-gradient(60% 60% at 50% 50%, rgba(var(--hype-primary-rgb), 0.2), transparent 70%);
            opacity: 0;
            transition: opacity var(--motion-duration-medium) var(--motion-ease-standard);
        }
        .hype-cutscene[data-active="true"] .hype-burst {
            opacity: 1;
        }
        .hype-cutscene .hype-laser {
            position: absolute;
            inset: 0;
            pointer-events: none;
            opacity: 0;
            transition: opacity var(--motion-duration-medium) var(--motion-ease-standard);
            mix-blend-mode: screen;
        }
        .hype-cutscene[data-active="true"] .hype-laser {
            opacity: 0.85;
        }
        .hype-cutscene .laser-flow-container {
            width: 100%;
            height: 100%;
        }
        .hype-react-layer {
            position: fixed;
            inset: 0;
            z-index: 0;
            pointer-events: none;
            opacity: 0;
            transition: opacity 420ms var(--motion-ease-standard);
        }
        .hype-react-layer[data-active="true"] {
            opacity: 1;
        }
        .hype-react-layer::before,
        .hype-react-layer::after {
            content: "";
            position: absolute;
            inset: -10%;
            background: radial-gradient(140% 140% at 10% 12%, rgba(var(--hype-primary-rgb), 0.18), transparent 58%),
                radial-gradient(140% 140% at 90% 12%, rgba(var(--hype-secondary-rgb), 0.18), transparent 62%),
                linear-gradient(135deg, rgba(255, 255, 255, 0.04), rgba(var(--hype-primary-rgb), 0.08));
            opacity: 0.7;
            animation: hype-drift 18s ease-in-out infinite;
        }
        .hype-react-layer::after {
            inset: -20%;
            opacity: 0.45;
            filter: blur(18px);
            animation: hype-float 22s ease-in-out infinite;
        }
        :is(body,:root)[data-hype-react="true"] .hype-spark-layer {
            display: none !important;
        }
        .decoration-ribbon {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 6px 12px;
            border-radius: var(--ds-radius-sm, 3px);
            background: linear-gradient(135deg, rgba(255, 255, 255, 0.12), rgba(255, 255, 255, 0.04));
            border: 1px solid rgba(255, 255, 255, 0.16);
            font-size: 0.9rem;
            font-weight: 600;
            letter-spacing: 0.02em;
        }
        .decoration-dot {
            width: 8px;
            height: 8px;
            border-radius: var(--ds-radius-sm, 3px);
            flex-shrink: 0;
            background: linear-gradient(
                135deg,
                var(--decoration-accent, rgba(95, 227, 197, 0.95)),
                rgba(255, 255, 255, 0.85)
            );
            box-shadow:
                0 0 0 3px rgba(255, 255, 255, 0.08),
                0 8px 16px rgba(4, 8, 20, 0.35);
        }
        .decorated {
            position: relative;
            overflow: hidden;
            isolation: isolate;
            --decoration-opacity: 0.65;
            background: linear-gradient(160deg, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0.02));
            border-color: rgba(255, 255, 255, 0.16);
        }
        .decorated::before {
            content: "";
            position: absolute;
            inset: -6%;
            border-radius: inherit;
            background: var(--decoration-bg, transparent);
            background-size: 140% 140%;
            background-repeat: no-repeat;
            opacity: var(--decoration-opacity);
            z-index: -2;
            transform: translate3d(0, 0, 0);
            filter: saturate(1.1) contrast(1.05);
            pointer-events: none;
            transition:
                transform var(--motion-duration-long) var(--motion-ease-decelerate),
                opacity var(--motion-duration-medium) var(--motion-ease-standard);
        }
        .decorated::after {
            content: "";
            position: absolute;
            inset: 0;
            border-radius: inherit;
            border: 1px solid var(--decoration-accent, rgba(255, 255, 255, 0.18));
            opacity: 0.85;
            z-index: -1;
            background: linear-gradient(145deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0));
            filter: drop-shadow(0 16px 32px rgba(0, 0, 0, 0.35));
            pointer-events: none;
            transition: opacity var(--motion-duration-medium) var(--motion-ease-standard);
        }
        .decorated:hover::before {
            transform: translate3d(2px, -1px, 0) scale(1.005);
        }
        .decorated:hover::after {
            opacity: 0.92;
        }
        :is(body,:root)[data-hype-mode="true"] .decorated::before {
            animation: none;
            opacity: calc(var(--decoration-opacity) + 0.08);
        }
        :is(body,:root)[data-hype-mode="true"] .decorated::after {
            animation: none;
        }
        .marketplace-card.decorated,
        .portfolio-card.decorated {
            --decoration-opacity: 0.82;
            --marketplace-accent: var(--decoration-accent, var(--accent-primary));
            border-color: rgba(255, 255, 255, 0.2);
        }
        .marketplace-card.decorated {
            box-shadow:
                inset 4px 0 0 var(--marketplace-accent),
                inset 0 1px 0 rgba(255, 255, 255, 0.08),
                0 28px 72px rgba(6, 10, 22, 0.45);
        }
        .marketplace-detail-modal.decorated {
            border-color: rgba(255, 255, 255, 0.2);
            overflow-x: hidden;
            overflow-y: auto;
            background:
                linear-gradient(
                    150deg,
                    rgba(14, 18, 26, 0.9),
                    rgba(10, 12, 20, 0.88)
                ),
                var(
                    --decoration-bg,
                    linear-gradient(
                        160deg,
                        rgba(255, 255, 255, 0.06),
                        rgba(255, 255, 255, 0.02)
                    )
                );
            background-repeat: no-repeat;
            background-position: 0 0;
            background-size:
                100% 100%,
                130% 130%;
            background-attachment: local;
        }
        .marketplace-detail-modal.decorated::before,
        .marketplace-detail-modal.decorated::after {
            content: none;
        }
        .marketplace-detail-modal.decorated > * {
            position: relative;
            z-index: 1;
        }
        .hype-spark-layer {
            position: fixed;
            inset: 0;
            pointer-events: none;
            z-index: 6;
            opacity: 0;
            visibility: hidden;
            mix-blend-mode: screen;
            background: none;
            filter: drop-shadow(0 0 30px rgba(var(--hype-primary-rgb), 0.35));
            transition:
                opacity var(--motion-duration-long) var(--motion-ease-standard),
                visibility var(--motion-duration-medium) var(--motion-ease-standard);
        }
        .hype-spark-layer::before,
        .hype-spark-layer::after {
            content: "";
            position: absolute;
            inset: 0;
            opacity: 0;
            background-repeat: no-repeat;
            background-size: 180% 180%, 160% 160%;
            transition: opacity var(--motion-duration-medium) var(--motion-ease-standard);
        }
        :is(body,:root)[data-hype-mode="true"] .hype-spark-layer {
            opacity: 1;
            visibility: visible;
            background:
                radial-gradient(420px 360px at 18% 32%, rgba(var(--hype-primary-rgb), 0.2), transparent 70%),
                radial-gradient(400px 300px at 78% 18%, rgba(var(--hype-secondary-rgb), 0.18), transparent 70%),
                linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(var(--hype-primary-rgb), 0.08));
            animation: none;
        }
        :is(body,:root)[data-hype-mode="true"] .hype-spark-layer::before {
            opacity: 0.9;
            background:
                radial-gradient(320px 320px at 14% 22%, rgba(255, 255, 255, 0.16), transparent 68%),
                conic-gradient(
                    from 45deg at 60% 40%,
                    rgba(var(--hype-secondary-rgb), 0.16),
                    rgba(var(--hype-primary-rgb), 0.14),
                    rgba(var(--hype-secondary-rgb), 0.2),
                    rgba(var(--hype-primary-rgb), 0.12)
                );
            animation: none;
        }
        :is(body,:root)[data-hype-mode="true"] .hype-spark-layer::after {
            opacity: 0.8;
            background:
                radial-gradient(220px 180px at 82% 68%, rgba(var(--hype-primary-rgb), 0.22), transparent 70%),
                linear-gradient(115deg, rgba(255, 255, 255, 0.05), rgba(var(--hype-secondary-rgb), 0.06));
            animation: none;
        }
        :is(body,:root)[data-hype-transition="enter"] .hype-spark-layer {
            animation: none;
        }
        :is(body,:root)[data-hype-transition="enter"] .hype-spark-layer::before,
        :is(body,:root)[data-hype-transition="enter"] .hype-spark-layer::after {
            opacity: 1;
        }
        .decoration-pill {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 6px 10px;
            border-radius: 12px;
            background: rgba(255, 255, 255, 0.08);
            border: 1px solid rgba(255, 255, 255, 0.16);
            font-size: 0.82rem;
            letter-spacing: 0.02em;
        }
        @keyframes hype-drift {
            0% {
                transform: translate3d(0, 0, 0);
            }
            50% {
                transform: translate3d(-12px, 10px, 0);
            }
            100% {
                transform: translate3d(14px, -12px, 0);
            }
        }
        @keyframes hype-float {
            0% {
                transform: translateY(0px) scale(1);
            }
            50% {
                transform: translateY(-8px) scale(1.01);
            }
            100% {
                transform: translateY(6px) scale(0.995);
            }
        }
        @keyframes hype-pulse {
            0% {
                box-shadow:
                    0 0 0 0 rgba(var(--hype-primary-rgb), 0.24),
                    0 14px 32px rgba(var(--hype-primary-rgb), 0.3);
            }
            50% {
                box-shadow:
                    0 0 0 10px rgba(var(--hype-primary-rgb), 0.05),
                    0 14px 32px rgba(var(--hype-primary-rgb), 0.55);
            }
            100% {
                box-shadow:
                    0 0 0 0 rgba(var(--hype-primary-rgb), 0.18),
                    0 14px 32px rgba(var(--hype-primary-rgb), 0.26);
            }
        }
        @keyframes hype-ghost {
            0% {
                box-shadow: inset 0 0 0 0 rgba(255, 255, 255, 0.08);
            }
            50% {
                box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.24);
            }
            100% {
                box-shadow: inset 0 0 0 0 rgba(255, 255, 255, 0.12);
            }
        }
        @keyframes hype-ribbon {
            0% {
                transform: rotate(0deg);
            }
            100% {
                transform: rotate(360deg);
            }
        }
        @keyframes hype-sparks {
            0% {
                background-position: 0 0, 100% 0, 0 0;
                transform: translate3d(0, 0, 0);
            }
            50% {
                background-position: 10% 4%, 90% 8%, 0 0;
                transform: translate3d(-4px, 6px, 0);
            }
            100% {
                background-position: -8% -6%, 110% -10%, 0 0;
                transform: translate3d(6px, -4px, 0);
            }
        }
        @keyframes hype-veil {
            0% {
                background-size: 100% 100%, 100% 100%, 100% 100%;
                opacity: 1;
            }
            50% {
                background-size: 104% 104%, 98% 98%, 100% 100%;
                opacity: 0.92;
            }
            100% {
                background-size: 102% 102%, 102% 102%, 100% 100%;
                opacity: 1;
            }
        }
        @keyframes hype-stream {
            0% {
                background-position: 0 0, 0 0;
                transform: translate3d(0, 0, 0) scale(1);
            }
            50% {
                background-position: 12% 6%, -6% 10%;
                transform: translate3d(-6px, 4px, 0) scale(1.02);
            }
            100% {
                background-position: -10% -8%, 8% -12%;
                transform: translate3d(6px, -4px, 0) scale(1);
            }
        }
        @keyframes hype-prism {
            0% {
                background-position: 0 0, 0 0;
                transform: rotate(0deg) scale(1);
            }
            50% {
                background-position: 6% 8%, -8% 12%;
                transform: rotate(2deg) scale(1.01);
            }
            100% {
                background-position: -6% -8%, 10% -10%;
                transform: rotate(-2deg) scale(1);
            }
        }
        @keyframes hype-layer-intro {
            0% {
                transform: scale(0.98);
                opacity: 0;
            }
            60% {
                transform: scale(1.02);
                opacity: 1;
            }
            100% {
                transform: scale(1);
                opacity: 1;
            }
        }
        @keyframes sakura-fall {
            0% {
                background-position: 0 -140px, 60% -240px, 30% -180px, 0 0;
            }
            50% {
                background-position: -30px 120px, 40% 80px, 20% 60px, 0 0;
            }
            100% {
                background-position: -80px 320px, 30% 260px, 10% 240px, 0 0;
            }
        }
        @keyframes ember-arc {
            0% {
                transform: rotate(0deg);
            }
            100% {
                transform: rotate(360deg);
            }
        }
        @keyframes amethyst-flow {
            0% {
                background-position: 0 0, 0 0;
            }
            50% {
                background-position: 20px 18px, 0 0;
            }
            100% {
                background-position: -12px -14px, 0 0;
            }
        }
        @keyframes void-warp {
            0% {
                background-position: 0 0, 0 0;
            }
            50% {
                background-position: 10% 8%, -6% -10%;
            }
            100% {
                background-position: -12% -6%, 8% 12%;
            }
        }
        @keyframes decorationFlow {
            0% {
                transform: translate3d(-6px, 0, 0) scale(1);
            }
            50% {
                transform: translate3d(6px, -6px, 0) scale(1.02);
            }
            100% {
                transform: translate3d(-4px, 4px, 0) scale(1);
            }
        }
        @keyframes decorationPulse {
            0% {
                opacity: 0.6;
            }
            50% {
                opacity: 0.92;
            }
            100% {
                opacity: 0.6;
            }
        }
        @keyframes portfolioSceneDrift {
            0% {
                transform: translate3d(-1.5%, -1%, 0) scale(1.01);
            }
            50% {
                transform: translate3d(1.8%, 1.1%, 0) scale(1.04);
            }
            100% {
                transform: translate3d(-1%, 1.6%, 0) scale(1.02);
            }
        }
        @keyframes portfolioTextDrift {
            0% {
                transform: translate3d(0, 0, 0);
                opacity: 0.98;
            }
            50% {
                transform: translate3d(0, -1px, 0);
                opacity: 1;
            }
            100% {
                transform: translate3d(0, 0, 0);
                opacity: 0.98;
            }
        }
        @keyframes portfolioTerminalFlicker {
            0%,
            100% {
                opacity: 1;
            }
            50% {
                opacity: 0.97;
            }
        }
        @keyframes portfolioCosmicFloat {
            0% {
                transform: translate3d(0, 0, 0);
            }
            50% {
                transform: translate3d(0, -2px, 0);
            }
            100% {
                transform: translate3d(0, 0, 0);
            }
        }
        @keyframes portfolioBlueprintSweep {
            0% {
                transform: translate3d(0, 0, 0);
                opacity: 0.96;
            }
            50% {
                transform: translate3d(0.6px, 0, 0);
                opacity: 1;
            }
            100% {
                transform: translate3d(0, 0, 0);
                opacity: 0.96;
            }
        }
        .ui-progress-bar {
            position: fixed;
            top: 0;
            left: 0;
            width: 0;
            height: 3px;
            border-radius: 0 999px 999px 0;
            background: linear-gradient(90deg, #89ffe4, #ffd894);
            opacity: 0;
            pointer-events: none;
            z-index: 7400;
            transition:
                opacity var(--motion-duration-short) var(--motion-ease-standard),
                width 120ms linear,
                box-shadow var(--motion-duration-short) var(--motion-ease-standard);
        }
        .ui-progress-bar::after {
            content: "";
            position: absolute;
            inset: 0;
            background: linear-gradient(120deg, transparent 0%, rgba(255, 255, 255, 0.78) 50%, transparent 100%);
            transform: translateX(-120%);
            opacity: 0;
        }
        .ui-spotlight {
            position: fixed;
            inset: 0;
            pointer-events: none;
            z-index: 2;
            mix-blend-mode: screen;
            opacity: 0;
            transition: opacity var(--motion-duration-medium) var(--motion-ease-standard);
        }
        .ui-variant-toggle {
            position: fixed;
            left: clamp(12px, 2vw, 22px);
            bottom: clamp(12px, 2vw, 22px);
            min-height: 44px;
            padding: 10px 16px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.28);
            background: linear-gradient(135deg, rgba(12, 16, 24, 0.92), rgba(8, 11, 18, 0.92));
            color: rgba(255, 255, 255, 0.94);
            box-shadow: 0 18px 36px rgba(3, 6, 12, 0.58);
            z-index: 7600;
            display: inline-flex;
            align-items: center;
            gap: 9px;
            font-family: var(--font-display);
            font-weight: 700;
            letter-spacing: 0.03em;
            text-transform: uppercase;
            font-size: var(--text-size-xs);
        }
        .ui-variant-toggle__dot {
            width: 10px;
            height: 10px;
            border-radius: var(--ds-radius-sm, 3px);
            background: rgba(255, 255, 255, 0.45);
            box-shadow: 0 0 0 0 rgba(255, 255, 255, 0);
            transition:
                background var(--motion-duration-short) var(--motion-ease-standard),
                box-shadow var(--motion-duration-short) var(--motion-ease-standard);
        }
        .ui-variant-toggle:hover,
        .ui-variant-toggle:focus-visible {
            transform: translateY(-2px);
            border-color: rgba(255, 255, 255, 0.42);
            box-shadow: 0 22px 40px rgba(3, 6, 12, 0.65);
        }
        .ui-variant-toggle:focus-visible {
            outline: 2px solid var(--focus-ring);
            outline-offset: 3px;
        }
        .ui-variant-toggle[aria-pressed="true"] {
            border-color: rgba(111, 255, 224, 0.78);
            background: linear-gradient(135deg, rgba(14, 26, 32, 0.94), rgba(8, 20, 18, 0.94));
            color: #ffffff;
            box-shadow:
                0 24px 44px rgba(2, 6, 10, 0.65),
                0 0 0 1px rgba(111, 255, 224, 0.32);
        }
        .ui-variant-toggle[aria-pressed="true"] .ui-variant-toggle__dot {
            background: #6fffe0;
            box-shadow: 0 0 0 8px rgba(111, 255, 224, 0.14);
            animation: ui-toggle-dot 1.8s ease-in-out infinite;
        }
        body[data-modal-open="true"] .ui-variant-toggle {
            opacity: 0;
            pointer-events: none;
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] {
            --bg-primary: #05070d;
            --bg-panel: rgba(8, 11, 18, 0.88);
            --bg-surface: rgba(12, 17, 24, 0.84);
            --bg-glass: rgba(5, 8, 15, 0.9);
            --border-soft: rgba(255, 255, 255, 0.22);
            --border-strong: rgba(255, 255, 255, 0.32);
            --glass-border: rgba(255, 255, 255, 0.26);
            --text-strong: #ffffff;
            --text-muted: rgba(255, 255, 255, 0.9);
            --text-subtle: rgba(255, 255, 255, 0.78);
            --accent-primary: #6fffe0;
            --accent-secondary: #ffd894;
            --button-primary-start: #6fffe0;
            --button-primary-end: #9effcb;
            --button-primary-ink: #031712;
            --button-primary-border: rgba(172, 255, 230, 0.82);
            --button-primary-shadow: 0 18px 34px rgba(46, 129, 112, 0.42);
            --button-primary-shadow-hover: 0 24px 44px rgba(54, 154, 134, 0.58);
            --button-secondary-bg-a: rgba(255, 255, 255, 0.18);
            --button-secondary-bg-b: rgba(255, 255, 255, 0.1);
            --button-secondary-border: rgba(255, 255, 255, 0.34);
            --nav-border: rgba(255, 255, 255, 0.22);
            --shadow-soft: 0 22px 62px rgba(0, 0, 0, 0.64);
            --shadow-strong: 0 36px 86px rgba(0, 0, 0, 0.78);
            --bg-gradient:
                radial-gradient(130% 120% at 8% 2%, rgba(111, 255, 224, 0.2) 0%, rgba(5, 7, 13, 0) 54%),
                radial-gradient(125% 115% at 95% 6%, rgba(255, 216, 148, 0.18) 0%, rgba(5, 7, 13, 0) 56%),
                radial-gradient(140% 130% at 50% 114%, rgba(112, 151, 255, 0.2) 0%, rgba(5, 7, 13, 0) 62%),
                #05070d;
            --bg-pattern:
                radial-gradient(960px 560px at 80% -8%, rgba(255, 255, 255, 0.12), transparent 62%),
                radial-gradient(760px 520px at 10% 18%, rgba(111, 255, 224, 0.16), transparent 62%),
                repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.035) 0, rgba(255, 255, 255, 0.035) 1px, transparent 1px, transparent 64px),
                repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.03) 0, rgba(255, 255, 255, 0.03) 1px, transparent 1px, transparent 64px);
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .global-overlay {
            opacity: 0.66;
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .category-glow {
            opacity: 0.58;
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .ui-progress-bar {
            opacity: 1;
            box-shadow: 0 8px 20px rgba(111, 255, 224, 0.38);
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .ui-progress-bar::after {
            opacity: 0.62;
            animation: none;
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .ui-spotlight {
            opacity: 0.36;
            background:
                radial-gradient(
                    320px 320px at var(--cursor-x, 50vw) var(--cursor-y, 28vh),
                    rgba(111, 255, 224, 0.2) 0%,
                    rgba(111, 255, 224, 0) 70%
                ),
                radial-gradient(
                    540px 540px at var(--cursor-x, 50vw) var(--cursor-y, 28vh),
                    rgba(255, 216, 148, 0.08) 0%,
                    rgba(255, 216, 148, 0) 78%
                );
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .panel,
        :is(body,:root)[data-ui-variant="contrast-interactive"] .card,
        :is(body,:root)[data-ui-variant="contrast-interactive"] .section-block {
            border-color: rgba(255, 255, 255, 0.24);
            overflow: hidden;
            background:
                linear-gradient(
                    155deg,
                    rgba(255, 255, 255, 0.12) 0%,
                    rgba(255, 255, 255, 0.04) 42%,
                    rgba(0, 0, 0, 0.2) 100%
                ),
                rgba(8, 11, 18, 0.9);
            box-shadow:
                0 28px 62px rgba(0, 0, 0, 0.62),
                inset 0 1px 0 rgba(255, 255, 255, 0.14);
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .panel::before,
        :is(body,:root)[data-ui-variant="contrast-interactive"] .card::before,
        :is(body,:root)[data-ui-variant="contrast-interactive"] .section-block::before {
            content: "";
            position: absolute;
            inset: 0;
            pointer-events: none;
            background: linear-gradient(
                120deg,
                rgba(255, 255, 255, 0.14) 0%,
                rgba(255, 255, 255, 0) 38%
            );
            opacity: 0.46;
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .interactive-tilt {
            transform-style: preserve-3d;
            will-change: transform;
            transition:
                transform var(--motion-duration-short) var(--motion-ease-decelerate),
                box-shadow var(--motion-duration-medium) var(--motion-ease-standard),
                border-color var(--motion-duration-short) var(--motion-ease-standard);
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .interactive-tilt:hover {
            transform:
                translateY(-2px)
                rotateX(var(--tilt-x, 0deg))
                rotateY(var(--tilt-y, 0deg));
            border-color: rgba(111, 255, 224, 0.52);
            box-shadow:
                0 24px 52px rgba(0, 0, 0, 0.62),
                0 0 0 1px rgba(111, 255, 224, 0.34);
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .nav-links a {
            color: rgba(255, 255, 255, 0.94);
            border-color: rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.04);
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .nav-links a:hover,
        :is(body,:root)[data-ui-variant="contrast-interactive"] .nav-links a:focus-visible {
            color: #ffffff;
            border-color: rgba(111, 255, 224, 0.5);
            background: rgba(111, 255, 224, 0.16);
            box-shadow: 0 14px 32px rgba(0, 0, 0, 0.5);
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .nav-links a.active {
            color: #ffffff;
            border-color: rgba(111, 255, 224, 0.7);
            background: rgba(111, 255, 224, 0.24);
            box-shadow:
                0 14px 30px rgba(0, 0, 0, 0.52),
                0 0 0 1px rgba(111, 255, 224, 0.34);
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .apply-button {
            border-color: rgba(172, 255, 230, 0.82);
            color: #00150f;
            box-shadow:
                0 20px 38px rgba(41, 128, 111, 0.52),
                inset 0 1px 0 rgba(255, 255, 255, 0.54);
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .ghost-button,
        :is(body,:root)[data-ui-variant="contrast-interactive"] .button-ghost {
            border-color: rgba(255, 255, 255, 0.4);
            background: linear-gradient(
                135deg,
                rgba(255, 255, 255, 0.18),
                rgba(255, 255, 255, 0.08)
            );
            color: #ffffff;
        }
        :is(body,:root)[data-ui-variant="contrast-interactive"] .hero-eyebrow,
        :is(body,:root)[data-ui-variant="contrast-interactive"] .card-subtitle,
        :is(body,:root)[data-ui-variant="contrast-interactive"] .section-subtitle {
            color: rgba(255, 255, 255, 0.9);
        }
        @keyframes ui-progress-scan {
            0% {
                transform: translateX(-120%);
            }
            100% {
                transform: translateX(160%);
            }
        }
        @keyframes ui-toggle-dot {
            0%,
            100% {
                box-shadow: 0 0 0 0 rgba(111, 255, 224, 0.2);
            }
            50% {
                box-shadow: 0 0 0 10px rgba(111, 255, 224, 0.08);
            }
        }
        @media (max-width: 640px) {
            .ui-variant-toggle {
                left: 10px;
                bottom: 10px;
                min-height: 40px;
                padding: 9px 12px;
                font-size: var(--text-size-xs);
                letter-spacing: 0.02em;
            }
            :is(body,:root)[data-ui-variant="contrast-interactive"] .ui-spotlight {
                opacity: 0.26;
            }
        }
        @keyframes balancePulse {
            0% {
                transform: translate3d(0, 0, 0) scale(1);
                box-shadow: 0 0 0 rgba(255, 255, 255, 0);
            }
            40% {
                transform: translate3d(0, -1px, 0) scale(1.03);
                box-shadow: 0 10px 24px rgba(95, 227, 197, 0.25);
            }
            100% {
                transform: translate3d(0, 0, 0) scale(1);
                box-shadow: 0 0 0 rgba(255, 255, 255, 0);
            }
        }
        @keyframes balanceFlash {
            0% {
                box-shadow: 0 0 0 rgba(95, 227, 197, 0);
            }
            35% {
                box-shadow: 0 18px 36px rgba(95, 227, 197, 0.35);
            }
            100% {
                box-shadow: 0 0 0 rgba(95, 227, 197, 0);
            }
        }
        @keyframes motion-fade-up {
            0% {
                opacity: 0;
                transform: translateY(32px) scale(0.98);
            }
            100% {
                opacity: 1;
                transform: translateY(0) scale(1);
            }
        }
        @keyframes motion-panel {
            0% {
                opacity: 0;
                transform: translateY(28px);
            }
            100% {
                opacity: 1;
                transform: translateY(0);
            }
        }
        @media (prefers-reduced-motion: no-preference) {
            .motion-element {
                animation: motion-fade-up var(--motion-duration-medium) var(--motion-ease-decelerate) both;
                animation-delay: var(--motion-delay, 0ms);
            }
            .hero.motion-element {
                animation-duration: calc(var(--motion-duration-long) + 80ms);
            }
            .portfolio-page.portfolio-import-mode .portfolio-hero h1,
            .portfolio-page.portfolio-import-mode .portfolio-tagline {
                animation: none !important;
            }
            .portfolio-page.portfolio-page-decorated .portfolio-scene::before {
                animation: portfolioSceneDrift 68s linear infinite alternate;
            }
            .portfolio-page.portfolio-page-decorated .portfolio-scene::after {
                animation: none;
            }
            .portfolio-page.portfolio-page-decorated .portfolio-hero h1 {
                animation: portfolioTextDrift 14s ease-in-out infinite;
            }
            .portfolio-page.portfolio-page-decorated .portfolio-tagline {
                animation: portfolioCosmicFloat 18s ease-in-out infinite;
            }
            .portfolio-page.portfolio-page-decorated.portfolio-motion-terminal .portfolio-hero h1 {
                animation: portfolioTerminalFlicker 14s ease-in-out infinite;
            }
            .portfolio-page.portfolio-page-decorated.portfolio-motion-blueprint .portfolio-tagline {
                animation: portfolioBlueprintSweep 16s linear infinite;
            }
        }
        @media (prefers-reduced-motion: reduce) {
            *,
            ::before,
            ::after {
                animation-duration: 0.01ms !important;
                animation-iteration-count: 1 !important;
                transition-duration: 0.01ms !important;
                scroll-behavior: auto !important;
            }
        }
        @media (min-width: 720px) {
            .media-upload-row {
                flex-direction: row;
                align-items: center;
                gap: 18px;
            }
            .media-upload-row small {
                flex: 1;
            }
        }
        @media (max-width: 1024px) {
            .hero {
                grid-template-columns: 1fr;
                gap: 24px;
            }
            .hero.hero-with-aside {
                grid-template-columns: 1fr;
            }
            .marketplace-shell {
                grid-template-columns: 1fr;
            }
            .marketplace-grid {
                grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
            }
            .marketplace-grid[data-view="list"] .marketplace-card {
                grid-template-columns: minmax(0, 1fr);
            }
            .marketplace-grid[data-view="list"] .marketplace-card-footer {
                grid-column: 1;
            }
            .marketplace-panel-filters {
                position: static;
            }
            .card-grid,
            .panel-grid,
            .stat-cards {
                grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
            }
            .builder-grid {
                grid-template-columns: 1fr;
            }
            .builder-preview {
                position: static;
            }
            .marketplace-builder {
                grid-template-columns: 1fr;
            }
            .marketplace-preview {
                position: static;
            }
            .portfolio-hero {
                flex-direction: column;
                gap: 28px;
            }
            .portfolio-hero .hero-meta {
                width: 100%;
            }
            .portfolio-page.portfolio-import-mode {
                width: calc(100vw - 24px);
            }
            .portfolio-immersive-options {
                grid-template-columns: repeat(2, minmax(0, 1fr));
            }
            .portfolio-immersive-overlay {
                top: 10px;
                border-radius: 16px 16px 0 0;
                padding: 12px;
            }
            .portfolio-immersive-frame-shell,
            .portfolio-immersive-frame {
                min-height: calc(100vh - 236px);
                min-height: calc(100dvh - 236px);
            }
            .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section {
                padding: 16px 14px 20px;
            }
            .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section:last-of-type {
                border-radius: 0 0 16px 16px;
            }
            .portfolio-page.portfolio-page-decorated .portfolio-scene {
                display: none;
            }
            .portfolio-page.portfolio-page-decorated .portfolio-hero h1,
            .portfolio-page.portfolio-page-decorated .portfolio-tagline {
                animation: none !important;
            }
            .support-grid,
            .ticket-detail-grid {
                grid-template-columns: 1fr;
            }
        }
        @media (max-width: 768px) {
            .container {
                padding: 0 20px;
            }
            main {
                padding: 44px 0 88px;
            }
            .nav-toggle {
                width: auto;
                height: auto;
                min-height: 44px;
                padding: 0 14px;
            }
            .nav-brand a {
                font-size: 0.95rem;
                letter-spacing: 0.12em;
            }
            .nav-links {
                gap: 8px;
            }
            .nav-links a {
                justify-content: flex-start;
                width: 100%;
                padding: 12px 14px;
                font-size: 0.95rem;
            }
            .nav-shell[data-open="true"] {
                max-height: calc(100vh - 120px);
                max-height: calc(100dvh - 120px);
            }
            .hero.decorated {
                padding: 24px;
            }
            body[data-immersive-portfolio="true"] main > .container {
                padding-left: 10px;
                padding-right: 10px;
            }
            body[data-immersive-portfolio="true"] main {
                padding: 10px 0 14px;
            }
            .portfolio-page.portfolio-import-mode {
                width: 100%;
                max-width: none;
                margin-left: 0;
                transform: none;
            }
            .portfolio-immersive-overlay {
                top: 8px;
                gap: 8px;
                padding: 10px 10px 12px;
                border-radius: 16px 16px 0 0;
            }
            .portfolio-immersive-head {
                max-width: 100%;
                padding: 0;
            }
            .portfolio-immersive-options {
                width: 100%;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 8px;
            }
            .portfolio-immersive-options .apply-button,
            .portfolio-immersive-options .ghost-button {
                min-height: 40px;
                font-size: 0.82rem;
                padding: 0 10px;
            }
            .portfolio-immersive-note {
                font-size: 0.76rem;
                padding: 8px 10px;
            }
            .portfolio-immersive-frame-shell,
            .portfolio-immersive-frame {
                min-height: calc(100vh - 230px);
                min-height: calc(100dvh - 230px);
            }
            .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section {
                padding: 14px 12px 18px;
            }
            .portfolio-import-mode.portfolio-import-has-assets .portfolio-assets-section .asset-grid {
                grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
                gap: 14px;
            }
            .guild-card-meta {
                grid-template-columns: 1fr;
            }
            .support-form-grid {
                grid-template-columns: 1fr;
            }
            .support-span-2 {
                grid-column: span 1;
            }
            .ticket-filter-form {
                grid-template-columns: 1fr;
            }
            .modal {
                padding: 12px;
            }
            .modal-content {
                width: 100%;
                max-width: 100%;
                min-width: 0;
                padding: 26px 22px 22px;
                padding-top: 44px;
                resize: none;
            }
            .focus-filter {
                flex-wrap: nowrap;
            }
            .marketplace-hero-actions {
                align-items: stretch;
            }
            body[data-page="marketplace"] .marketplace-hero-actions {
                align-items: flex-start;
            }
            .marketplace-filter-actions,
            .marketplace-results-meta {
                flex-direction: column;
                align-items: flex-start;
            }
            .marketplace-view-toggle {
                width: 100%;
                justify-content: flex-start;
            }
            .marketplace-card-top {
                flex-direction: column;
                align-items: flex-start;
            }
            .marketplace-card-badges {
                justify-content: flex-start;
            }
            .marketplace-card-detail {
                grid-template-columns: 1fr;
            }
            .marketplace-card-actions {
                width: 100%;
            }
            .marketplace-grid {
                grid-template-columns: minmax(0, 1fr);
            }
            .marketplace-card-actions {
                grid-template-columns: minmax(0, 1fr);
            }
            .marketplace-card-actions .apply-button {
                grid-column: span 1;
            }
            .marketplace-detail-grid {
                grid-template-columns: 1fr;
            }
            .account-area {
                width: 100%;
                justify-content: space-between;
            }
            .hero h1 {
                font-size: 2.4rem;
            }
            .stat-cards {
                margin-top: 16px;
            }
            .card,
            .panel,
            .section-block {
                padding: 22px;
            }
        }
        @media (max-width: 540px) {
            .container {
                padding: 0 16px;
            }
            .share-buttons {
                width: 100%;
            }
            .ticket-detail-meta {
                grid-template-columns: 1fr;
            }
            .status-line {
                flex-direction: column;
                align-items: stretch;
                gap: 12px;
            }
            .portfolio-card-footer {
                flex-direction: column;
                align-items: flex-start;
                gap: 8px;
            }
            .marketplace-card-footer-meta {
                flex-direction: column;
                align-items: flex-start;
            }
            .marketplace-detail-actions {
                width: 100%;
                flex-direction: column;
            }
        }
        @media (max-width: 600px) {
            body::after {
                background-size: var(--bg-pattern-size-mobile);
                opacity: 0.4;
            }
            main {
                padding: 48px 0 90px;
            }
            .page-menu {
                width: 100%;
                flex-wrap: wrap;
                justify-content: center;
            }
            .page-menu a {
                flex: 1 1 auto;
                justify-content: center;
            }
            body[data-page="marketplace"] .page-menu {
                width: auto;
                justify-content: flex-start;
            }
            body[data-page="marketplace"] .page-menu a {
                flex: 0 0 auto;
                justify-content: flex-start;
            }
            body[data-page="marketplace"] .marketplace-hero-actions {
                flex-direction: row;
                align-items: flex-start;
            }
            body[data-page="marketplace"] .marketplace-hero-actions :is(.button, .apply-button, .ghost-button) {
                width: auto;
                min-width: 0;
            }
            .hero-actions,
            .section-actions,
            .card-actions,
            .ticket-detail-actions,
            .support-form-actions,
            .ticket-reply-actions {
                flex-direction: column;
                align-items: stretch;
            }
            .button,
            .apply-button,
            .search-button,
            .ghost-button {
                min-height: 44px;
            }
            .hero-actions .button,
            .section-actions .button,
            .card-actions .button,
            .ticket-detail-actions .button,
            .support-form-actions .button,
            .ticket-reply-actions .button,
            .hero-actions .ghost-button,
            .section-actions .ghost-button,
            .card-actions .ghost-button,
            .ticket-detail-actions .ghost-button,
            .support-form-actions .ghost-button,
            .ticket-reply-actions .ghost-button,
            .hero-actions .apply-button,
            .section-actions .apply-button,
            .card-actions .apply-button,
            .ticket-detail-actions .apply-button,
            .support-form-actions .apply-button,
            .ticket-reply-actions .apply-button {
                width: 100%;
                justify-content: center;
            }
            .support-search {
                flex-direction: column;
                align-items: stretch;
            }
            .support-search input {
                min-width: 0;
                width: 100%;
            }
            #site-nav {
                gap: 16px;
            }
            .guild-setup-tabs {
                grid-template-columns: 1fr;
            }
            .guild-tabs {
                flex-direction: row;
                flex-wrap: wrap;
            }
            .guild-tab {
                flex: 1 1 45%;
                text-align: center;
            }
            .card-grid,
            .panel-grid,
            .stat-cards,
            .support-topic-grid {
                grid-template-columns: 1fr !important;
            }
            .card,
            .panel,
            .section-block {
                padding: 18px;
            }
            th,
            td {
                white-space: normal;
            }
        }
        /* Final product-design overrides. Keep this at the end so legacy page
           rules do not reintroduce oversized glass, side rails, or gradient text. */
        :root {
            --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, "Segoe UI", sans-serif;
            --font-display: var(--font-sans);
            --bg-primary: #0d1014;
            --bg-panel: rgba(18, 22, 28, 0.78);
            --bg-surface: rgba(24, 29, 36, 0.88);
            --border-soft: rgba(194, 205, 220, 0.13);
            --border-strong: rgba(194, 205, 220, 0.24);
            --text-strong: #f2f5f8;
            --text-muted: rgba(226, 232, 240, 0.78);
            --text-subtle: rgba(226, 232, 240, 0.62);
            --accent-primary: #66d7bd;
            --accent-secondary: #aeb8c6;
            --button-radius-pill: 10px;
            --radius-xl: 16px;
            --radius-lg: 12px;
            --radius-md: 10px;
            --radius-sm: 8px;
            --text-size-xs: 0.78rem;
            --text-size-sm: 0.9rem;
            --text-size-base: 0.98rem;
            --surface-padding: 22px;
            --surface-gap: 18px;
            --shadow-soft: 0 14px 36px rgba(2, 6, 12, 0.28);
            --shadow-strong: 0 22px 52px rgba(2, 6, 12, 0.34);
        }
        html {
            scroll-behavior: smooth;
        }
        body,
        .app-shell {
            min-height: 100dvh;
        }
        h1, h2, h3, h4 {
            letter-spacing: 0;
            text-wrap: balance;
        }
        :is(a, button, input, select, textarea, summary, [tabindex]):focus-visible {
            outline: 2px solid var(--focus-ring);
            outline-offset: 2px;
        }
        .panel,
        .card,
        .section-block,
        .staff-panel {
            border-radius: var(--radius-lg);
            border-color: var(--border-soft);
            background: var(--bg-panel);
            box-shadow: var(--shadow-soft);
            backdrop-filter: none;
        }
        .panel:hover,
        .card:hover,
        .section-block:hover {
            transform: none;
            border-color: var(--border-strong);
            box-shadow: 0 16px 40px rgba(2, 6, 12, 0.3);
        }
        .card-grid {
            grid-auto-rows: auto;
        }
        .card-actions {
            margin-top: auto;
        }.promo-card,
        .markdown-body blockquote,
        .skill-role-card::before {
            border-left-width: 1px;
        }
        :is(body, :root)[data-hype-theme] {
            --accent-primary: var(--theme-accent, #66d7bd);
            --accent-secondary: #aeb8c6;
        }
        .vd-top__mega {
            left: auto;
            right: 0;
            max-width: calc(100vw - 32px);
        }
        html,
        body {
            overflow-x: clip;
        }
        .vd-top__drawer {
            max-width: calc(100vw - 48px);
        }
        @media (max-width: 520px) {
            .vd-top__drawer {
                max-width: none;
            }
        }
        body:not([data-focus-mode="true"]) .focus-mode-dock-wrap,
        body:not([data-focus-mode="true"]) .focus-mode-dock {
            max-width: 100vw;
            overflow: hidden;
        }
        .vd-top__surface {
            display: none;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        @media (max-width: 1120px) {
            .vd-top__brand {
                min-width: 0;
            }
            .vd-top__surface {
                display: inline-flex;
                align-items: center;
                max-width: min(44vw, 360px);
                min-height: 32px;
                padding: 0 10px;
                border-radius: var(--ds-radius-sm, 3px);
                background: rgba(226, 232, 240, 0.055);
                border: 1px solid rgba(226, 232, 240, 0.08);
                color: rgba(226, 232, 240, 0.72);
                font-size: 0.82rem;
                font-weight: 700;
            }
        }
        @media (max-width: 760px) {
            :root {
                --surface-padding: 16px;
                --surface-gap: 14px;
                --radius-xl: 16px;
                --radius-lg: 12px;
                --vd-top-h: 58px;
            }
            html,
            body {
                width: 100%;
                overflow-x: clip;
            }
            body {
                line-height: 1.55;
            }
            .vd-top {
                -webkit-backdrop-filter: none;
                backdrop-filter: none;
                background: rgba(10, 13, 18, 0.96);
            }
            .vd-top__inner {
                height: var(--vd-top-h);
                padding-inline: max(12px, env(safe-area-inset-left)) max(12px, env(safe-area-inset-right));
                gap: 9px;
            }
            .vd-top__brand {
                gap: 8px;
                font-size: 0.98rem;
            }
            .vd-top__mark {
                width: 24px;
                height: 24px;
                flex: 0 0 24px;
            }
            .vd-top__surface {
                max-width: calc(100vw - 172px);
                min-height: 30px;
                padding-inline: 9px;
                font-size: 0.78rem;
            }
            .vd-top__burger,
            .vd-top__drawer-close {
                width: 44px;
                height: 44px;
                min-width: 44px;
                border-radius: 12px;
            }
            .vd-top__drawer {
                top: 8px;
                right: 8px;
                bottom: 8px;
                left: 8px;
                width: auto;
                max-width: none;
                border-radius: 16px;
                border-right: 1px solid var(--vd-top-border);
                padding: calc(env(safe-area-inset-top, 0px) + 12px) 12px calc(env(safe-area-inset-bottom, 0px) + 12px);
                background: #090d13;
            }
            .vd-top__drawer-head {
                top: calc((env(safe-area-inset-top, 0px) + 12px) * -1);
                padding: 6px 0 10px;
                background: linear-gradient(180deg, #090d13 72%, rgba(9, 13, 19, 0));
            }
            .vd-top__drawer-primary,
            .vd-top__drawer-group-links,
            .vd-top__drawer .vd-top__mega-links {
                grid-template-columns: 1fr;
            }
            .vd-top__drawer .vd-top__link,
            .vd-top__drawer .vd-top__mega-link {
                min-height: 50px;
                width: 100%;
                padding: 12px;
                gap: 11px;
                border: 1px solid rgba(226, 232, 240, 0.08);
                background: rgba(226, 232, 240, 0.045);
            }
            .vd-top__drawer .vd-top__link.is-active,
            .vd-top__drawer .vd-top__mega-link.is-active {
                border-color: rgba(102, 215, 189, 0.34);
                background: rgba(102, 215, 189, 0.12);
            }
            .vd-top__drawer-group summary {
                min-height: 50px;
                padding-inline: 12px;
            }
            main {
                padding: 24px 0 76px;
            }
            main::before,
            .category-glow,
            .global-overlay {
                opacity: 0.22;
            }
            .container,
            main > .container {
                width: 100%;
                max-width: 100%;
                padding-inline: 14px;
            }
            .hero,
            .hero.hero-with-aside,
            .verification-hero,
            .verification-flow,
            .asset-hero,
            .asset-market-shell,
            .panel-grid,
            .card-grid {
                grid-template-columns: 1fr;
                gap: 16px;
            }
            .hero,
            .hero-surface,
            .hero.decorated {
                padding: 0;
                margin-bottom: 22px;
                background: transparent;
                border: 0;
                box-shadow: none;
            }
            .hero-content {
                gap: 12px;
            }
            h1,
            .hero h1 {
                font-size: 1.85rem;
                line-height: 1.12;
            }
            h2 {
                font-size: 1.34rem;
            }
            h3 {
                font-size: 1.08rem;
            }
            .hero-description,
            .section-lede,
            .panel p,
            .section-block p {
                font-size: 0.94rem;
                line-height: 1.55;
            }
            .hero-actions,
            .section-actions,
            .card-actions,
            .onboarding-actions,
            .application-deny-actions {
                display: grid;
                grid-template-columns: 1fr;
                gap: 9px;
                width: 100%;
            }
            .hero-actions > *,
            .section-actions > *,
            .card-actions > *,
            .onboarding-actions > *,
            .application-deny-actions > *,
            .button,
            .apply-button,
            .search-button,
            .ghost-button,
            .btn {
                width: 100%;
                justify-content: center;
            }
            .panel,
            .card,
            .section-block,
            .hero-aside,
            .verification-card,
            .asset-panel,
            .asset-card {
                border-radius: 12px;
                padding: var(--surface-padding);
                box-shadow: 0 10px 28px rgba(2, 6, 12, 0.24);
            }
            .section-header {
                margin-bottom: 10px;
            }
            .section-body {
                gap: 12px;
            }
            .page-menu,
            .guild-tabs,
            .staff-centers__nav {
                width: 100%;
                max-width: 100%;
                overflow-x: auto;
                justify-content: flex-start;
                -webkit-overflow-scrolling: touch;
                scrollbar-width: none;
            }
            .page-menu::-webkit-scrollbar,
            .guild-tabs::-webkit-scrollbar,
            .staff-centers__nav::-webkit-scrollbar {
                display: none;
            }
            input:not([type="checkbox"]):not([type="radio"]),
            textarea,
            select,
            .form-field input,
            .form-field textarea,
            .form-field select {
                width: 100%;
                min-height: 44px;
                font-size: 16px;
            }
            textarea {
                min-height: 116px;
            }
            table {
                min-width: 680px;
            }
            :is(.table-wrap, .table-shell, .staff-table-wrap, .asset-results, .data-table-wrap) {
                max-width: 100%;
                overflow-x: auto;
                -webkit-overflow-scrolling: touch;
            }
            .asset-panel,
            .staff-panel {
                position: static;
                max-height: none;
                overflow: visible;
            }
            .loading-core {
                width: calc(100vw - 28px);
                grid-template-columns: 30px minmax(0, 1fr);
                align-items: center;
                gap: 10px;
                padding: 12px;
            }
            .loading-spinner {
                width: 30px;
                height: 30px;
                border-radius: 10px;
            }
            .loading-spinner::before {
                inset: 7px;
            }
            .loading-title {
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
                font-size: 0.9rem;
            }
            .loading-tip {
                display: block;
                max-width: none;
                font-size: 0.78rem;
                line-height: 1.35;
            }
            footer {
                padding-bottom: calc(18px + env(safe-area-inset-bottom, 0px));
            }
        }
        @media (max-width: 420px) {
            .vd-top__word {
                display: none;
            }
            .vd-top__surface {
                max-width: calc(100vw - 118px);
            }
            .vd-top__drawer {
                inset: 6px;
                border-radius: 16px;
            }
            .panel,
            .card,
            .section-block {
                padding: 14px;
            }
            h1,
            .hero h1 {
                font-size: 1.65rem;
            }
        }
        .button,
        .apply-button,
        .search-button,
        .ghost-button,
        button,
        input[type="button"],
        input[type="submit"],
        input[type="reset"],
        .btn {
            border-radius: var(--button-radius-pill);
            box-shadow: none;
        }
        input:not([type="checkbox"]):not([type="radio"]),
        textarea,
        select {
            border-radius: 10px;
            font-size: 0.96rem;
        }
        table {
            font-variant-numeric: tabular-nums;
        }
    `;

export const getGlobalStyles = () => globalStyles;

export const renderPage = ({
    title,
    description,
    body,
    navActive,
    pageCategory,
    bodyClassName,
    pageKey: pageKeyOverride,
    mainContainerClassName,
    chrome,
    csrfToken,
    sessionUser,
    showStaffNav,
    staffAccess,
    seo,
    headExtra,
    enableReactUx,
    experienceFlags,
    experienceBalances,
}: RenderOptions) => {
    // Some routes already brand their own title (the Careers pages pass
    // "Careers - VinDevs"), which the unconditional suffix turned into
    // "Careers - VinDevs - VinDevs".
    const pageTitle = new RegExp(`\\s[-|]\\s${BRAND_SITE_NAME}$`, "i").test(
        title,
    )
        ? title
        : `${title} - ${BRAND_SITE_NAME}`;
    const fallbackDescription = description ?? DEFAULT_DESCRIPTION;
    const resolvedSeo = resolveSeo(pageTitle, fallbackDescription, seo);
    const schemaJson = serializeJsonForScript(buildStructuredData(resolvedSeo));
    const organizationJson = serializeJsonForScript(
        buildOrganizationSchema(resolvedSeo),
    );
    const keywordsMeta = resolvedSeo.keywords.length
        ? `<meta name="keywords" content="${escapeHtml(
              resolvedSeo.keywords.join(", "),
          )}" />`
        : "";
    const badgeMeta = resolvedSeo.badge
        ? `<meta property="article:section" content="${escapeHtml(
              resolvedSeo.badge,
          )}" />`
        : "";
    // Emitted only when the page declared its own URL. A page with no canonical
    // is indexed at the URL it was requested from, which is correct; a page with
    // the WRONG canonical is dropped from the index in favour of the homepage.
    const canonicalTags = resolvedSeo.url
        ? `<link rel="canonical" href="${escapeHtml(resolvedSeo.url)}" />
                    <link rel="alternate" href="${escapeHtml(
                        resolvedSeo.url,
                    )}" hreflang="${escapeHtml(resolvedSeo.language)}" />
                    <link rel="alternate" href="${escapeHtml(
                        resolvedSeo.url,
                    )}" hreflang="x-default" />`
        : "";
    const ogUrlMeta = resolvedSeo.url
        ? `<meta property="og:url" content="${escapeHtml(resolvedSeo.url)}" />`
        : "";
    const twitterSiteMeta = resolvedSeo.twitterHandle
        ? `<meta name="twitter:site" content="${escapeHtml(
              resolvedSeo.twitterHandle,
          )}" />`
        : "";
    const normalizedNavActive = navActive
        ? navActive.startsWith("/")
            ? navActive
            : `/${navActive}`
        : "";
    // Segment-boundary match. A bare `startsWith` made /workspaces light up the
    // /work entry, and would do the same for any future sibling prefix.
    const isNavPathActive = (path: string) => {
        if (!path || !normalizedNavActive) return false;
        if (normalizedNavActive === path) return true;
        if (path === "/") return false;
        return normalizedNavActive.startsWith(`${path}/`);
    };
    // data-page is normally derived from navActive. `pageKey` lets a route
    // opt into another page's styling without faking its nav state, the
    // shortlist renders marketplace cards and needs the ~280 rules scoped to
    // body[data-page="marketplace"], while keeping /shortlist highlighted in
    // the nav. No existing caller passes it, so derivation is unchanged.
    const pageKey =
        pageKeyOverride ??
        (normalizedNavActive && normalizedNavActive !== "/"
            ? normalizedNavActive
                  .replace(/[^a-z0-9]+/gi, "-")
                  .replace(/^-+|-+$/g, "")
                  .toLowerCase()
            : "home");
    const pageAttr = pageKey ? ` data-page="${pageKey}"` : "";
    // Immersive chrome drops the global shell (top bar, footer, focus-mode
    // chrome, skeleton loader); render.css keys off body.vd-immersive.
    const immersiveChrome = chrome === "immersive";
    const appChrome = chrome === "app";
    const normalizedBodyClasses = Array.from(
        new Set(
            String(bodyClassName ?? "")
                .split(/\s+/)
                .map((entry) => entry.trim())
                .filter(Boolean),
        ),
    );
    if (immersiveChrome && !normalizedBodyClasses.includes("vd-immersive")) {
        normalizedBodyClasses.push("vd-immersive");
    }
    const bodyClassAttr = normalizedBodyClasses.length
        ? ` class="${escapeHtml(normalizedBodyClasses.join(" "))}"`
        : "";
    const csrfMeta = csrfToken
        ? `<meta name="csrf-token" content="${escapeHtml(csrfToken)}" />`
        : "";
    const shouldLoadReactUx =
        enableReactUx ??
        (experienceFlags?.hypeEnabled === true ||
            experienceFlags?.premiumActive === true);
    const reactUxMarkup = shouldLoadReactUx
        ? `
                    <script type="module">
                        import * as THREE from "/vendor/three/three.module.js";
                        window.THREE = THREE;
                    </script>
                    <script defer src="/vendor/react/react.production.min.js?v=${SHELL_ASSET_VERSION}"></script>
                    <script defer src="/vendor/react-dom/react-dom.production.min.js?v=${SHELL_ASSET_VERSION}"></script>
                    <script defer src="/ux/react-ux.js?v=${SHELL_ASSET_VERSION}"></script>`
        : "";
    const mainContainerClasses = ["container"]
        .concat(
            String(mainContainerClassName ?? "")
                .split(/\s+/)
                .map((entry) => entry.trim())
                .filter(Boolean),
        )
        .join(" ");
    const requestPageCategory = getRequestPageCategory();
    const inferredPageCategory = resolvePageCategoryFromHints(
        normalizedNavActive,
        resolvedSeo.url,
    );
    const activePageCategory =
        pageCategory ??
        (requestPageCategory !== "neutral"
            ? requestPageCategory
            : inferredPageCategory);
    const pageCategoryAttr = ` data-category="${activePageCategory}"`;
    // Internal product surfaces (staff console, workspaces, deal rooms) as
    // opposed to public marketing pages. Same predicate that decides the
    // robots meta, so the two can never disagree, and it is what
    // staff-console.css scopes itself to.
    const requestPath = getRequestPath();
    const isInternalSurface = isInternalSurfacePath(requestPath);
    const surfaceAttr = isInternalSurface ? ` data-surface="internal"` : "";
    // staff-console.css only has rules for the staff console, so it is not
    // shipped to the other internal surfaces.
    const isStaffConsole =
        isInternalSurface && /^\/staff(\/|$)/i.test(requestPath ?? "");
    const effectiveStaffAccess =
        staffAccess ?? sessionUser?.staffAccess ?? null;
    const canPreviewStaffArea = Boolean(
        showStaffNav || sessionUser?.staffGuilds?.length,
    );
    const allowStaffNav = Boolean(
        effectiveStaffAccess &&
        (effectiveStaffAccess.isSuperuser ||
            hasAnyDepartment(effectiveStaffAccess)),
    );

    // Profile rank chip: the highest-ranked assignment picks the department
    // icon, and data-rank drives the tier shading (leaders darkest, trial
    // lightest) in render.css.
    const staffRankChipMarkup = (() => {
        if (!allowStaffNav) return "";
        const assignments = effectiveStaffAccess?.departments ?? [];
        let best: { key: StaffDepartmentKey; rank: StaffRankKey } | null =
            null;
        for (const assignment of assignments) {
            // Rank can be absent on legacy assignments, skip those rather than
            // letting them win the "highest rank" comparison.
            const assignmentRank = assignment.rank ?? null;
            if (!assignmentRank) continue;
            if (
                !best ||
                STAFF_RANK_ORDER.indexOf(assignmentRank) <
                    STAFF_RANK_ORDER.indexOf(best.rank)
            ) {
                best = { key: assignment.key, rank: assignmentRank };
            }
        }
        const rank: StaffRankKey = best?.rank ?? "department_leader";
        const rankLabel =
            STAFF_RANK_DEFINITIONS.find((entry) => entry.key === rank)
                ?.label ?? "Staff";
        const departmentLabel = best
            ? (STAFF_DEPARTMENT_DEFINITIONS.find(
                  (entry) => entry.key === best.key,
              )?.label ?? "")
            : "";
        const iconPath = best ? getStaffDepartmentIcon(best.key) : null;
        const title = departmentLabel
            ? `${rankLabel} - ${departmentLabel}`
            : rankLabel;
        const iconMarkup = iconPath
            ? `<img src="${iconPath}?v=${SHELL_ASSET_VERSION}" alt="" loading="lazy" />`
            : `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3l7 3v5c0 4.4-2.9 8-7 10-4.1-2-7-5.6-7-10V6l7-3Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
        return `<span class="staff-rank-chip" data-rank="${rank}" data-vd-tip="${escapeHtml(
            title,
        )}" aria-label="${escapeHtml(title)}">${iconMarkup}</span>`;
    })();

    const renderNavIcon = (icon?: NavIconKey) =>
        icon
            ? `<span class="nav-icon" aria-hidden="true">${NAV_ICONS[icon]}</span>`
            : "";

    const buildNavList = (items: NavItem[]) =>
        items
            .map((item) => {
                const isActive = isNavPathActive(item.path);
                return `<li><a href="${item.path}" class="${
                    isActive ? "active" : ""
                }">${renderNavIcon(item.icon)}<span>${item.name}</span></a></li>`;
            })
            .join("");

    // Signed-out menus are organized around browsing: account mechanics,
    // Premium, promotions and community-event surfaces never render for a
    // visitor, in the bar, the "More" menu, the drawer, or focus mode.
    const SIGNED_OUT_NAV_PATHS = new Set([
        "/",
        "/portfolios",
        "/marketplace",
        "/skills",
        "/guilds",
        // Exact-path Set.has, not a prefix match: /network/directory and
        // /network/apply would be invisible in nav without their own entries.
        "/network",
        "/help",
        "/join/vindevs",
    ]);
    const canAccessNavItem = (item: NavItem) => {
        if (!sessionUser && !SIGNED_OUT_NAV_PATHS.has(item.path)) {
            return false;
        }
        if (item.path === "/staff" && canPreviewStaffArea) {
            return true;
        }
        if (item.path === "/staff/appeals") {
            return Boolean(
                effectiveStaffAccess &&
                    (hasDepartmentRank(effectiveStaffAccess, "moderation", "senior") ||
                        hasDepartmentRank(effectiveStaffAccess, "administration", "senior")),
            );
        }
        if (item.requiresSuperuser && !effectiveStaffAccess?.isSuperuser) {
            return false;
        }
        if (item.requiresAdmin) {
            if (!effectiveStaffAccess) return false;
            if (!hasDepartment(effectiveStaffAccess, "administration")) {
                return false;
            }
        }
        if (item.requiresStaff && !allowStaffNav) {
            return false;
        }
        if (item.requiresDepartmentLeader) {
            if (!effectiveStaffAccess) return false;
            if (
                !effectiveStaffAccess.isSuperuser &&
                !hasAnyDepartmentLeader(effectiveStaffAccess)
            ) {
                return false;
            }
        }
        if (item.requiresAnyDepartment) {
            if (!effectiveStaffAccess) return false;
            if (
                !hasAnyDepartmentOf(
                    effectiveStaffAccess,
                    item.requiresAnyDepartment,
                )
            ) {
                return false;
            }
        }
        if (item.requiresAllDepartments) {
            if (!effectiveStaffAccess) return false;
            if (
                !item.requiresAllDepartments.every((dept) =>
                    hasDepartment(effectiveStaffAccess, dept),
                )
            ) {
                return false;
            }
        }
        return true;
    };

    const availableNavItems = BASE_NAV_ITEMS.filter(canAccessNavItem);

    const primaryNavMarkup = buildNavList(
        availableNavItems.filter(
            (item) => (item.group ?? "primary") === "primary",
        ),
    );
    const secondaryNavMarkup = buildNavList(
        availableNavItems.filter(
            (item) => (item.group ?? "primary") !== "primary",
        ),
    );

    const safeUsername = sessionUser?.username
        ? sanitizeDisplayName(sessionUser.username)
        : "";
    const avatarFallback = safeUsername
        ? safeUsername.slice(0, 1).toUpperCase()
        : "V";
    const avatarMarkup = sessionUser?.avatarUrl
        ? `<span class="nav-avatar"><img src="${sessionUser.avatarUrl}" alt="User avatar" /></span>`
        : `<span class="nav-avatar">${escapeHtml(avatarFallback)}</span>`;
    const focusModePremiumState =
        experienceFlags?.premiumActive === true
            ? "active"
            : experienceFlags?.premiumActive === false
              ? "inactive"
              : "unknown";
    const slugifyFocusModeAppId = (value: string) =>
        value
            .replace(/[^a-z0-9]+/gi, "-")
            .replace(/^-+|-+$/g, "")
            .toLowerCase() || "app";

    // Surfaces a visitor can browse before signing in; anything that only
    // makes sense once you have an account stays out of "Explore".
    const EXPLORE_NAV_PATHS = new Set([
        "/",
        "/marketplace",
        "/portfolios",
        "/promoted-games",
        "/guilds",
        "/network",
        "/skills",
    ]);
    const WORKSPACE_NAV_PATHS = new Set(["/tickets", "/workspaces", "/cases"]);

    const focusModeAppMap = new Map<string, FocusModeApp>();
    const appendFocusModeApp = (app: FocusModeApp) => {
        if (!app.path || focusModeAppMap.has(app.path)) return;
        focusModeAppMap.set(app.path, {
            ...app,
            isActive: isNavPathActive(app.path),
        });
    };
    availableNavItems.forEach((item) => {
        appendFocusModeApp({
            id: item.path === "/" ? "home" : slugifyFocusModeAppId(item.path),
            name: item.name,
            path: item.path,
            iconMarkup: item.icon ? NAV_ICONS[item.icon] : NAV_ICONS.overview,
            group: item.group,
            section:
                item.group === "staff" ||
                item.path === "/staff" ||
                item.path.startsWith("/staff/")
                    ? "staff"
                    : EXPLORE_NAV_PATHS.has(item.path)
                      ? "explore"
                      : WORKSPACE_NAV_PATHS.has(item.path)
                        ? "workspace"
                        : "account",
        });
    });
    if (sessionUser) {
        // Currency and Claim are account mechanics; they only exist for
        // members, under Account (spec §8.1 keeps them out of the buyer path).
        appendFocusModeApp({
            id: "currency",
            name: "Currency",
            path: "/currency",
            iconMarkup: NAV_ICONS.currency,
            group: "secondary",
            section: "account",
        });
        appendFocusModeApp({
            id: "claim",
            name: "Claim",
            path: "/claim",
            iconMarkup: NAV_ICONS.currency,
            group: "secondary",
            section: "account",
        });
        appendFocusModeApp({
            id: "workspace",
            name: "Workspaces",
            path: "/workspaces",
            iconMarkup: NAV_ICONS.category,
            group: "primary",
            section: "workspace",
        });
        appendFocusModeApp({
            id: "organizations",
            name: "Organizations",
            path: "/organizations",
            iconMarkup: NAV_ICONS.guilds,
            group: "secondary",
            section: "account",
        });
        appendFocusModeApp({
            id: "profile",
            name: "Profile",
            path: "/profile",
            iconMarkup: NAV_ICONS.profile,
            group: "secondary",
            section: "account",
        });
        appendFocusModeApp({
            id: "settings",
            name: "Settings",
            path: "/profile/settings",
            iconMarkup: NAV_ICONS.settings,
            group: "secondary",
            section: "account",
        });
        // Distinct label: "/premium" (the product page) already sits in the
        // menu; two entries both called "Premium" was the exact duplication
        // the menu diet removes.
        appendFocusModeApp({
            id: "premium-management",
            name: "Manage Premium",
            path: "/profile/premium-management",
            iconMarkup: NAV_ICONS.currency,
            group: "secondary",
            section: "account",
        });
        // Growth Studio stays reachable by URL but a work-in-progress surface
        // has no place in a commercial menu.
        appendFocusModeApp({
            id: "transactions",
            name: "Transactions",
            path: "/profile/transactions",
            iconMarkup: NAV_ICONS.currency,
            group: "secondary",
            section: "account",
        });
        appendFocusModeApp({
            id: "bookmarks",
            name: "Bookmarks",
            path: "/shortlist",
            iconMarkup: NAV_ICONS.portfolios,
            group: "secondary",
            section: "workspace",
        });
    }
    if (allowStaffNav || canPreviewStaffArea) {
        appendFocusModeApp({
            id: "documents",
            name: "Documents",
            path: "/documents",
            iconMarkup: NAV_ICONS.category,
            group: "staff",
            section: "staff",
        });
    }
    const focusModeApps = Array.from(focusModeAppMap.values());
    const activeFocusModeMatches = focusModeApps.filter((app) =>
        isNavPathActive(app.path),
    );
    const activeFocusModePathLength = activeFocusModeMatches.length
        ? Math.max(...activeFocusModeMatches.map((app) => app.path.length))
        : 0;
    const activeFocusModeApp =
        focusModeApps.find(
            (app) =>
                isNavPathActive(app.path) &&
                app.path.length === activeFocusModePathLength,
        ) ?? null;
    const focusModeChrome = renderFocusModeChrome({
        currentTitle: title,
        apps: focusModeApps.map((app) => ({
            ...app,
            isActive:
                isNavPathActive(app.path) &&
                app.path.length === activeFocusModePathLength,
        })),
        premiumState: focusModePremiumState,
        sessionUsername: safeUsername || sessionUser?.username,
        // Matches CAN_BOOTSTRAP_FOCUS_MODE in the inline bootstrap script
        // below: focus mode only activates for premium sessions, so only
        // those pages need its (~180KB) payload.
        includeBootstrap: experienceFlags?.premiumActive === true,
    });

    const vinylsSeedRaw = experienceBalances?.vinyls;
    const vinTokensSeedRaw = experienceBalances?.vinTokens;
    const vinylsSeed = Number.isFinite(Number(vinylsSeedRaw))
        ? Number(vinylsSeedRaw)
        : null;
    const vinTokensSeed = Number.isFinite(Number(vinTokensSeedRaw))
        ? Number(vinTokensSeedRaw)
        : null;
    const vinylsSeedLabel = vinylsSeed !== null ? formatNumber(vinylsSeed) : "";
    const vinTokensSeedLabel =
        vinTokensSeed !== null ? formatNumber(vinTokensSeed) : "";

    const balanceSeedAttrs = [
        vinylsSeed !== null ? `data-vinyls-seed="${vinylsSeed}"` : "",
        vinTokensSeed !== null ? `data-vintokens-seed="${vinTokensSeed}"` : "",
    ]
        .filter(Boolean)
        .join(" ");

    const balanceMarkup = sessionUser
        ? `<div class="nav-balance" data-balance-shell ${balanceSeedAttrs}>
                    <div class="balance-pill balance-pill--vinyls" data-balance="vinyls">
                        <span class="balance-logo balance-logo--vinyls" aria-hidden="true"></span>
                        <span class="balance-label">Vinyls</span>
                        <strong data-balance-value>${escapeHtml(vinylsSeedLabel)}</strong>
                    </div>
                    <a
                        class="balance-pill balance-pill--vintokens balance-pill-link"
                        data-balance="vintokens"
                        href="/currency#currency-shop-decorations"
                        aria-label="Open VinTokens decoration shop"
                    >
                        <span class="balance-logo balance-logo--vintokens" aria-hidden="true"></span>
                        <span class="balance-label">VinTokens</span>
                        <strong data-balance-value>${escapeHtml(
                            vinTokensSeedLabel,
                        )}</strong>
                    </a>
                </div>`
        : "";

    // Onboarding popup removed (was confusing). Keep an inert stub so the
    // runtime route-loader (gated on [data-onboarding]) keeps working.
    const onboardingMarkup = `<div data-onboarding hidden aria-hidden="true"></div>`;

    const loginModalMarkup = !sessionUser
        ? `<div id="global-login-modal" class="modal figma-modal global-login-modal" role="dialog" aria-modal="true" aria-labelledby="global-login-title" aria-hidden="true">
                    <div class="modal-backdrop" data-modal-close></div>
                    <div class="modal-content figma-modal-card global-login-card">
                        <button class="modal-close" type="button" data-modal-close aria-label="Close sign in">&times;</button>
                        <div class="global-login-brand">
                            <span class="global-login-brand__mark" aria-hidden="true">
                                <img src="/assets/brand/mark.svg" alt="" />
                            </span>
                            <span>
                                <span class="figma-modal-kicker">VinDevs account</span>
                                <h3 id="global-login-title">Sign in to VinDevs</h3>
                            </span>
                        </div>
                        <div class="global-login-stage">
                            <span>Step 1 of 2</span>
                            <strong>Choose a sign-in method</strong>
                        </div>
                        <div class="global-login-providers u-grid-10">
                            <a class="global-login-provider global-login-provider--primary" href="/login/start?redirect=/verify" data-route-loading="oauth">
                                <span class="global-login-provider__icon"><img src="/assets/auth/discord.svg" alt="" aria-hidden="true" /></span>
                                <span><strong>Continue with Discord</strong><small>Recommended. We use it for delivery updates and account recovery.</small></span>
                            </a>
                            <a class="global-login-provider" href="/profile/google/start?redirect=/verify" data-route-loading="oauth">
                                <span class="global-login-provider__icon"><img src="/assets/auth/google.svg" alt="" aria-hidden="true" /></span>
                                <span><strong>Continue with Google</strong><small>Works once your account is linked to Google.</small></span>
                            </a>
                            <a class="global-login-provider" href="/profile/github/start?redirect=/verify" data-route-loading="oauth">
                                <span class="global-login-provider__icon"><img src="/assets/auth/github.svg" alt="" aria-hidden="true" /></span>
                                <span><strong>Continue with GitHub</strong><small>Works once your account is linked to GitHub.</small></span>
                            </a>
                        </div>
                        <div class="global-login-next" aria-disabled="true">
                            <span>Step 2 of 2</span>
                            <strong>Next step opens after you sign in</strong>
                            <p>Choose creator, buyer, or both once you are signed in.</p>
                        </div>
                    </div>
                </div>`
        : "";

    const logoutModalMarkup = sessionUser
        ? `<div id="global-logout-modal" class="modal figma-modal global-logout-modal" role="dialog" aria-modal="true" aria-labelledby="global-logout-title" aria-hidden="true">
                    <div class="modal-backdrop" data-modal-close></div>
                    <div class="modal-content figma-modal-card global-logout-card">
                        <button class="modal-close" type="button" data-modal-close aria-label="Close logout confirmation">&times;</button>
                        <div class="global-logout-card__mark" aria-hidden="true">×</div>
                        <div class="figma-modal-header u-stack-8">
                            <span class="figma-modal-kicker">Your account</span>
                            <h3 id="global-logout-title">Log out of VinDevs?</h3>
                            <p>You are signed in as ${escapeHtml(
                                safeUsername || sessionUser.username,
                            )}. This only signs you out on this device.</p>
                        </div>
                        <form class="global-logout-actions" method="post" action="/login/logout">
                            <button class="apply-button" type="submit">Log out</button>
                            <button class="ghost-button" type="button" data-modal-close>Stay signed in</button>
                        </form>
                    </div>
                </div>`
        : "";

    const notificationBellIcon = `
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M18 9.8a6 6 0 0 0-12 0c0 5-2 6.2-2 6.2h16s-2-1.2-2-6.2Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M9.7 19a2.5 2.5 0 0 0 4.6 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
        `;

    // Immersive pages drop the focus-mode entry point along with the chrome.
    const focusModeNavButtonMarkup = immersiveChrome
        ? ""
        : focusModeChrome.navButtonMarkup;

    const caretIconMarkup = `<svg class="vd-top__caret" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 9.2 6 5.6 6-5.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    const appearanceIconMarkup = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.2 14.3 9l5.9.4-4.6 3.8 1.5 5.7L12 15.7l-5.1 3.2 1.5-5.7L3.8 9.4 9.7 9 12 3.2Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`;
    const logoutIconMarkup = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 4.5H6.2A1.7 1.7 0 0 0 4.5 6.2v11.6a1.7 1.7 0 0 0 1.7 1.7H9M15.2 15.8 19 12l-3.8-3.8M19 12H9.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    // The signed-in account cluster is a bell and an avatar menu, every other
    // account control (balances, settings, appearance, theme, log out) lives
    // inside the menu, the way Notion/macOS keep the bar quiet (manifesto §9).
    const userMenuLink = (
        href: string,
        icon: string,
        label: string,
        attrs = "",
    ) =>
        `<a class="vd-usermenu__item" href="${href}"${attrs}><span class="vd-usermenu__ic" aria-hidden="true">${icon}</span><span>${label}</span></a>`;
    const organizationLinks = (sessionUser?.organizations ?? []).map((org) =>
        userMenuLink(
            `/organizations/${encodeURIComponent(org.slug)}`,
            NAV_ICONS.guilds,
            escapeHtml(org.name),
            org.id === sessionUser?.activeOrgId ? ' aria-current="true"' : "",
        ),
    ).join("");
    const personalAccountControl = sessionUser?.activeOrgId
        ? `<form action="/organizations/switch" method="post">
                <input type="hidden" name="redirect" value="/profile" />
                <button class="vd-usermenu__item" type="submit">
                    <span class="vd-usermenu__ic" aria-hidden="true">${NAV_ICONS.profile}</span>
                    <span>Switch to personal account</span>
                </button>
            </form>`
        : "";
    const userMenuMarkup = sessionUser
        ? `<div class="vd-top__more vd-usermenu" data-vd-more data-vd-more-hover>
                    <button class="vd-usermenu__btn" type="button" data-vd-more-toggle aria-expanded="false" aria-controls="vd-account-menu" aria-label="Account menu">
                        ${avatarMarkup}
                        ${caretIconMarkup}
                    </button>
                    <div class="vd-top__mega vd-usermenu__panel" id="vd-account-menu" data-vd-mega>
                        <a class="vd-usermenu__id" href="/profile">
                            ${avatarMarkup}
                            <span class="vd-usermenu__id-copy u-stack-2">
                                <strong>${escapeHtml(
                                    safeUsername || sessionUser.username,
                                )}</strong>
                                <small>View profile</small>
                            </span>
                            ${staffRankChipMarkup}
                        </a>
                        ${balanceMarkup}
                        <div class="vd-usermenu__links">
                            ${organizationLinks}
                            ${personalAccountControl}
                            ${userMenuLink("/organizations", NAV_ICONS.guilds, organizationLinks ? "Manage organizations" : "Organizations")}
                        </div>
                        <div class="vd-usermenu__links">
                            ${userMenuLink("/profile/settings", NAV_ICONS.settings, "Settings")}
                            ${userMenuLink("/shortlist", NAV_ICONS.portfolios, "Shortlist")}
                            ${userMenuLink("/profile/transactions", NAV_ICONS.currency, "Transactions")}
                            ${userMenuLink("/profile/premium-management", NAV_ICONS.currency, "Manage Premium")}
                        </div>
                        <div class="vd-usermenu__links vd-usermenu__links--tools">
                            <button type="button" class="vd-usermenu__item" data-appearance-open><span class="vd-usermenu__ic" aria-hidden="true">${appearanceIconMarkup}</span><span>Appearance</span></button>
                        </div>
                        <button type="button" class="vd-usermenu__item vd-usermenu__item--logout" data-logout-open><span class="vd-usermenu__ic" aria-hidden="true">${logoutIconMarkup}</span><span>Log out</span></button>
                    </div>
                </div>`
        : "";
    const accountMarkup = sessionUser
        ? `<div class="nav-account">
                    ${focusModeNavButtonMarkup}
                    <button type="button" class="nav-quick-link nav-notification-bell" data-notification-bell aria-label="Notifications" data-vd-tip="Notifications" data-vd-tip-pos="bottom" aria-haspopup="dialog" aria-expanded="false">
                        ${notificationBellIcon}
                        <span class="nav-notification-count" data-notification-count hidden>0</span>
                    </button>
                    ${userMenuMarkup}
                    <div class="notification-popover" data-notification-popover hidden>
                        <div class="notification-popover-header">
                            <strong>Notifications</strong>
                            <button type="button" class="ghost-button notification-mark-read" data-notification-read>Mark all as read</button>
                        </div>
                        <div class="notification-popover-list" data-notification-list>
                            <span class="subtle">Loading notifications...</span>
                        </div>
                        <a class="notification-popover-footer" href="/profile/settings#notifications">Notification preferences</a>
                    </div>
                </div>`
        : `<div class="nav-actions">
                    ${renderButton({
                        label: "Sign in",
                        href: "/login",
                        tone: "secondary",
                        size: "sm",
                        attributes: {
                            "data-login-open": true,
                        },
                    })}
                </div>`;

    // The top bar keeps primary links. Spotlight owns the full destination list.
    const topPrimaryDefs: Array<{
        name: string;
        path: string;
        icon: NavIconKey;
    }> = sessionUser
        ? [
              { name: "Workspaces", path: "/workspaces", icon: "category" },
              {
                  name: "Marketplace",
                  path: "/marketplace",
                  icon: "marketplace",
              },
          ]
        : [
              {
                  name: "Marketplace",
                  path: "/marketplace",
                  icon: "marketplace",
              },
              { name: "Creators", path: "/portfolios", icon: "portfolios" },
              { name: "Communities", path: "/guilds", icon: "guilds" },
          ];
    const topActivePath = topPrimaryDefs
        .map((item) => item.path)
        .filter(isNavPathActive)
        .sort((a, b) => b.length - a.length)[0];
    const isTopActive = (path: string) =>
        path === topActivePath || (path === "/" && normalizedNavActive === "/");
    const topPrimaryMarkup = topPrimaryDefs
        .map(
            (item) =>
                `<a class="vd-top__link${
                    isTopActive(item.path) ? " is-active" : ""
                }" href="${item.path}" data-palette-section="${item.path === "/workspaces" ? "workspace" : "explore"}"${
                    isTopActive(item.path) ? ' aria-current="page"' : ""
                }>${renderNavIcon(item.icon)}<span>${escapeHtml(
                    item.name,
                )}</span></a>`,
        )
        .join("");
    const topPrimaryPaths = new Set(topPrimaryDefs.map((item) => item.path));
    const accountMenuPaths = new Set([
        "/profile/settings",
        "/profile/transactions",
        "/profile/premium-management",
        "/shortlist",
        "/organizations",
    ]);
    const paletteDestinations = focusModeApps
        .filter(
            (app) =>
                !topPrimaryPaths.has(app.path) &&
                (!sessionUser || !accountMenuPaths.has(app.path)),
        )
        .map((app) => `
            <a href="${escapeHtml(app.path)}" data-palette-section="${app.section ?? "explore"}"${
                app.isActive ? ' aria-current="page"' : ""
            }>
                <span class="nav-icon" aria-hidden="true">${app.iconMarkup}</span>
                <span>${escapeHtml(app.name)}</span>
            </a>`)
        .join("");
    const topSurfaceName = activeFocusModeApp?.name ?? title;
    const topBarMarkup = `
            <header class="vd-top" data-vd-top>
                <div class="vd-top__inner">
                    <a class="vd-top__brand" href="/" aria-label="VinDevs home">
                        <span class="vd-top__mark" aria-hidden="true"></span>
                        <span class="vd-top__word">VinDevs</span>
                    </a>
                    <span class="vd-top__surface" aria-label="Current page">${escapeHtml(topSurfaceName)}</span>
                    <nav class="vd-top__nav" aria-label="Primary navigation">
                        ${topPrimaryMarkup}
                    </nav>
                    <button class="vd-top__search" type="button" data-palette-open aria-label="Open Spotlight navigation" aria-haspopup="dialog" aria-expanded="false" data-vd-tip="Spotlight navigation, ⌘K" data-vd-tip-pos="bottom">
                        <span class="vd-top__search-ic" aria-hidden="true">${STREAMLINE_ICONS.search}</span>
                        <span class="vd-top__search-label">Spotlight</span>
                        <span class="vd-top__search-kbd" aria-hidden="true">⌘K</span>
                    </button>
                    <div class="vd-top__account">
                        ${accountMarkup}
                    </div>
                </div>
                <div hidden data-palette-destinations>${paletteDestinations}</div>
            </header>
        `;

    const hypeFlag =
        experienceFlags?.hypeEnabled === true ? ' data-hype-mode="true"' : "";
    const portfolioDeco = experienceFlags?.portfolioDecoration
        ? ` data-portfolio-decoration="${escapeHtml(experienceFlags.portfolioDecoration)}"`
        : "";
    const marketplaceDeco = experienceFlags?.marketplaceDecoration
        ? ` data-marketplace-decoration="${escapeHtml(experienceFlags.marketplaceDecoration)}"`
        : "";
    const premiumFlag =
        experienceFlags?.premiumActive === true ? ' data-premium="true"' : "";
    const premiumExpiry =
        experienceFlags?.premiumExpiresAt &&
        typeof experienceFlags.premiumExpiresAt === "string"
            ? ` data-premium-expiry="${escapeHtml(experienceFlags.premiumExpiresAt)}"`
            : "";
    // Global navigation is the top bar; keep data-nav-shell="rail" so existing
    // page-scoped CSS (home background, container widths) still applies, but
    // never reserve the old left-rail/panel gutter.
    const navLayoutAttr = ` data-nav-shell="rail" data-nav-top="on"`;
    const focusModeSurfaceName = escapeHtml(activeFocusModeApp?.name ?? title);
    const focusModeSurfacePath = escapeHtml(
        normalizedNavActive || activeFocusModeApp?.path || "/",
    );
    const focusModeSurfaceMarkup = immersiveChrome
        ? ""
        : `
            <div class="focus-mode-surface-bar" aria-hidden="true">
                <div class="focus-mode-surface-bar__identity">
                    <span class="focus-mode-surface-bar__traffic" aria-hidden="true">
                        <span></span><span></span><span></span>
                    </span>
                    <div>
                        <span class="focus-mode-surface-bar__eyebrow">Focus Mode</span>
                        <strong>${focusModeSurfaceName}</strong>
                    </div>
                </div>
                <div class="focus-mode-surface-bar__meta">
                    <span>${focusModeSurfacePath}</span>
                </div>
            </div>
        `;

    const routeSkeletonMarkup = immersiveChrome
        ? ""
        : `
                    <div class="app-loading" data-hidden="true" data-layout="dashboard" aria-hidden="true">
                        <div class="route-skeleton" role="status" aria-label="Loading page content">
                            <div class="route-skeleton__header">
                                <span class="ui-skeleton ui-skeleton--eyebrow"></span>
                                <span class="ui-skeleton ui-skeleton--title"></span>
                                <span class="ui-skeleton ui-skeleton--copy"></span>
                            </div>
                            <div class="route-skeleton__profile">
                                <span class="ui-skeleton ui-skeleton--avatar"></span>
                                <div>
                                    <span class="ui-skeleton ui-skeleton--title"></span>
                                    <span class="ui-skeleton ui-skeleton--copy"></span>
                                </div>
                            </div>
                            <div class="route-skeleton__cards">
                                ${Array.from(
                                    { length: 6 },
                                    () => `
                                    <div class="ui-skeleton-card">
                                        <span class="ui-skeleton ui-skeleton--media"></span>
                                        <span class="ui-skeleton ui-skeleton--line-lg"></span>
                                        <span class="ui-skeleton ui-skeleton--line"></span>
                                        <span class="ui-skeleton ui-skeleton--line-sm"></span>
                                    </div>
                                `,
                                ).join("")}
                            </div>
                            <div class="route-skeleton__table">
                                ${Array.from(
                                    { length: 7 },
                                    () => `
                                    <div class="ui-skeleton-row">
                                        <span class="ui-skeleton ui-skeleton--avatar-sm"></span>
                                        <span class="ui-skeleton ui-skeleton--line-lg"></span>
                                        <span class="ui-skeleton ui-skeleton--line"></span>
                                        <span class="ui-skeleton ui-skeleton--line-sm"></span>
                                    </div>
                                `,
                                ).join("")}
                            </div>
                        </div>
                    </div>`;

    const footerColumn = (
        label: string,
        links: Array<[href: string, text: string]>,
    ) => `
                                <nav class="vd-footer__col" aria-label="${escapeHtml(label)}">
                                    <span class="vd-footer__label">${escapeHtml(label)}</span>
                                    ${links
                                        .map(
                                            ([href, text]) =>
                                                `<a class="footer-link" href="${escapeHtml(href)}">${escapeHtml(text)}</a>`,
                                        )
                                        .join("")}
                                </nav>`;
    // Who is actually selling. Absent until the entity is configured: a footer
    // naming a company we cannot evidence is worse than one naming none.
    const sellerByline = legalEntityByline();
    const footerMarkup = immersiveChrome || appChrome
        ? ""
        : `
                        <footer class="vd-footer">
                            <div class="container vd-footer__grid">
                                <div class="vd-footer__brand">
                                    <a class="vd-top__brand" href="/" aria-label="VinDevs home">
                                        <span class="vd-top__mark" aria-hidden="true"></span>
                                        <span class="vd-top__word">VinDevs</span>
                                    </a>
                                </div>
                                ${footerColumn("Explore", [
                                    ["/marketplace", "Marketplace"],
                                    ["/portfolios", "Creators"],
                                    ["/guilds", "Communities"],
                                ])}
                                ${footerColumn("Support", [
                                    ["/help", "Help center"],
                                    ["/legal/privacy", "Privacy"],
                                    ["/legal/terms", "Terms"],
                                ])}
                            </div>
                            <div class="container vd-footer__legal">
                                <span>© ${new Date().getFullYear()} VinDevs</span>
                                ${
                                    sellerByline
                                        ? `<span>${escapeHtml(
                                              sellerByline,
                                          )} - <a class="footer-link" href="/legal/imprint">Company details</a></span>`
                                        : ""
                                }
                                <nav class="footer-links" aria-label="Attribution">
                                    <a class="footer-link" href="${escapeHtml(
                                        STREAMLINE_ATTRIBUTION.href,
                                    )}" target="_blank" rel="noopener">
                                        ${escapeHtml(STREAMLINE_ATTRIBUTION.label)}
                                    </a>
                                </nav>
                            </div>
                        </footer>`;

    return `
            <!doctype html>
            <html lang="${escapeHtml(resolvedSeo.language)}" data-color-mode="dark">
                <head>
                    <meta charset="utf-8" />
                    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
                    ${csrfMeta}
                    ${COLOR_SCHEME_PREPAINT}
                    <title>${escapeHtml(pageTitle)}</title>
                    <meta name="description" content="${escapeHtml(
                        resolvedSeo.description,
                    )}" />
                    <meta http-equiv="Content-Language" content="${escapeHtml(
                        resolvedSeo.language,
                    )}" />
                    <meta name="robots" content="${escapeHtml(resolvedSeo.robots)}" />
                    <meta name="theme-color" content="${escapeHtml(
                        resolvedSeo.themeColor,
                    )}" />
                    ${keywordsMeta}
                    ${canonicalTags}
                    <meta property="og:locale" content="en_US" />
                    <meta property="og:type" content="${escapeHtml(resolvedSeo.type)}" />
                    <meta property="og:site_name" content="${escapeHtml(
                        resolvedSeo.siteName,
                    )}" />
                    ${ogUrlMeta}
                    <meta property="og:title" content="${escapeHtml(
                        resolvedSeo.title,
                    )}" />
                    <meta property="og:description" content="${escapeHtml(
                        resolvedSeo.description,
                    )}" />
                    <meta property="og:image" content="${escapeHtml(
                        resolvedSeo.image.url,
                    )}" />
                    <meta property="og:image:alt" content="${escapeHtml(
                        resolvedSeo.image.alt,
                    )}" />
                    <meta property="og:image:width" content="${resolvedSeo.image.width}" />
                    <meta property="og:image:height" content="${resolvedSeo.image.height}" />
                    ${badgeMeta}
                    <meta name="twitter:card" content="summary_large_image" />
                    <meta name="twitter:title" content="${escapeHtml(
                        resolvedSeo.title,
                    )}" />
                    <meta name="twitter:description" content="${escapeHtml(
                        resolvedSeo.description,
                    )}" />
                    <meta name="twitter:image" content="${escapeHtml(
                        resolvedSeo.image.url,
                    )}" />
                    <meta name="twitter:image:alt" content="${escapeHtml(
                        resolvedSeo.image.alt,
                    )}" />
                    ${twitterSiteMeta}
                    <meta name="author" content="${escapeHtml(resolvedSeo.siteName)}" />
                    <meta name="publisher" content="${escapeHtml(resolvedSeo.siteName)}" />
                    <link rel="icon" href="${BRAND_ICON_PATH}?v=${SHELL_ASSET_VERSION}" type="image/svg+xml" />
                    <link rel="shortcut icon" href="${BRAND_ICON_PATH}?v=${SHELL_ASSET_VERSION}" type="image/svg+xml" />
                    <link rel="apple-touch-icon" href="${BRAND_ICON_PATH}?v=${SHELL_ASSET_VERSION}" />
                    <link rel="manifest" href="/site.webmanifest?v=${SHELL_ASSET_VERSION}" />
                    <script type="application/ld+json">${schemaJson}</script>
                    <script type="application/ld+json">${organizationJson}</script>
                    <link rel="preconnect" href="https://fonts.googleapis.com">
                    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
                    <link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=Share+Tech+Mono&family=Sora:wght@500;600;700&display=swap">
                    <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=Share+Tech+Mono&family=Sora:wght@500;600;700&display=swap" rel="stylesheet" media="print" onload="this.media='all'">
                    <noscript><link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=Share+Tech+Mono&family=Sora:wght@500;600;700&display=swap" rel="stylesheet"></noscript>
                    <link rel="preload" as="style" href="/ux/shell/render.css?v=${SHELL_ASSET_VERSION}" />
                    <link rel="stylesheet" href="/ux/shell/render.css?v=${SHELL_ASSET_VERSION}" />
                    <link rel="preload" as="style" href="/ux/shell/design-system.css?v=${SHELL_ASSET_VERSION}" />
                    <link rel="stylesheet" href="/ux/shell/design-system.css?v=${SHELL_ASSET_VERSION}" />
                    <link rel="stylesheet" href="/ux/shell/vd-console.css?v=${SHELL_ASSET_VERSION}" />
                    <link rel="stylesheet" href="/ux/shell/dev-os.css?v=${SHELL_ASSET_VERSION}" />
                    ${
                        isStaffConsole
                            ? `<link rel="stylesheet" href="/ux/shell/staff-console.css?v=${SHELL_ASSET_VERSION}" />`
                            : ""
                    }
                    <link rel="preload" as="script" href="/ux/shell/runtime.js?v=${SHELL_ASSET_VERSION}" />
                    <link rel="preload" as="script" href="/ux/shell/palette.js?v=${SHELL_ASSET_VERSION}" />
                    <script>
                        (() => {
                            const STYLE_KEY = "vindevs-style-flags";
                            const UI_VARIANT = "contrast-interactive";
                            const CAN_BOOTSTRAP_FOCUS_MODE = ${
                                experienceFlags?.premiumActive === true
                                    ? "true"
                                    : "false"
                            };
                            const readVariantFromQuery = () => {
                                try {
                                    const param = new URLSearchParams(window.location.search).get("ui");
                                    if (!param) return null;
                                    const normalized = param.trim().toLowerCase();
                                    if (
                                        normalized === "contrast" ||
                                        normalized === "contrast-plus" ||
                                        normalized === "interactive" ||
                                        normalized === "focus" ||
                                        normalized === "focus-mode" ||
                                        normalized === "clarity"
                                    ) {
                                        return UI_VARIANT;
                                    }
                                    if (
                                        normalized === "classic" ||
                                        normalized === "default" ||
                                        normalized === "base"
                                    ) {
                                        return "classic";
                                    }
                                    return null;
                                } catch (error) {
                                    return null;
                                }
                            };
                        const applyFlag = (name, value) => {
                            const targets = [document.documentElement, document.body].filter(Boolean);
                            targets.forEach((node) => {
                                if (!node) return;
                                if (value === undefined || value === null || value === false) {
                                    return;
                                }
                                node.setAttribute(name, value);
                            });
                        };
                        const normalizeHex = (value) => {
                            if (typeof value !== "string") return null;
                            const raw = value.trim();
                            if (!raw) return null;
                            const hex = raw.startsWith("#") ? raw.slice(1) : raw;
                            if (!/^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(hex)) return null;
                            if (hex.length === 3) {
                                return (
                                    "#" +
                                    hex
                                        .split("")
                                        .map((ch) => ch + ch)
                                        .join("")
                                        .toLowerCase()
                                );
                            }
                            return "#" + hex.toLowerCase();
                        };
                        const hexToRgb = (value) => {
                            const normalized = normalizeHex(value);
                            if (!normalized) return null;
                            const hex = normalized.slice(1);
                            const r = parseInt(hex.slice(0, 2), 16);
                            const g = parseInt(hex.slice(2, 4), 16);
                            const b = parseInt(hex.slice(4, 6), 16);
                            return r + ", " + g + ", " + b;
                        };
                        const applyThemeAccent = (value) => {
                            const normalized = normalizeHex(value);
                            const rgb = normalized ? hexToRgb(normalized) : null;
                            const targets = [document.documentElement, document.body].filter(Boolean);
                            targets.forEach((node) => {
                                if (!node) return;
                                if (!normalized || !rgb) {
                                    node.style.removeProperty("--theme-accent");
                                    node.style.removeProperty("--theme-accent-rgb");
                                    return;
                                }
                                node.style.setProperty("--theme-accent", normalized);
                                node.style.setProperty("--theme-accent-rgb", rgb);
                            });
                        };
                        const applyFromFlags = (flags) => {
                            const activeFlags = flags && typeof flags === "object" ? flags : {};
                            if (activeFlags.hype === true) applyFlag("data-hype-mode", "true");
                            const forcedVariant = readVariantFromQuery();
                            if (
                                (CAN_BOOTSTRAP_FOCUS_MODE &&
                                    forcedVariant === UI_VARIANT) ||
                                (CAN_BOOTSTRAP_FOCUS_MODE &&
                                    forcedVariant === null &&
                                    activeFlags.uiVariant === UI_VARIANT)
                            ) {
                                applyFlag("data-ui-variant", UI_VARIANT);
                                applyFlag("data-focus-mode", "true");
                            }
                            const existingTheme =
                                document.documentElement?.getAttribute("data-hype-theme") ||
                                    document.body?.getAttribute("data-hype-theme");
                                if (activeFlags.hypeTheme) {
                                    applyFlag("data-hype-theme", activeFlags.hypeTheme);
                                } else if (!existingTheme) {
                                    applyFlag("data-hype-theme", "simplistic");
                                }
                            if (activeFlags.portfolioDecoration) {
                                applyFlag("data-portfolio-decoration", activeFlags.portfolioDecoration);
                            }
                            if (activeFlags.marketplaceDecoration) {
                                applyFlag("data-marketplace-decoration", activeFlags.marketplaceDecoration);
                            }
                            if (activeFlags.themeAccent) {
                                applyThemeAccent(activeFlags.themeAccent);
                            }
                        };
                            const bootstrapFlags = () => {
                                try {
                                    const raw = localStorage.getItem(STYLE_KEY);
                                    const parsed = raw ? JSON.parse(raw) : null;
                                    applyFromFlags(parsed);
                                } catch (error) {
                                    // ignore
                                }
                            };
                            bootstrapFlags();
                            if (!document.body) {
                                document.addEventListener("DOMContentLoaded", () => bootstrapFlags(), { once: true });
                            }
                        })();
                    </script>
                    ${headExtra ?? ""}
                </head>
                <body${bodyClassAttr}${hypeFlag}${portfolioDeco}${marketplaceDeco}${premiumFlag}${premiumExpiry}${navLayoutAttr}${pageAttr}${pageCategoryAttr}${surfaceAttr}>
                    <a class="skip-link" href="#main-content">Skip to main content</a>
                    ${routeSkeletonMarkup}
                    ${immersiveChrome ? "" : topBarMarkup}
                    <div id="modal-root"></div>
                    ${loginModalMarkup}
                    ${logoutModalMarkup}
                    <div id="app-shell" class="app-shell" data-app-ready="false"${pageCategoryAttr}>
                        <div class="category-glow" aria-hidden="true"></div>
                        <div class="global-overlay" aria-hidden="true"></div>
                        ${focusModeSurfaceMarkup}
                        <main id="main-content" tabindex="-1">
                            <div class="${escapeHtml(mainContainerClasses)}">
                                ${body}
                            </div>
                        </main>
                        ${footerMarkup}
                        ${onboardingMarkup}
                    </div>
                    ${immersiveChrome ? "" : focusModeChrome.chromeMarkup}
                    <div class="ui-progress-bar" data-ui-progress aria-hidden="true"></div>
                    <div class="ui-spotlight" data-ui-spotlight aria-hidden="true"></div>
                    <script defer src="/ux/vinsec-client.js?v=${SHELL_ASSET_VERSION}"></script>
                    <script defer src="/ux/community-improvements.js?v=${SHELL_ASSET_VERSION}"></script>
                    <script defer src="/ux/shell/decoration-fx.js?v=${SHELL_ASSET_VERSION}"></script>
                    <script defer src="/ux/shell/decoration-renderer.js?v=${SHELL_ASSET_VERSION}"></script>
                    <script defer src="/ux/shell/runtime.js?v=${SHELL_ASSET_VERSION}"></script>
                    <script defer src="/ux/shell/palette.js?v=${SHELL_ASSET_VERSION}"></script>
                    <script>
                        window.__VINDEVS_CONFIG = {
                            hypeModeName: ${serializeJsonForScript(HYPE_MODE_NAME)},
                            hypeWifiWarning: ${serializeJsonForScript(HYPE_WIFI_WARNING)},
                        };
                    </script>
                    ${reactUxMarkup}
                    ${renderLocalTestSwitcher()}
                </body>
            </html>
        `;
};
