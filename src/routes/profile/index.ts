import type { Request, Response } from "express";
import { renderPage, formatNumber, renderSection } from "@utils/render";
import { buildSessionUser, resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import type { MarketplacePostView } from "@/services/MarketplaceService/web";
import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";
import { SKILL_ROLES } from "@/services/SkillRoleService/config";
import { renderUserMarkdown } from "@/utils/markdown";
import { renderProfileNavigation } from "@/utils/profileShell";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";
const escapeHtml = (value: string) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const cssUrlValue = (value: string) => `url(${JSON.stringify(value)})`;

// Roles have canonical labels in SKILL_ROLES ("VFX Artist", "QA Tester",
// "UI/UX Designer"). Title-casing the raw key instead produced "Vfx", "Qa" and
// "Ui Ux", so prefer the registry and fall back to title case only for values
// that are not roles (categories).
const SKILL_ROLE_LABELS = new Map(
    SKILL_ROLES.map((role) => [role.key, role.label])
);

const formatMarketplaceLabel = (value: string | null | undefined) => {
    const key = String(value ?? "").trim();
    if (!key) return "";
    return (
        SKILL_ROLE_LABELS.get(key) ??
        key
            .replace(/-/g, " ")
            .replace(/\b\w/g, (match) => match.toUpperCase())
            .trim()
    );
};

const formatProfileDate = (value: Date | string | null | undefined) => {
    if (!value) return "Not set";
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "Not set";
    return date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });
};

const formatProfileDateTime = (value: Date | string | null | undefined) => {
    if (!value) return "Not scheduled";
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "Not scheduled";
    return date.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
};

const truncateProfileText = (value: string | null | undefined, max = 150) => {
    const text = String(value ?? "").trim();
    if (text.length <= max) return text;
    return `${text.slice(0, Math.max(0, max - 3)).trim()}...`;
};

/** Staff department chips shown beside the display name. */
const MAX_IDENTITY_CHIPS = 4;
/** Character budget for the plain-text staff summary under the avatar. */
const MAX_IDENTITY_SUMMARY_CHARS = 90;
/** Largest banner / avatar image accepted, mirrored in the upload hint copy. */
const MAX_IMAGE_UPLOAD_BYTES = 12 * 1024 * 1024;

const detectPortfolioLink = (
    links: Array<{ label: string; url: string }>,
    hosts: string[]
) =>
    links.find((link) => {
        try {
            const hostname = new URL(link.url).hostname.replace(/^www\./, "");
            return hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`));
        } catch {
            return false;
        }
    }) ?? null;

const BRAND_LOGOS = {
    discord: `<svg viewBox="0 0 127.14 96.36" aria-hidden="true"><path fill="#5865F2" d="M107.7 8.07A105.15 105.15 0 0 0 81.47 0a72.06 72.06 0 0 0-3.36 6.83 97.68 97.68 0 0 0-29.11 0A72.37 72.37 0 0 0 45.64 0a105.89 105.89 0 0 0-26.25 8.09C2.79 32.65-1.71 56.61.54 80.21a105.73 105.73 0 0 0 32.17 16.15 77.7 77.7 0 0 0 6.89-11.11 68.42 68.42 0 0 1-10.85-5.18c.91-.66 1.8-1.34 2.66-2a75.57 75.57 0 0 0 64.32 0c.87.71 1.76 1.39 2.66 2a68.68 68.68 0 0 1-10.87 5.19 77 77 0 0 0 6.89 11.1 105.25 105.25 0 0 0 32.19-16.14c2.64-27.38-4.51-51.11-18.9-72.15ZM42.45 65.69C36.18 65.69 31 60 31 53s5-12.74 11.43-12.74S54 46 53.89 53 48.84 65.69 42.45 65.69Zm42.24 0C78.41 65.69 73.25 60 73.25 53s5-12.74 11.44-12.74S96.23 46 96.12 53 91.08 65.69 84.69 65.69Z"/></svg>`,
    google: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.23c0-.74-.07-1.45-.19-2.14H12v4.05h5.38a4.6 4.6 0 0 1-1.99 3.02v2.51h3.23c1.89-1.74 2.98-4.3 2.98-7.44Z"/><path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.62-2.43l-3.23-2.51c-.9.6-2.04.95-3.39.95-2.6 0-4.8-1.76-5.59-4.12H3.08v2.59A9.99 9.99 0 0 0 12 22Z"/><path fill="#FBBC05" d="M6.41 13.89a6.01 6.01 0 0 1 0-3.78V7.52H3.08a10 10 0 0 0 0 8.96l3.33-2.59Z"/><path fill="#EA4335" d="M12 5.99c1.47 0 2.79.51 3.83 1.5l2.86-2.86C16.96 3.01 14.7 2 12 2a9.99 9.99 0 0 0-8.92 5.52l3.33 2.59C7.2 7.75 9.4 5.99 12 5.99Z"/></svg>`,
    github: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 .5a12 12 0 0 0-3.79 23.39c.6.11.82-.26.82-.58v-2.03c-3.34.73-4.04-1.42-4.04-1.42-.55-1.39-1.34-1.76-1.34-1.76-1.09-.75.08-.73.08-.73 1.2.08 1.84 1.24 1.84 1.24 1.07 1.83 2.8 1.3 3.49.99.11-.78.42-1.3.76-1.6-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.3-.54-1.52.11-3.18 0 0 1.01-.32 3.3 1.23a11.42 11.42 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.65 1.66.24 2.88.12 3.18.77.84 1.23 1.91 1.23 3.22 0 4.61-2.81 5.63-5.49 5.93.43.37.81 1.1.81 2.22v3.29c0 .32.22.7.83.58A12 12 0 0 0 12 .5Z"/></svg>`,
    roblox: `<svg viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="74" fill="#335FFF"/><path fill="#fff" d="M144.8 63.3 63.3 366.7l303.9 82 81.5-303.4-152-41-151.9-41Zm80.1 138.7 84.8 23.3-22.6 84.7-84.8-23.3 22.6-84.7Z"/></svg>`,
};

const PROFILE_ICONS = {
    upload: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0-11 5 5m-5-5-5 5M5 19h14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    image: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="m7 16 4-4 3 3 2-2 3 3M8.5 9h.01" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    link: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 14.5 14.5 9.5M10 7.5l1.3-1.3a4 4 0 0 1 5.7 5.7L15.7 13M14 16.5l-1.3 1.3A4 4 0 0 1 7 12.1l1.3-1.3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    clipboard: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5h6M9 5a3 3 0 0 1 6 0M8 7H6v13h12V7h-2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.redirect("/login/start?next=/profile");
    }
    const sessionUser = buildSessionUser(session);

    const { Prisma } = await import("@utils/prisma");
    const [
        { container },
        { fetchMarketplacePostById },
        { getMarketplaceDashboardData },
        {
            DECORATION_CATALOG,
            HYPE_MODE_NAME,
            HYPE_UNLOCK_COST,
            HYPE_WIFI_WARNING,
            getExperienceSnapshot,
            isSuperuser,
        },
        { getNextBestAction },
        { fetchMarketplaceMatches },
        {
            describeChildLabel,
            describeRelationType,
            getFamilyConfig,
            getFamilySnapshot,
        },
    ] = await Promise.all([
        import("@sapphire/framework"),
        import("@/services/MarketplaceService/web"),
        import("@/services/MarketplaceService/userData"),
        import("@/services/ExperienceService"),
        import("@/services/NextActionService"),
        import("@/services/MarketplaceSignalService"),
        import("@/services/FamilyService"),
    ]);

    const [
        departments,
        profile,
        primaryPortfolio,
        registeredClassRows,
        bookmarkRows,
        marketplaceMatches,
        familyConfig,
        familySnapshot,
    ] = await Promise.all([
        Prisma.staffDepartmentAssignment.findMany({
            where: { userId: session.user.id, active: true },
        }),
        Prisma.userProfile
            .findUnique({ where: { discordId: session.user.id } })
            .catch(() => null),
        Prisma.portfolio
            .findFirst({
                where: { discordId: session.user.id },
                orderBy: [{ isPublic: "desc" }, { updatedAt: "desc" }],
                select: {
                    title: true,
                    bio: true,
                    tagline: true,
                    slug: true,
                    isPublic: true,
                    status: true,
                    reviewerId: true,
                    focusAreas: true,
                    availability: true,
                    rateCard: true,
                    primaryTools: true,
                    updatedAt: true,
                    links: {
                        orderBy: { order: "asc" },
                        select: { label: true, url: true },
                    },
                },
            })
            .catch(() => null),
        Prisma.classSession
            .findMany({
                where: {
                    status: { in: ["SCHEDULED", "LIVE"] },
                    OR: [
                        { hostId: session.user.id },
                        { coHostIds: { has: session.user.id } },
                    ],
                },
                orderBy: { startsAt: "asc" },
                take: 6,
                select: {
                    id: true,
                    title: true,
                    summary: true,
                    topic: true,
                    hostName: true,
                    startsAt: true,
                    endsAt: true,
                    durationMin: true,
                    locationKind: true,
                    locationRef: true,
                    status: true,
                },
            })
            .catch(() => []),
        Prisma.marketplaceBookmark.findMany({
            where: { userId: session.user.id },
            orderBy: { createdAt: "desc" },
            take: 4,
            select: { postId: true },
        }),
        fetchMarketplaceMatches(session.user.id).catch(() => []),
        getFamilyConfig().catch(() => null),
        getFamilySnapshot(session.user.id).catch(() => null),
    ]);
    const bookmarkIdSet = new Set(bookmarkRows.map((row) => row.postId));
    const hasFamily = Boolean(familySnapshot?.hasFamily);
    const familyIds = hasFamily
        ? [
              ...(familySnapshot?.parents ?? []).map((parent) => parent.id),
              ...(familySnapshot?.spouses ?? []),
              ...(familySnapshot?.children ?? []).map((child) => child.id),
          ]
        : [];

    const resolveFamilyUsers = async (ids: string[]) => {
        const client = container.client;
        const uniqueIds = Array.from(new Set(ids));
        const entries: Array<
            readonly [string, { name: string; avatarUrl: string | null }]
        > = await Promise.all(
            uniqueIds.map(async (id) => {
                try {
                    const user =
                        client.users.cache.get(id) ??
                        (await client.users.fetch(id));
                    if (user) {
                        return [
                            id,
                            {
                                name: user.globalName ?? user.username,
                                avatarUrl: user.displayAvatarURL({ size: 64 }),
                            },
                        ] as const;
                    }
                } catch {
                    // ignore lookup failures
                }
                return [
                    id,
                    {
                        name: id,
                        avatarUrl: null,
                    },
                ] as const;
            })
        );
        return new Map(entries);
    };

    // Every entry has its own fallback, so an external outage (Roblox,
    // Discord lookups) cannot reject the batch or serialize the page.
    const [
        robloxAccount,
        experience,
        bookmarkPosts,
        marketplaceDashboard,
        nextAction,
        familyUserMap,
    ] = await Promise.all([
        profile?.robloxId
            ? import("@/services/ProfileService/Profiles/Manager")
                  .then(({ fetchRobloxUser }) =>
                      fetchRobloxUser(profile.robloxId)
                  )
                  .catch(() => null)
            : null,
        getExperienceSnapshot(session.user.id, { profile }).catch(() => null),
        bookmarkRows.length
            ? Promise.all(
                  bookmarkRows.map((row) =>
                      fetchMarketplacePostById(row.postId, bookmarkIdSet)
                  )
              )
            : Promise.resolve<Array<MarketplacePostView | null>>([]),
        getMarketplaceDashboardData(session.user.id, undefined, {
            profile,
        }).catch(() => null),
        getNextBestAction(session.user.id, { profile }).catch(() => null),
        hasFamily
            ? resolveFamilyUsers(familyIds)
            : new Map<string, { name: string; avatarUrl: string | null }>(),
    ]);
    const vinTokens =
        experience?.vinTokens ??
        (profile as { vinTokensBalance?: number })?.vinTokensBalance ??
        profile?.vinylsBalance ??
        0;
    const vinyls = experience?.vinyls ?? profile?.vinylsBalance ?? 0;
    const vinTokenLabel = formatNumber(vinTokens);
    const vinylsLabel = formatNumber(vinyls);
    const hypeUnlocked = experience?.hype?.unlocked ?? false;
    const hypeEnabled =
        Boolean(experience?.hype?.enabled) && Boolean(experience?.hype?.unlocked);
    const hypeCost = experience?.hype?.cost ?? HYPE_UNLOCK_COST;
    const premiumActive = Boolean((experience as any)?.premium?.active);
    const premiumExpiresAt =
        (experience as any)?.premium?.expiresAt ??
        (experience as any)?.premium?.premiumExpiresAt ??
        null;
    const resolvedBookmarks = bookmarkPosts.filter(
        (post): post is MarketplacePostView => Boolean(post)
    );
    const decorationInventory = experience?.decorations?.inventory ?? [];
    const activePortfolioDecoration =
        experience?.decorations?.activePortfolio ?? null;
    const activeMarketplaceDecoration =
        experience?.decorations?.activeMarketplace ?? null;
    const superuser = isSuperuser(session.user.id);
    const initialExperienceJson = experience
        ? JSON.stringify(experience).replace(/</g, "\\u003c")
        : "null";
    const catalogJson = JSON.stringify(DECORATION_CATALOG).replace(
        /</g,
        "\\u003c"
    );
    const hypeThemes = [
        { value: "simplistic", label: "Simplistic Style" },
        { value: "cmd-terminal", label: "CMD Terminal" },
        { value: "micro-grid", label: "Micro Grid" },
        { value: "galaxy", label: "Galaxy" },
        { value: "blueprint", label: "Blueprint" },
        { value: "holographic", label: "Holographic", premium: true },
        { value: "arcade", label: "Arcade", premium: true },
    ];
    const hypeThemeOptions = hypeThemes
        .map((theme) => {
            const disabled = theme.premium && !premiumActive;
            const label = theme.premium
                ? `${theme.label} - Premium`
                : theme.label;
            return `<option value="${escapeHtml(theme.value)}"${
                theme.premium ? ' data-premium="true"' : ""
            }${disabled ? " disabled" : ""}>${escapeHtml(label)}</option>`;
        })
        .join("");
    const ownedCards = decorationInventory
        .map((id) => DECORATION_CATALOG.find((pack) => pack.id === id))
        .filter((pack): pack is (typeof DECORATION_CATALOG)[number] => Boolean(pack));
    const decorationCards =
        ownedCards.length > 0
            ? ownedCards
                  .map((pack) => {
                      const portfolioActive = activePortfolioDecoration === pack.id;
                      const marketplaceActive = activeMarketplaceDecoration === pack.id;
                      const scopeLabel = pack.scopes
                          .map((scope) =>
                              scope === "portfolio" ? "Portfolio" : "Marketplace"
                          )
                          .join(" - ");
                      return `
            <div class="card decorated decoration-card" data-decoration-card data-id="${escapeHtml(
                pack.id
            )}" style="--decoration-accent:${escapeHtml(
                          pack.accent
                      )};--decoration-bg:${escapeHtml(pack.background)};">
                <div class="decoration-ribbon">
                    <span>${escapeHtml(pack.label)}</span>
                    <span class="status-pill" data-status="Approved">Owned</span>
                </div>
                <p>${escapeHtml(pack.description)}</p>
                <div class="decoration-pill">Scopes: ${escapeHtml(scopeLabel)}</div>
                <div class="decoration-actions profile-inline-actions">
                    <button class="vd-iconbtn vd-iconbtn--box${
                        portfolioActive ? " is-active" : ""
                    }" type="button" data-action="activate-decoration" data-scope="portfolio" data-id="${escapeHtml(
                          pack.id
                      )}" aria-pressed="${portfolioActive ? "true" : "false"}" aria-label="${
                          portfolioActive
                              ? "Applied to portfolio"
                              : "Apply to portfolio"
                      }" data-vd-tip="${
                          portfolioActive
                              ? "Applied to portfolio"
                              : "Apply to portfolio"
                      }">${STREAMLINE_ICONS.portfolios}</button>
                    <button class="vd-iconbtn vd-iconbtn--box${
                        marketplaceActive ? " is-active" : ""
                    }" type="button" data-action="activate-decoration" data-scope="marketplace" data-id="${escapeHtml(
                          pack.id
                      )}" aria-pressed="${marketplaceActive ? "true" : "false"}" aria-label="${
                          marketplaceActive
                              ? "Applied to marketplace"
                              : "Apply to marketplace"
                      }" data-vd-tip="${
                          marketplaceActive
                              ? "Applied to marketplace"
                              : "Apply to marketplace"
                      }">${STREAMLINE_ICONS.marketplace}</button>
                </div>
            </div>
        `;
                  })
                  .join("")
            : `<p class="subtle">No style overlays owned yet. Buy them from the VinTokens page, then return here to apply.</p>`;
    const familyEnabled = familyConfig?.moduleEnabled ?? true;

    const renderFamilyAvatar = (name: string, avatarUrl: string | null) => {
        if (avatarUrl) {
            return `<span class="family-avatar"><img src="${escapeHtml(
                avatarUrl
            )}" alt="" loading="lazy" /></span>`;
        }
        const initial = name.trim().slice(0, 1).toUpperCase() || "?";
        return `<span class="family-avatar">${escapeHtml(initial)}</span>`;
    };

    const renderFamilyChip = (
        id: string,
        meta?: string,
        options?: { tone?: "root" | "neutral" }
    ) => {
        const display = familyUserMap.get(id) ?? {
            name: id,
            avatarUrl: null,
        };
        return `
            <span class="family-chip${options?.tone ? ` ${options.tone}` : ""}">
                ${renderFamilyAvatar(display.name, display.avatarUrl)}
                <span class="family-chip-text">
                    <span class="family-chip-name">${escapeHtml(display.name)}</span>
                    ${
                        meta
                            ? `<span class="family-chip-meta">${escapeHtml(meta)}</span>`
                            : ""
                    }
                </span>
            </span>
        `;
    };

    const renderFamilyRow = (label: string, items: string[]) => `
        <div class="family-summary-row">
            <span class="family-summary-label">${escapeHtml(label)}</span>
            <div class="family-chip-container u-row-10-2">
                ${
                    items.length
                        ? items.join("")
                        : `<span class="empty-chip">None yet</span>`
                }
            </div>
        </div>
    `;

    const familySummary = hasFamily
        ? `
        <div class="family-summary">
            ${renderFamilyRow(
                "Child of",
                (familySnapshot?.parents ?? []).map((parent) =>
                    renderFamilyChip(
                        parent.id,
                        describeRelationType(parent.relationType)
                    )
                )
            )}
            ${renderFamilyRow(
                "Spouse of",
                (familySnapshot?.spouses ?? []).map((spouseId) =>
                    renderFamilyChip(spouseId)
                )
            )}
            ${renderFamilyRow(
                "Parent of",
                (familySnapshot?.children ?? []).map((child) =>
                    renderFamilyChip(
                        child.id,
                        `${describeRelationType(child.relationType)} ${describeChildLabel(
                            child.label
                        )}`
                    )
                )
            )}
        </div>
        `
        : "";

    const familyTreeImage = hasFamily
        ? `
        <div class="family-tree-image-wrap">
            <img class="family-tree-image" src="/api/family/tree?mode=summary" alt="Family tree" loading="lazy" />
        </div>
        `
        : "";

    const familyPanel = hasFamily
        ? `
        <article class="panel family-panel" id="family-panel" style="${
            familyEnabled ? "" : "display:none;"
        }">
            <h2>Family tree</h2>
            <p class="subtle">For fun only. Polygamy and adoptive branches are supported.</p>
            ${familySummary}
            ${familyTreeImage}
        </article>
        `
        : "";

    const renderBookmarkPreview = (post: MarketplacePostView) => {
        const tags = [
            post.categoryLabel
                ? `<span class="preview-chip marketplace-intent-chip">${escapeHtml(
                      post.categoryLabel
                  )}</span>`
                : "",
            post.category === "for-hire" && post.verification
                ? `<span class="preview-chip verification-chip ${escapeHtml(post.verification)}">${
                      post.verification === "verified" ? "Verified" : "Unverified"
                  }</span>`
                : "",
            post.roleLabel
                ? `<span class="preview-chip muted">${escapeHtml(post.roleLabel)}</span>`
                : "",
        ]
            .filter(Boolean)
            .join("");
        const actionLabel = post.category === "for-hire" ? "Hire" : "Apply";

        return `
            <article class="card marketplace-card">
                <div class="marketplace-card-top">
                    <div class="marketplace-card-title">
                        <span class="marketplace-card-eyebrow">${escapeHtml(
                            post.headline || post.intentLabel || "Listing"
                        )}</span>
                        <h3>${escapeHtml(post.title)}</h3>
                        <p class="marketplace-card-meta">${escapeHtml(post.author.tag)}</p>
                    </div>
                </div>
                <div class="marketplace-card-body">
                    <div class="marketplace-card-summary markdown-body">${renderUserMarkdown(
                        post.description || post.shortDescription
                    )}</div>
                    ${tags ? `<div class="preview-chip-row marketplace-card-tags">${tags}</div>` : ""}
                </div>
                <div class="marketplace-card-footer">
                    <div class="marketplace-card-actions">
                        <a class="apply-button" href="/marketplace?post=${escapeHtml(
                            post.id
                        )}&apply=1">${escapeHtml(actionLabel)}</a>
                        <a class="vd-iconbtn vd-iconbtn--box" href="/marketplace?post=${escapeHtml(
                            post.id
                        )}" aria-label="Open listing" data-vd-tip="Open listing">${UI_ICONS.external}</a>
                    </div>
                </div>
            </article>
        `;
    };

    const bookmarkPanel = renderSection({
        title: "Bookmarks",
        subtitle: "Saved marketplace listings you want to revisit.",
        tone: "surface",
        body: `
            <div class="vd-toolbar profile-toolbar-row">
                <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/bookmark" aria-label="View all bookmarks" data-vd-tip="View all bookmarks">${UI_ICONS.bookmark}</a>
                <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/marketplace" aria-label="Browse marketplace" data-vd-tip="Browse marketplace">${STREAMLINE_ICONS.marketplace}</a>
            </div>
            ${
                resolvedBookmarks.length
                    ? `<div class="card-grid">${resolvedBookmarks
                          .map(renderBookmarkPreview)
                          .join("")}</div>`
                    : `<p class="subtle">${
                          premiumActive
                              ? "No bookmarks yet. Save listings from the marketplace to view them here."
                              : "Saving listings needs Premium. Browse the marketplace to find listings first."
                      }</p>`
            }
        `,
    });

    const postStudioCards =
        marketplaceDashboard?.posts.length
            ? marketplaceDashboard.posts
                  .map((post) => {
                      const overallStatus =
                          post.overallStatus ?? resolveMarketplaceStatus(post.status);
                      const chips = [
                          overallStatus
                              ? `<span class="status-pill" data-status="${escapeHtml(
                                    overallStatus
                                )}">${escapeHtml(overallStatus)}</span>`
                              : "",
                          post.category
                              ? `<span class="preview-chip marketplace-intent-chip">${escapeHtml(
                                    formatMarketplaceLabel(post.category)
                                )}</span>`
                              : "",
                          post.role
                              ? `<span class="preview-chip muted">${escapeHtml(
                                    formatMarketplaceLabel(post.role)
                                )}</span>`
                              : "",
                      ]
                          .filter(Boolean)
                          .join("");
                      return `
                        <article class="card marketplace-card">
                            <div class="marketplace-card-top">
                                <div class="marketplace-card-title">
                                    <span class="marketplace-card-eyebrow">Post Studio</span>
                                    <h3>${escapeHtml(post.title ?? "Untitled listing")}</h3>
                                    <p class="marketplace-card-meta">Status: ${escapeHtml(
                                        overallStatus
                                    )}</p>
                                </div>
                            </div>
                            <div class="marketplace-card-body">
                                ${chips ? `<div class="preview-chip-row marketplace-card-tags">${chips}</div>` : ""}
                            </div>
                            <div class="marketplace-card-footer">
                                <div class="marketplace-card-actions">
                                    <a class="apply-button" href="/marketplace?post=${escapeHtml(
                                        post.id
                                    )}">Open listing</a>
                                    ${
                                        post.messageUrl
                                            ? `<a class="vd-iconbtn vd-iconbtn--box" href="${escapeHtml(
                                                  post.messageUrl
                                              )}" target="_blank" rel="noopener" aria-label="Open in Discord" data-vd-tip="Open in Discord">${UI_ICONS.external}</a>`
                                            : ""
                                    }
                                </div>
                            </div>
                        </article>
                    `;
                  })
                  .join("")
            : `<p class="subtle">You do not have active marketplace posts yet. Create one to pin it into Focus Mode.</p>`;

    const postStudioPanel = renderSection({
        id: "marketplace-post-studio",
        title: "Post Studio",
        subtitle: "Manage your live marketplace presence and jump back into saved work.",
        tone: "surface",
        body: `
            <div class="vd-toolbar profile-toolbar-row">
                <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/marketplace/create" aria-label="Create listing" data-vd-tip="Create listing">${UI_ICONS.plus}</a>
                <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/bookmark" aria-label="Open bookmarks" data-vd-tip="Open bookmarks">${UI_ICONS.bookmark}</a>
                <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/marketplace" aria-label="Browse marketplace" data-vd-tip="Browse marketplace">${STREAMLINE_ICONS.marketplace}</a>
            </div>
            ${
                marketplaceDashboard?.draft
                    ? `<p class="subtle">You have a saved draft. <a href="/marketplace/create">Finish and publish it</a>.</p>`
                    : ""
            }
            <div class="card-grid">${postStudioCards}</div>
        `,
    });

    const displayName = session.user.globalName || session.user.username;
    const alias = `@${session.user.username}`;
    // Profile identity is its own surface, description, headline, avatar, and
    // banner are stored on UserProfile and edited here, never derived from the
    // portfolio. The Discord avatar remains the default until one is set.
    const customAvatarUrl =
        (profile as { profileAvatarUrl?: string | null } | null)
            ?.profileAvatarUrl ?? null;
    const avatarUrl = customAvatarUrl || sessionUser?.avatarUrl;
    const profileInitial = displayName.trim().slice(0, 1).toUpperCase() || "V";
    const profileDescription =
        (profile as { profileAboutText?: string | null } | null)
            ?.profileAboutText?.trim() ||
        "No description yet. Use Edit profile info to add one.";
    const profileHeadline =
        (profile as { profileHeadline?: string | null } | null)
            ?.profileHeadline?.trim() || "VinDevs member";
    const portfolioLinks = primaryPortfolio?.links ?? [];
    // The pill must carry the portfolio's real state. It previously hardcoded
    // data-status="Approved", so a pending or rejected portfolio still rendered
    // in the approved colour.
    const portfolioStatusLabel = primaryPortfolio
        ? resolveMarketplaceStatus(primaryPortfolio.status, {
              reviewerId: primaryPortfolio.reviewerId,
          })
        : "";
    const connectedAccounts =
        profile &&
        typeof (profile as { connectedAccounts?: unknown }).connectedAccounts === "object" &&
        (profile as { connectedAccounts?: unknown }).connectedAccounts
            ? ((profile as { connectedAccounts?: Record<string, { url?: string; label?: string }> })
                  .connectedAccounts ?? {})
            : {};
    const googleLink = detectPortfolioLink(portfolioLinks, [
        "google.com",
        "drive.google.com",
        "docs.google.com",
    ]);
    const robloxAccountName =
        (robloxAccount as any)?.displayName ||
        (robloxAccount as any)?.username ||
        (robloxAccount as any)?.name ||
        (profile?.robloxId ? `Roblox ${profile.robloxId}` : "Not connected");
    const storedGithub = connectedAccounts.github;
    const storedGoogle = connectedAccounts.google;
    // Google sign-in stores the verified email as the account label. The Account
    // panel used to hardcode "Not provided", contradicting the Linked accounts
    // panel two sections above it.
    const verifiedEmail =
        typeof storedGoogle?.label === "string" && storedGoogle.label.includes("@")
            ? storedGoogle.label
            : "";
    const storedRoblox = connectedAccounts.roblox;
    const githubQueryStatus = typeof req.query.github === "string" ? req.query.github : "";
    const githubStatusMarkup =
        githubQueryStatus === "linked"
            ? `<p class="form-status" data-tone="success">GitHub account connected.</p>`
            : githubQueryStatus
              ? `<p class="form-status" data-tone="error">GitHub sign-in could not be completed.</p>`
              : "";
    const googleQueryStatus = typeof req.query.google === "string" ? req.query.google : "";
    const googleStatusMarkup =
        googleQueryStatus === "linked"
            ? `<p class="form-status" data-tone="success">Google account connected.</p>`
            : googleQueryStatus
              ? `<p class="form-status" data-tone="error">Google sign-in could not be completed.</p>`
              : "";
    const bannerUrl =
        (profile as { profileBannerUrl?: string | null } | null)?.profileBannerUrl ??
        null;
    const profileTags = [
        ...(primaryPortfolio?.focusAreas ?? []),
        ...(primaryPortfolio?.primaryTools ?? []),
    ].slice(0, 6);
    const profileTagMarkup = profileTags.length
        ? profileTags
              .map((tag) => `<span class="profile-chip">${escapeHtml(tag)}</span>`)
              .join("")
        : `<span class="profile-chip muted">No public skills yet</span>`;
    const staffIdentityLabels = departments
        .slice(0, MAX_IDENTITY_CHIPS)
        .map((d) => `${d.department} (${d.rank ?? "Staff"})`);
    const staffIdentityChips = staffIdentityLabels.length
        ? staffIdentityLabels
              .map(
                  (label) =>
                      `<span class="profile-chip">${escapeHtml(label)}</span>`
              )
              .join("")
        : `<span class="profile-chip muted">Community member</span>`;
    // Plain-text form of the same list, for the avatar caption. Built from the
    // source labels rather than by regex-stripping the rendered chips: that
    // path escaped once into HTML and then escaped the result again, so "R&D"
    // surfaced as "R&amp;D" and a truncation could sever an entity mid-run.
    const staffIdentitySummary =
        truncateProfileText(
            staffIdentityLabels.join(", "),
            MAX_IDENTITY_SUMMARY_CHARS
        ) || "Community member";
    const renderLinkedAccount = (account: {
        label: string;
        value: string;
        connected: boolean;
        href?: string | null;
        icon: string;
    }) => {
        const body = `
            <span class="linked-account__icon" aria-hidden="true">${account.icon}</span>
            <span class="linked-account__body">
                <strong>${escapeHtml(account.label)}</strong>
                <span>${escapeHtml(account.value)}</span>
            </span>
            <span class="linked-account__state ${
                account.connected ? "is-connected" : ""
            }">${account.connected ? "Connected" : "Not connected"}</span>
        `;
        if (!account.href) {
            return `<div class="linked-account">${body}</div>`;
        }
        const external = /^https?:\/\//i.test(account.href);
        return `<a class="linked-account" href="${escapeHtml(account.href)}"${
            external ? ' target="_blank" rel="noopener"' : ""
        }>${body}</a>`;
    };
    const linkedAccounts = [
        renderLinkedAccount({
            label: "Discord",
            value: `${displayName} (${session.user.id})`,
            connected: true,
            href: `https://discord.com/users/${session.user.id}`,
            icon: BRAND_LOGOS.discord,
        }),
        renderLinkedAccount({
            label: "Roblox",
            value: storedRoblox?.label || robloxAccountName,
            connected: Boolean(profile?.robloxId),
            href: profile?.robloxId
                ? `https://www.roblox.com/users/${encodeURIComponent(
                      profile.robloxId
                  )}/profile`
                : "/verify",
            icon: BRAND_LOGOS.roblox,
        }),
        renderLinkedAccount({
            label: "GitHub",
            value:
                storedGithub?.label ||
                (storedGithub as { username?: string } | undefined)?.username ||
                "Connect with GitHub sign-in",
            connected: Boolean(storedGithub?.url),
            href: storedGithub?.url ?? "/profile/github/start",
            icon: BRAND_LOGOS.github,
        }),
        renderLinkedAccount({
            label: "Google",
            value:
                storedGoogle?.label ||
                googleLink?.label ||
                googleLink?.url ||
                "Connect with Google sign-in",
            connected: Boolean(storedGoogle?.url || googleLink),
            href: storedGoogle?.url ?? googleLink?.url ?? null,
            icon: BRAND_LOGOS.google,
        }),
    ].join("");
    const socialStatsMarkup = `
        <div class="profile-stat-strip">
            <div>
                <strong id="stat-vintokens">${vinTokenLabel}</strong>
                <span>VinTokens</span>
            </div>
            <div>
                <strong id="stat-vinyls">${vinylsLabel}</strong>
                <span>Vinyls</span>
            </div>
            <div>
                <strong>${formatNumber(marketplaceDashboard?.posts.length ?? 0)}</strong>
                <span>Marketplace posts</span>
            </div>
            <div>
                <strong id="stat-hype-status">${
                    hypeEnabled ? "On" : hypeUnlocked ? "Off" : "Locked"
                }</strong>
                <span>${escapeHtml(HYPE_MODE_NAME)}</span>
            </div>
        </div>
    `;
    const registeredClassCards = registeredClassRows.length
        ? registeredClassRows
              .map(
                  (classRecord) => `
                    <article class="profile-work-card">
                        <div class="profile-work-card__top">
                            <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.admissions}</span>
                            <span class="status-pill" data-status="${
                                classRecord.status === "LIVE" ? "Approved" : "Pending"
                            }">${escapeHtml(classRecord.status === "LIVE" ? "Live now" : "Scheduled")}</span>
                        </div>
                        <span class="profile-work-card__eyebrow">${escapeHtml(
                            classRecord.topic ?? "Class"
                        )}</span>
                        <h3>${escapeHtml(classRecord.title)}</h3>
                        <p>${escapeHtml(
                            classRecord.summary ||
                                "Class details will appear here as the host updates the schedule."
                        )}</p>
                        <div class="profile-work-card__meta">
                            <span>${escapeHtml(formatProfileDateTime(classRecord.startsAt))}</span>
                            <span>${escapeHtml(
                                classRecord.durationMin
                                    ? `${classRecord.durationMin} min`
                                    : classRecord.locationKind
                            )}</span>
                        </div>
                    </article>
                `
              )
              .join("")
        : `<div class="profile-empty-state">
            <strong>No registered classes</strong>
            <p>You are not hosting or co-hosting any classes. Scheduled and live sessions appear here once you are added as a host.</p>
            <a class="ghost-button" href="/classes">Browse class schedule</a>
        </div>`;
    const matchingOpportunitiesPanel = marketplaceMatches.length
        ? `<section class="profile-panel-block">
            <div class="profile-section-heading">
                <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.marketplace}</span>
                <div>
                    <h2>Matching opportunities</h2>
                    <p>Hiring posts that match your verified roles.</p>
                </div>
            </div>
            <div class="profile-card-grid">
                ${marketplaceMatches
                    .slice(0, 3)
                    .map(
                        (match) => `
                        <article class="profile-work-card">
                            <span class="profile-work-card__eyebrow">${escapeHtml(match.roleLabel)}</span>
                            <h3>${escapeHtml(match.title)}</h3>
                            <p>${escapeHtml(truncateProfileText(match.summary, 130))}</p>
                            <div class="profile-work-card__meta">
                                <span>${escapeHtml(match.payment || "Payment on request")}</span>
                                <span>${escapeHtml(`${match.signals.views} views`)}</span>
                            </div>
                            <div class="profile-work-card__actions">
                                <button class="vd-iconbtn vd-iconbtn--box" type="button" data-match-response="YES" data-post-id="${escapeHtml(match.id)}" aria-label="Interested" data-vd-tip="Interested">${STREAMLINE_ICONS.check}</button>
                                <button class="vd-iconbtn vd-iconbtn--box" type="button" data-match-response="NO" data-post-id="${escapeHtml(match.id)}" aria-label="Not interested" data-vd-tip="Not interested">${UI_ICONS.close}</button>
                                <button class="vd-iconbtn vd-iconbtn--box" type="button" data-match-response="HIDE" data-post-id="${escapeHtml(match.id)}" aria-label="Hide match" data-vd-tip="Hide match">${UI_ICONS.archive}</button>
                            </div>
                        </article>`
                    )
                    .join("")}
            </div>
        </section>`
        : "";
    const superuserPanel = superuser
        ? `
        <section class="profile-panel-block">
            <div class="profile-section-heading">
                <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.currency}</span>
                <div>
                    <h2>VinTokens admin</h2>
                    <p>Superuser control to add or remove VinTokens from any account.</p>
                </div>
            </div>
            <form id="vintoken-admin-form" class="builder-form profile-admin-form">
                <div class="form-field">
                    <label for="admin-target">Discord ID</label>
                    <input type="text" id="admin-target" name="targetUserId" placeholder="User ID" required />
                </div>
                <div class="form-field">
                    <label for="admin-amount">Amount</label>
                    <input type="number" id="admin-amount" name="amount" min="1" placeholder="100" required />
                </div>
                <div class="form-field">
                    <label for="admin-direction">Action</label>
                    <select id="admin-direction" name="direction" data-select-panel>
                        <option value="add">Add</option>
                        <option value="remove">Remove</option>
                    </select>
                </div>
                <button type="submit" class="apply-button">Update VinTokens</button>
            </form>
            <p class="form-status" id="admin-status" role="status" aria-live="polite" hidden></p>
        </section>`
        : "";

    const profileContent = `
        <section class="social-profile">
            <div class="social-profile__cover${bannerUrl ? " has-image" : ""}" style="${
                bannerUrl ? `--profile-banner:${escapeHtml(cssUrlValue(bannerUrl))};` : ""
            }"></div>
            <section class="social-profile__identity">
                <div class="social-profile__identity-card">
                    <input type="file" data-banner-file accept="image/png,image/jpeg,image/webp,image/gif" hidden />
                    <div class="social-profile__avatar" data-premium="${premiumActive}">
                        <span class="social-profile__avatar-media">${
                            avatarUrl
                                ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(displayName)}" loading="eager" />`
                                : escapeHtml(profileInitial)
                        }</span>
                        <span class="profile-presence-dot" role="img" aria-label="${premiumActive ? "Premium active" : "Standard profile"}"></span>
                        <span class="social-profile__avatar-copy">
                            <strong>${escapeHtml(displayName)}</strong>
                            <span>${escapeHtml(staffIdentitySummary)}</span>
                        </span>
                    </div>
                    <div class="social-profile__name">
                        <div class="social-profile__alias">
                            <span>${escapeHtml(alias)}</span>
                            <span class="profile-plan-chip"${
                                premiumActive ? ' data-plan="premium"' : ""
                            }>${premiumActive ? "Premium" : "Standard"}</span>
                            ${
                                portfolioStatusLabel
                                    ? `<span class="status-pill" data-status="${escapeHtml(
                                          portfolioStatusLabel
                                      )}">${escapeHtml(portfolioStatusLabel)}</span>`
                                    : ""
                            }
                        </div>
                        <h1>${escapeHtml(displayName)}</h1>
                        <p>${escapeHtml(profileHeadline)}</p>
                        <div class="social-profile__banner-tools" aria-label="Profile appearance controls">
                            <button class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" type="button" data-banner-upload aria-label="Upload banner" data-vd-tip="Upload banner">${PROFILE_ICONS.upload}</button>
                            <button class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" type="button" data-banner-change aria-expanded="false" aria-label="Banner from link or clipboard" data-vd-tip="Banner from link or clipboard">${PROFILE_ICONS.link}</button>
                            <button class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" type="button" data-avatar-change aria-expanded="false" aria-label="Change picture" data-vd-tip="Change picture">${PROFILE_ICONS.image}</button>
                        </div>
                        <p class="social-profile__banner-status" data-banner-status role="status" aria-live="polite" hidden></p>
                        <div class="banner-picker" data-banner-picker>
                            <div class="banner-picker__actions">
                                <button class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" type="button" data-banner-clipboard aria-label="Paste image from clipboard" data-vd-tip="Paste image from clipboard">${PROFILE_ICONS.clipboard}</button>
                            </div>
                            <div class="banner-picker__link">
                                <input type="url" data-banner-url aria-label="Banner image link" placeholder="https://example.com/banner.png" />
                                <button class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" type="button" data-banner-link aria-label="Use link" data-vd-tip="Use link">${STREAMLINE_ICONS.check}</button>
                            </div>
                            <p class="banner-picker__hint">Supported: PNG, JPG, WebP, or GIF up to 12 MB.</p>
                        </div>
                        <div class="banner-picker" data-avatar-picker>
                            <input type="file" data-avatar-file accept="image/png,image/jpeg,image/webp,image/gif" hidden />
                            <div class="banner-picker__actions">
                                <button class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" type="button" data-avatar-upload aria-label="Upload picture" data-vd-tip="Upload picture">${PROFILE_ICONS.upload}</button>
                                <button class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" type="button" data-avatar-clear aria-label="Reset to Discord avatar" data-vd-tip="Reset to Discord avatar">${UI_ICONS.refresh}</button>
                            </div>
                            <div class="banner-picker__link">
                                <input type="url" data-avatar-url aria-label="Profile picture link" placeholder="https://example.com/avatar.png" />
                                <button class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" type="button" data-avatar-link aria-label="Use link" data-vd-tip="Use link">${STREAMLINE_ICONS.check}</button>
                            </div>
                            <p class="banner-picker__hint">Your profile picture is separate from Discord and your portfolio. PNG, JPG, WebP, or GIF.</p>
                        </div>
                    </div>
                </div>
            </section>
            ${socialStatsMarkup}
            <section class="profile-tab-panel is-active" aria-labelledby="profile-nav-about" data-profile-panel="about">
                <div class="profile-panel-grid">
                    <section class="profile-panel-block">
                        <div class="profile-section-heading">
                            <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.role}</span>
                            <div>
                                <h2>About</h2>
                                <p>Your headline and description, separate from your portfolio.</p>
                            </div>
                            <button class="vd-iconbtn vd-iconbtn--box" type="button" data-identity-edit aria-label="Edit profile info" data-vd-tip="Edit profile info">${UI_ICONS.edit}</button>
                        </div>
                        <div data-identity-display>
                            <div class="profile-about-body markdown-body">${renderUserMarkdown(
                                profileDescription,
                                "No description yet. Use Edit profile info to add one.",
                            )}</div>
                        </div>
                        <form class="profile-identity-form" data-identity-form hidden>
                            <label class="profile-identity-field">
                                <span>Headline</span>
                                <input name="headline" maxlength="120" value="${escapeHtml(
                                    profileHeadline === "VinDevs member" ? "" : profileHeadline,
                                )}" placeholder="e.g. UI designer for polished Roblox experiences" />
                            </label>
                            <label class="profile-identity-field">
                                <span>Description</span>
                                <textarea name="about" rows="6" maxlength="2000" placeholder="Tell people who you are and what you build. Markdown supported.">${escapeHtml(
                                    (profile as { profileAboutText?: string | null } | null)
                                        ?.profileAboutText ?? "",
                                )}</textarea>
                            </label>
                            <div class="profile-identity-actions">
                                <button class="apply-button" type="submit">Save</button>
                                <button class="ghost-button" type="button" data-identity-cancel>Cancel</button>
                            </div>
                            <p class="form-status" data-identity-status role="status" aria-live="polite" hidden></p>
                        </form>
                        <div class="profile-chip-row">${profileTagMarkup}</div>
                        <div class="profile-chip-row">${staffIdentityChips}</div>
                    </section>
                    <section class="profile-panel-block">
                        <div class="profile-section-heading">
                            <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.category}</span>
                            <div>
                                <h2>Linked accounts</h2>
                                <p>Public identity links used for marketplace trust.</p>
                            </div>
                        </div>
                        <div class="linked-account-grid">${linkedAccounts}</div>
                        <div class="profile-oauth-actions">
                            <a class="profile-oauth-connect" href="/profile/github/start">
                                ${BRAND_LOGOS.github}
                                <span>${storedGithub?.url ? "Reconnect GitHub" : "Continue with GitHub"}</span>
                            </a>
                            ${
                                storedGithub?.url
                                    ? `<button class="profile-oauth-connect" type="button" data-disconnect-provider="github" data-provider-label="GitHub"><span>Disconnect GitHub</span></button>`
                                    : ""
                            }
                            <p class="profile-oauth-hint">GitHub uses OAuth verification. We store the verified profile identity, not a pasted URL.</p>
                            ${githubStatusMarkup}
                            <a class="profile-oauth-connect" href="/profile/google/start">
                                ${BRAND_LOGOS.google}
                                <span>${storedGoogle?.url ? "Reconnect Google" : "Continue with Google"}</span>
                            </a>
                            ${
                                storedGoogle?.url
                                    ? `<button class="profile-oauth-connect" type="button" data-disconnect-provider="google" data-provider-label="Google"><span>Disconnect Google</span></button>`
                                    : ""
                            }
                            <p class="profile-oauth-hint">Google uses sign-in verification. We store the verified email, not a pasted URL.</p>
                            ${googleStatusMarkup}
                            <p class="form-status" data-linked-status role="status" aria-live="polite" hidden></p>
                        </div>
                    </section>
                </div>
                ${
                    nextAction
                        ? `<section class="profile-panel-block">
                            <div class="profile-section-heading">
                                <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.portfolios}</span>
                                <div>
                                    <h2>${escapeHtml(nextAction.title)}</h2>
                                    <p>${escapeHtml(nextAction.body)}</p>
                                </div>
                            </div>
                            <a class="apply-button" href="${escapeHtml(nextAction.href)}">${escapeHtml(nextAction.ctaLabel)}</a>
                        </section>`
                        : ""
                }
                ${familyPanel}
            </section>
            <section class="profile-tab-panel" aria-labelledby="profile-nav-inventory" data-profile-panel="inventory" hidden>
                <section class="profile-panel-block">
                    <div class="profile-section-heading">
                        <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.inventory}</span>
                        <div>
                            <h2>Assets</h2>
                            <p>Browse the asset marketplace, sell an asset, or review your asset transactions.</p>
                        </div>
                    </div>
                    <div class="vd-toolbar">
                        <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/marketplace/assets" aria-label="Browse assets" data-vd-tip="Browse assets">${STREAMLINE_ICONS.search}</a>
                        <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/marketplace/assets?sort=popular" aria-label="Popular assets" data-vd-tip="Popular assets">${UI_ICONS.star}</a>
                        <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/marketplace/assets/create" aria-label="Sell an asset" data-vd-tip="Sell an asset">${UI_ICONS.tag}</a>
                        <a class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" href="/profile/transactions" aria-label="Asset transactions" data-vd-tip="Asset transactions">${UI_ICONS.dollar}</a>
                    </div>
                </section>
                <section class="profile-panel-block">
                    <div class="profile-section-heading">
                        <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.currency}</span>
                        <div>
                            <h2>${escapeHtml(HYPE_MODE_NAME)}</h2>
                            <p>${escapeHtml(HYPE_WIFI_WARNING)}</p>
                        </div>
                    </div>
                    <p class="profile-panel-note">
                        Pick a theme pack, animated background, and motion. Accent color and the Holographic and Arcade packs need an active Premium subscription.
                    </p>
                    <div class="profile-inline-actions">
                        <button class="apply-button" type="button" data-appearance-open>
                            Customize appearance
                        </button>
                        <span class="subtle" id="hype-summary">${
                            hypeUnlocked
                                ? hypeEnabled
                                    ? "Theme Mode is on."
                                    : "Theme Mode is unlocked but turned off."
                                : `Locked, unlock for ${hypeCost} VinTokens.`
                        }</span>
                    </div>
                </section>
                <section class="profile-panel-block">
                    <div class="profile-section-heading">
                        <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.marketplace}</span>
                        <div>
                            <h2>Style overlays</h2>
                            <p>Overlays you own, and where each one can be applied.</p>
                        </div>
                    </div>
                    <div class="profile-card-grid">${decorationCards}</div>
                    <p class="form-status" id="decorations-status" role="status" aria-live="polite" hidden></p>
                </section>
            </section>
            <section class="profile-tab-panel" aria-labelledby="profile-nav-classes" data-profile-panel="classes" hidden>
                <section class="profile-panel-block">
                    <div class="profile-section-heading">
                        <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.admissions}</span>
                        <div>
                            <h2>Classes you host</h2>
                            <p>Scheduled and live sessions where you are the host or a co-host.</p>
                        </div>
                    </div>
                    <div class="profile-card-grid">${registeredClassCards}</div>
                </section>
            </section>
            <section class="profile-tab-panel" aria-labelledby="profile-nav-marketplace" data-profile-panel="marketplace" hidden>
                ${matchingOpportunitiesPanel}
                ${bookmarkPanel}
                ${postStudioPanel}
            </section>
            <section class="profile-tab-panel" aria-labelledby="profile-nav-account" data-profile-panel="account" hidden>
                <section class="profile-panel-block">
                    <div class="profile-section-heading">
                        <span class="card-icon" aria-hidden="true">${STREAMLINE_ICONS.settings}</span>
                        <div>
                            <h2>Account</h2>
                            <p>Your account IDs and when your portfolio was last updated.</p>
                        </div>
                    </div>
                    <div class="profile-detail-list">
                        <div><span>Discord ID</span><strong>${escapeHtml(session.user.id)}</strong></div>
                        <div><span>Alias</span><strong>${escapeHtml(alias)}</strong></div>
                        <div><span>Roblox ID</span><strong>${escapeHtml(profile?.robloxId ?? "Not connected")}</strong></div>
                        <div><span>Portfolio updated</span><strong>${escapeHtml(formatProfileDate(primaryPortfolio?.updatedAt))}</strong></div>
                        <div><span>Email</span><strong>${escapeHtml(
                            verifiedEmail || "No email. Connect Google to add one."
                        )}</strong></div>
                    </div>
                </section>
                ${superuserPanel}
            </section>
        </section>
        <script type="application/json" id="experience-catalog">${catalogJson}</script>
        <script type="application/json" id="experience-initial">${initialExperienceJson}</script>
        <script>
            (() => {
                const sectionLinks = Array.from(document.querySelectorAll("[data-profile-tab]"));
                const tabPanels = Array.from(document.querySelectorAll("[data-profile-panel]"));
                // Tone is expressed as a data attribute so the colours stay in
                // profile.css with the rest of the palette, and visibility uses
                // [hidden] rather than an inline display style.
                const setInlineStatus = (node, message, tone = "info") => {
                    if (!node) return;
                    node.textContent = message || "";
                    node.hidden = !message;
                    node.setAttribute("data-tone", tone);
                };
                // Validates against the same limit the hint copy promises, so an
                // oversized file is rejected here instead of being uploaded in
                // full and refused by the server.
                const MAX_IMAGE_BYTES = ${MAX_IMAGE_UPLOAD_BYTES};
                const describeImageProblem = (file) => {
                    if (!file) return "Choose an image first.";
                    if (!/^image\\/(png|jpe?g|webp|gif)$/i.test(file.type || "")) {
                        return "Use a PNG, JPG, WebP, or GIF image.";
                    }
                    if (file.size > MAX_IMAGE_BYTES) {
                        const mb = Math.round(MAX_IMAGE_BYTES / (1024 * 1024));
                        return "That image is " + (file.size / (1024 * 1024)).toFixed(1) + " MB. The limit is " + mb + " MB.";
                    }
                    return null;
                };
                // Loading state for any control that fires a request: disabled,
                // aria-busy for assistive tech, and a label that says what is
                // happening. Restores the original label on the way out.
                const setBusy = (node, busy, busyLabel) => {
                    if (!node) return;
                    if (busy) {
                        if (node.dataset.idleLabel === undefined) {
                            node.dataset.idleLabel = node.textContent || "";
                        }
                        node.disabled = true;
                        node.setAttribute("aria-busy", "true");
                        if (busyLabel) node.textContent = busyLabel;
                        return;
                    }
                    node.disabled = false;
                    node.removeAttribute("aria-busy");
                    if (node.dataset.idleLabel !== undefined) {
                        node.textContent = node.dataset.idleLabel;
                        delete node.dataset.idleLabel;
                    }
                };
                const isLikelyImageUrl = (value) => {
                    try {
                        const parsed = new URL(value);
                        return parsed.protocol === "http:" || parsed.protocol === "https:";
                    } catch {
                        return false;
                    }
                };
                document.querySelectorAll("[data-disconnect-provider]").forEach((button) => {
                    const status = button
                        .closest(".linked-account, .profile-panel-block")
                        ?.querySelector("[data-linked-status]");
                    button.addEventListener("click", async () => {
                        const provider = button.getAttribute("data-disconnect-provider");
                        if (!provider || button.disabled) return;
                        // Use the display label, not the raw provider key, and state
                        // both consequences: sign-in and the marketplace identity link.
                        const label = button.getAttribute("data-provider-label") || provider;
                        const confirmed = await window.VinDialog.confirm({
                            title: "Disconnect " + label + "?",
                            body: "Your verified " + label + " identity is removed from your profile, so it no longer counts toward marketplace trust. You can reconnect it at any time.",
                            confirmLabel: "Disconnect " + label,
                            danger: true,
                        });
                        if (!confirmed) return;
                        const original = button.textContent;
                        button.disabled = true;
                        button.setAttribute("aria-busy", "true");
                        button.textContent = "Disconnecting...";
                        setInlineStatus(status, "");
                        try {
                            const response = await fetch("/api/profile/linked-accounts", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ provider, action: "unlink" }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success) {
                                throw new Error(payload?.error || "We could not disconnect " + label + ". It is still linked.");
                            }
                            window.location.reload();
                        } catch (error) {
                            // Restore the control. The failure belongs in the
                            // status region, not baked into the button's label.
                            button.disabled = false;
                            button.removeAttribute("aria-busy");
                            button.textContent = original || "Disconnect";
                            setInlineStatus(
                                status,
                                error?.message ||
                                    "We could not disconnect " + label + ". It is still linked.",
                                "error"
                            );
                        }
                    });
                });
                const syncProfileSection = () => {
                    const section = window.location.hash.slice(1);
                    const moved = {
                        workspace: "/workspaces",
                        organizations: "/organizations",
                        premium: "/profile/premium-management",
                    };
                    if (Object.hasOwn(moved, section)) {
                        window.location.replace(moved[section]);
                        return;
                    }
                    const selected = tabPanels.some((panel) => panel.dataset.profilePanel === section)
                        ? section
                        : "about";
                    sectionLinks.forEach((link) => {
                        const active = link.dataset.profileTab === selected;
                        link.classList.toggle("is-active", active);
                        if (active) link.setAttribute("aria-current", "location");
                        else link.removeAttribute("aria-current");
                    });
                    tabPanels.forEach((panel) => {
                        const active = panel.dataset.profilePanel === selected;
                        panel.classList.toggle("is-active", active);
                        panel.hidden = !active;
                    });
                    window.VinDevsSelectPanel?.refresh?.();
                };
                syncProfileSection();
                window.addEventListener("hashchange", syncProfileSection);

                const bannerPicker = document.querySelector("[data-banner-picker]");
                const bannerChangeButtons = Array.from(document.querySelectorAll("[data-banner-change]"));
                const bannerFileInput = document.querySelector("[data-banner-file]");
                const bannerUrlInput = document.querySelector("[data-banner-url]");
                const bannerStatus = document.querySelector("[data-banner-status]");
                const bannerCover = document.querySelector(".social-profile__cover");
                const cssUrl = (value) => 'url("' + String(value || "").replace(/["\\\\]/g, "\\\\$&") + '")';
                const applyBannerUrl = (url) => {
                    if (!bannerCover || !url) return;
                    bannerCover.classList.add("has-image");
                    bannerCover.style.setProperty("--profile-banner", cssUrl(url));
                };
                const setBannerStatus = (message, tone = "info") => {
                    setInlineStatus(bannerStatus, message, tone);
                };
                const updateBanner = async (action, bannerUrl) => {
                    setBannerStatus("Updating banner...", "info");
                    try {
                        const response = await fetch("/api/profile/banner", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action, bannerUrl }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "We could not update your banner. The current one is unchanged.");
                        }
                        applyBannerUrl(payload.bannerUrl);
                        setBannerStatus("Banner updated.", "success");
                        if (bannerPicker) bannerPicker.classList.remove("is-open");
                        bannerChangeButtons.forEach((button) => button.setAttribute("aria-expanded", "false"));
                    } catch (error) {
                        setBannerStatus(error?.message || "We could not update your banner. The current one is unchanged.", "error");
                    }
                };
                const uploadBannerFile = async (file) => {
                    if (!file) return;
                    const problem = describeImageProblem(file);
                    if (problem) {
                        setBannerStatus(problem, "error");
                        if (bannerFileInput) bannerFileInput.value = "";
                        return;
                    }
                    setBannerStatus("Uploading banner...", "info");
                    try {
                        const response = await fetch("/api/profile/banner?action=upload&filename=" + encodeURIComponent(file.name || "profile-banner.png"), {
                            method: "POST",
                            headers: {
                                "Content-Type": file.type || "image/png",
                                "X-Banner-Original-Name": file.name || "profile-banner.png",
                            },
                            body: file,
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "That banner did not upload. Your current banner is unchanged.");
                        }
                        applyBannerUrl(payload.bannerUrl);
                        setBannerStatus("Banner uploaded.", "success");
                        if (bannerPicker) bannerPicker.classList.remove("is-open");
                        bannerChangeButtons.forEach((button) => button.setAttribute("aria-expanded", "false"));
                    } catch (error) {
                        setBannerStatus(error?.message || "That banner did not upload. Your current banner is unchanged.", "error");
                    } finally {
                        if (bannerFileInput) bannerFileInput.value = "";
                    }
                };
                bannerChangeButtons.forEach((button) => {
                    button.addEventListener("click", () => {
                        const open = !bannerPicker?.classList.contains("is-open");
                        bannerPicker?.classList.toggle("is-open", open);
                        bannerChangeButtons.forEach((entry) => {
                            entry.setAttribute("aria-expanded", open ? "true" : "false");
                        });
                    });
                });
                document.querySelectorAll("[data-banner-upload]").forEach((button) => {
                    button.addEventListener("click", () => {
                        bannerFileInput?.click();
                    });
                });
                bannerFileInput?.addEventListener("change", () => {
                    const file = bannerFileInput.files && bannerFileInput.files[0];
                    if (file) uploadBannerFile(file);
                });
                document.querySelector("[data-banner-link]")?.addEventListener("click", () => {
                    const url = bannerUrlInput?.value?.trim();
                    if (!url) {
                        setBannerStatus("Paste an image link first.", "error");
                        return;
                    }
                    if (!isLikelyImageUrl(url)) {
                        setBannerStatus("Enter a link that starts with http:// or https://.", "error");
                        return;
                    }
                    updateBanner("set", url);
                });
                document.querySelector("[data-banner-clipboard]")?.addEventListener("click", async () => {
                    try {
                        if (!navigator.clipboard || typeof navigator.clipboard.read !== "function") {
                            throw new Error("This browser cannot read images from the clipboard. Upload the file or paste a link instead.");
                        }
                        setBannerStatus("Reading clipboard...", "info");
                        const items = await navigator.clipboard.read();
                        for (const item of items) {
                            const type = item.types.find((entry) => /^image\\/(png|jpe?g|webp|gif)$/i.test(entry));
                            if (!type) continue;
                            const blob = await item.getType(type);
                            const extension = type.includes("jpeg") || type.includes("jpg")
                                ? "jpg"
                                : type.split("/")[1] || "png";
                            const file = new File([blob], "clipboard-banner." + extension, { type });
                            await uploadBannerFile(file);
                            return;
                        }
                        throw new Error("No PNG, JPG, WebP, or GIF was on the clipboard. Copy an image, or paste a link instead.");
                    } catch (error) {
                        setBannerStatus(error?.message || "We could not read an image from your clipboard. Copy the image again, or use a link instead.", "error");
                    }
                });

                // --- Profile picture (separate from Discord + portfolio) ---
                const avatarPicker = document.querySelector("[data-avatar-picker]");
                const avatarFileInput = document.querySelector("[data-avatar-file]");
                const avatarUrlInput = document.querySelector("[data-avatar-url]");
                const avatarMedia = document.querySelector(".social-profile__avatar-media");
                const applyAvatarUrl = (url) => {
                    if (!avatarMedia || !url) return;
                    avatarMedia.innerHTML = '<img src="' + url.replace(/"/g, "&quot;") + '" alt="" loading="eager" />';
                };
                const saveAvatar = async (payloadInit) => {
                    setBannerStatus("Updating profile picture...", "info");
                    try {
                        const response = await fetch(payloadInit.url, payloadInit.init);
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "We could not update your profile picture. The current one is unchanged.");
                        }
                        applyAvatarUrl(payload.avatarUrl);
                        setBannerStatus("Profile picture updated.", "success");
                        avatarPicker?.classList.remove("is-open");
                    } catch (error) {
                        setBannerStatus(error?.message || "We could not update your profile picture. The current one is unchanged.", "error");
                    } finally {
                        if (avatarFileInput) avatarFileInput.value = "";
                    }
                };
                document.querySelector("[data-avatar-change]")?.addEventListener("click", (event) => {
                    const open = !avatarPicker?.classList.contains("is-open");
                    avatarPicker?.classList.toggle("is-open", open);
                    bannerPicker?.classList.remove("is-open");
                    event.currentTarget?.setAttribute("aria-expanded", open ? "true" : "false");
                });
                document.querySelector("[data-avatar-upload]")?.addEventListener("click", () => {
                    avatarFileInput?.click();
                });
                avatarFileInput?.addEventListener("change", () => {
                    const file = avatarFileInput.files && avatarFileInput.files[0];
                    if (!file) return;
                    const problem = describeImageProblem(file);
                    if (problem) {
                        setBannerStatus(problem, "error");
                        avatarFileInput.value = "";
                        return;
                    }
                    saveAvatar({
                        url: "/api/profile/avatar?action=upload&filename=" + encodeURIComponent(file.name || "profile-avatar.png"),
                        init: {
                            method: "POST",
                            headers: {
                                "Content-Type": file.type || "image/png",
                                "X-Banner-Original-Name": file.name || "profile-avatar.png",
                            },
                            body: file,
                        },
                    });
                });
                document.querySelector("[data-avatar-link]")?.addEventListener("click", () => {
                    const url = avatarUrlInput?.value?.trim();
                    if (!url) {
                        setBannerStatus("Paste an image link first.", "error");
                        return;
                    }
                    if (!isLikelyImageUrl(url)) {
                        setBannerStatus("Enter a link that starts with http:// or https://.", "error");
                        return;
                    }
                    saveAvatar({
                        url: "/api/profile/avatar",
                        init: {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ avatarUrl: url }),
                        },
                    });
                });
                document.querySelector("[data-avatar-clear]")?.addEventListener("click", async () => {
                    // Discards an uploaded picture, so state the consequence first.
                    const confirmed = await window.VinDialog.confirm({
                        title: "Use your Discord avatar?",
                        body: "The picture you uploaded is removed from your profile. You can upload a new one afterwards.",
                        confirmLabel: "Use Discord avatar",
                    });
                    if (!confirmed) return;
                    setBannerStatus("Restoring Discord avatar...", "info");
                    try {
                        const response = await fetch("/api/profile/avatar", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "clear" }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "We could not restore your Discord avatar. Your current picture is unchanged.");
                        }
                        setBannerStatus("Profile picture reset. Refreshing...", "success");
                        window.location.reload();
                    } catch (error) {
                        setBannerStatus(error?.message || "We could not restore your Discord avatar. Your current picture is unchanged.", "error");
                    }
                });

                // --- About / headline inline editor ---
                const identityForm = document.querySelector("[data-identity-form]");
                const identityDisplay = document.querySelector("[data-identity-display]");
                const identityStatus = document.querySelector("[data-identity-status]");
                const toggleIdentityForm = (open) => {
                    if (!identityForm || !identityDisplay) return;
                    identityForm.hidden = !open;
                    identityDisplay.style.display = open ? "none" : "";
                };
                document.querySelector("[data-identity-edit]")?.addEventListener("click", () => {
                    toggleIdentityForm(identityForm?.hidden !== false);
                });
                document.querySelector("[data-identity-cancel]")?.addEventListener("click", () => {
                    toggleIdentityForm(false);
                });
                identityForm?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    const submit = identityForm.querySelector("[type='submit']");
                    if (submit?.disabled) return;
                    const data = new FormData(identityForm);
                    // Disable while in flight: without this the form could be
                    // submitted repeatedly before the first response landed.
                    setBusy(submit, true, "Saving...");
                    setInlineStatus(identityStatus, "Saving...", "info");
                    try {
                        const response = await fetch("/api/profile/identity", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                                headline: String(data.get("headline") || ""),
                                about: String(data.get("about") || ""),
                            }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "We could not save your profile. Your text is still in the form.");
                        }
                        setInlineStatus(identityStatus, "Saved. Refreshing...", "success");
                        window.location.reload();
                    } catch (error) {
                        setBusy(submit, false);
                        setInlineStatus(identityStatus, error?.message || "We could not save your profile. Your text is still in the form.", "error");
                    }
                });
                const catalogEl = document.getElementById("experience-catalog");
                const initialEl = document.getElementById("experience-initial");
                const decoStatus = document.getElementById("decorations-status");
                const statVin = document.getElementById("stat-vintokens");
                const statVinyls = document.getElementById("stat-vinyls");
                const statHype = document.getElementById("stat-hype-status");
                const adminForm = document.getElementById("vintoken-admin-form");
                const adminStatus = document.getElementById("admin-status");
                const formatNumber = (value) => {
                    const num = typeof value === "number" ? value : Number(value || 0);
                    return Number.isFinite(num) ? num.toLocaleString("en-US") : "0";
                };
                const parseJsonSafe = (text) => {
                    try {
                        return text ? JSON.parse(text) : null;
                    } catch (error) {
                        return null;
                    }
                };
                const catalog = parseJsonSafe(catalogEl?.textContent) || [];
                const initialExperience = parseJsonSafe(initialEl?.textContent);
                let experience = initialExperience;
                const isPremium = () => Boolean(experience?.premium?.active);

                // Same behaviour as setInlineStatus, which is the single
                // implementation. Kept as an alias so the decoration handlers
                // below read naturally.
                const setStatus = setInlineStatus;

                const STYLE_FLAGS_KEY = "vindevs-style-flags";
                const BASE_THEMES = ["simplistic", "cmd-terminal", "micro-grid", "galaxy", "blueprint"];
                const PREMIUM_THEMES = ["holographic", "arcade"];
                const getAvailableThemes = () =>
                    isPremium() ? [...BASE_THEMES, ...PREMIUM_THEMES] : [...BASE_THEMES];
                const resolveTheme = (value) => {
                    const themes = getAvailableThemes();
                    return themes.includes(value) ? value : themes[0];
                };
                const readStyleFlags = () => {
                    try {
                        const parsed = JSON.parse(localStorage.getItem(STYLE_FLAGS_KEY) || "{}");
                        return parsed && typeof parsed === "object" ? parsed : {};
                    } catch (error) {
                        return {};
                    }
                };
                const persistStyleFlags = (patch) => {
                    const current = readStyleFlags();
                    const next = { ...current, ...patch };
                    try {
                        localStorage.setItem(STYLE_FLAGS_KEY, JSON.stringify(next));
                    } catch (error) {
                        // ignore storage errors
                    }
                    return next;
                };
                const THEME_ACCENT_DEFAULT = "#5fe3c5";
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
                const setThemeAccentVars = (hex, rgb) => {
                    [document.documentElement, document.body].forEach((node) => {
                        if (!node) return;
                        node.style.setProperty("--theme-accent", hex);
                        node.style.setProperty("--theme-accent-rgb", rgb);
                    });
                };
                const clearThemeAccentVars = () => {
                    [document.documentElement, document.body].forEach((node) => {
                        if (!node) return;
                        node.style.removeProperty("--theme-accent");
                        node.style.removeProperty("--theme-accent-rgb");
                    });
                };
                const applyThemeAccent = (accent, options = {}) => {
                    const { persist = true } = options;
                    const normalized = normalizeHex(accent) || THEME_ACCENT_DEFAULT;
                    if (!isPremium()) {
                        clearThemeAccentVars();
                        if (persist) persistStyleFlags({ themeAccent: normalized });
                        return normalized;
                    }
                    const rgb = hexToRgb(normalized);
                    if (rgb) {
                        setThemeAccentVars(normalized, rgb);
                    } else {
                        clearThemeAccentVars();
                    }
                    if (persist) persistStyleFlags({ themeAccent: normalized });
                    return normalized;
                };
                const applyTheme = (theme) => {
                    const resolved = resolveTheme(theme);
                    if (document.body) {
                        document.body.setAttribute("data-hype-theme", resolved);
                    }
                    persistStyleFlags({ hypeTheme: resolved });
                    return resolved;
                };
                let currentTheme = applyTheme(
                    resolveTheme(
                        document.body?.getAttribute("data-hype-theme") ||
                            readStyleFlags().hypeTheme ||
                            "simplistic"
                    )
                );
                applyThemeAccent(readStyleFlags().themeAccent, { persist: false });

                const refreshFromGlobal = () => {
                    if (window.VinDevsExperience) {
                        experience = window.VinDevsExperience;
                        applyExperience(window.VinDevsExperience);
                    }
                };

                const applyDecorationUi = (exp) => {
                    const inv = exp?.decorations?.inventory || [];
                    const activePortfolio = exp?.decorations?.activePortfolio || null;
                    const activeMarketplace = exp?.decorations?.activeMarketplace || null;
                    document.querySelectorAll("[data-decoration-card]").forEach((card) => {
                        const id = card.getAttribute("data-id") || "";
                        const owned = inv.includes(id);
                        const priceButton = card.querySelector("[data-action='purchase-decoration']");
                        if (priceButton) {
                            priceButton.disabled = owned;
                            const price = priceButton.getAttribute("data-price");
                            priceButton.textContent = owned ? "Owned" : "Buy for " + price + " VinTokens";
                        }
                        card.querySelectorAll("[data-action='activate-decoration']").forEach((btn) => {
                            const scope = btn.getAttribute("data-scope");
                            const activeId = scope === "portfolio" ? activePortfolio : activeMarketplace;
                            const isActive = activeId === id;
                            // Icon buttons: state lives in classes + tooltip text,
                            // never textContent (that would wipe the inline SVG).
                            btn.classList.toggle("active", Boolean(isActive));
                            btn.classList.toggle("is-active", Boolean(isActive));
                            btn.setAttribute("aria-pressed", isActive ? "true" : "false");
                            btn.disabled = !owned;
                            const scopeLabel = scope === "portfolio" ? "portfolio" : "marketplace";
                            const label = !owned
                                ? "Locked"
                                : isActive
                                    ? "Applied to " + scopeLabel
                                    : "Apply to " + scopeLabel;
                            btn.setAttribute("data-vd-tip", label);
                            btn.setAttribute("aria-label", label);
                        });
                    });
                };

                const applyExperience = (exp) => {
                    if (!exp) return;
                    experience = exp;
                    if (statVin) statVin.textContent = formatNumber(exp.vinTokens ?? 0);
                    if (statVinyls) statVinyls.textContent = formatNumber(exp.vinyls ?? 0);
                    const unlocked = Boolean(exp.hype?.unlocked);
                    const styleFlags = readStyleFlags();
                    const themeFromFlags = styleFlags.hypeTheme;
                    const resolvedTheme = resolveTheme(
                        themeFromFlags ||
                            currentTheme ||
                            "simplistic"
                    );
                    currentTheme = applyTheme(resolvedTheme);
                    applyThemeAccent(styleFlags.themeAccent, { persist: false });
                    if (statHype) {
                        const enabled = Boolean(exp.hype?.enabled) && unlocked;
                        statHype.textContent = enabled ? "On" : unlocked ? "Off" : "Locked";
                    }
                    const hypeSummary = document.getElementById("hype-summary");
                    if (hypeSummary) {
                        const enabled = Boolean(exp.hype?.enabled) && unlocked;
                        const cost = exp.hype?.cost ?? ${HYPE_UNLOCK_COST};
                        hypeSummary.textContent = unlocked
                            ? enabled
                                ? "Theme Mode is on."
                                : "Theme Mode is unlocked but turned off."
                            : "Locked, unlock for " + cost + " VinTokens.";
                    }
                    persistStyleFlags({
                        hype: Boolean(exp.hype?.enabled && exp.hype?.unlocked),
                        hypeTheme: currentTheme,
                        themeAccent: styleFlags.themeAccent ?? null,
                    });
                    applyDecorationUi(exp);
                    if (window.VinDevsSelectPanel?.refresh) {
                        window.VinDevsSelectPanel.refresh();
                    }
                };

                document.addEventListener("vindevs:experience", (event) => {
                    if (event?.detail) {
                        applyExperience(event.detail);
                    }
                });

                const refreshExperience = async () => {
                    try {
                        const response = await fetch("/api/experience", { credentials: "same-origin" });
                        if (!response.ok) return;
                        const payload = await response.json().catch(() => null);
                        if (payload?.experience) {
                            applyExperience(payload.experience);
                        }
                    } catch (error) {
                        // ignore
                    }
                };

                if (experience) {
                    applyExperience(experience);
                } else {
                    refreshFromGlobal();
                }



                document.querySelectorAll("[data-action='activate-decoration']").forEach((button) => {
                    button.addEventListener("click", async () => {
                        const id = button.getAttribute("data-id");
                        const scope = button.getAttribute("data-scope");
                        if (!id || !scope) return;
                        const label = catalog.find((item) => item.id === id)?.label || "decoration";
                        setStatus(decoStatus, "Applying " + label + " to " + scope + "...", "info");
                        try {
                            const response = await fetch("/api/experience/decorations", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ action: "activate", decorationId: id, scope }),
                            });
                                const payload = await response.json().catch(() => null);
                            if (!response.ok) {
                                throw new Error(payload?.error || "We could not apply that style overlay. Nothing changed.");
                            }
                            applyExperience(payload.experience);
                            setStatus(decoStatus, label + " applied to " + scope + ".", "success");
                            if (window.refreshVinDevsExperience) window.refreshVinDevsExperience();
                        } catch (error) {
                            setStatus(
                                decoStatus,
                                error && error.message ? error.message : "We could not apply that style overlay. Nothing changed.",
                                "error"
                            );
                        }
                    });
                });

                document.querySelectorAll("[data-match-response]").forEach((button) => {
                    button.addEventListener("click", async () => {
                        const postId = button.getAttribute("data-post-id");
                        const responseValue = button.getAttribute("data-match-response");
                        if (!postId || !responseValue) return;
                        // Icon button: feedback goes through the VinTip label +
                        // pressed state, never textContent (keeps the SVG intact).
                        const originalTip = button.getAttribute("data-vd-tip") || "";
                        const setTip = (label) => {
                            button.setAttribute("data-vd-tip", label);
                            button.setAttribute("aria-label", label);
                        };
                        button.disabled = true;
                        setTip("Saving...");
                        try {
                            const response = await fetch("/api/marketplace/matches/respond", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ postId, response: responseValue }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success) {
                                throw new Error(payload?.error || "We could not record that response. The match is unchanged.");
                            }
                            setTip(responseValue === "YES" ? "Matched" : "Saved");
                            button.classList.add("is-active");
                            button.setAttribute("aria-pressed", "true");
                            if (responseValue === "YES") {
                                window.location.href = "/marketplace?post=" + encodeURIComponent(postId) + "&apply=1";
                            }
                        } catch (error) {
                            setTip(originalTip || "Try again");
                            button.disabled = false;
                            void window.VinDialog.alert({
                                title: "Match response failed",
                                body: error?.message || "We could not record that response. The match is unchanged.",
                                tone: "danger",
                            });
                        }
                    });
                });

                if (adminForm) {
                    adminForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        const formData = new FormData(adminForm);
                        const targetUserId = formData.get("targetUserId");
                        const amount = formData.get("amount");
                        const direction = formData.get("direction") || "add";
                        setStatus(adminStatus, "Updating VinTokens...", "info");
                        try {
                            const response = await fetch("/api/experience/vintokens", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ targetUserId, amount, direction }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok) {
                                throw new Error(payload?.error || "We could not update the balance. No VinTokens were moved.");
                            }
                            setStatus(
                                adminStatus,
                                (direction === "remove" ? "Removed " : "Added ") +
                                    amount +
                                    " VinTokens " +
                                    (direction === "remove" ? "from " : "to ") +
                                    targetUserId +
                                    ". New balance: " +
                                    (payload?.vinTokens ?? "0") +
                                    ".",
                                "success"
                            );
                            if (window.refreshVinDevsExperience) window.refreshVinDevsExperience();
                        } catch (error) {
                            setStatus(
                                adminStatus,
                                error && error.message ? error.message : "We could not update the balance. No VinTokens were moved.",
                                "error"
                            );
                        }
                    });
                }

            })();
        </script>
    `;

    const body = `
        <section class="profile-system">
            ${renderProfileNavigation("about")}
            ${profileContent}
        </section>
    `;

    return res.send(
        renderPage({
            // Profile and the global header provide the app navigation.
            chrome: "app",
            title: "Profile",
            body,
            navActive: "/profile",
            sessionUser,
            showStaffNav: Boolean(sessionUser?.staffGuilds?.length),
            experienceFlags: {
                hypeEnabled: hypeEnabled && hypeUnlocked,
                marketplaceDecoration: activeMarketplaceDecoration,
                portfolioDecoration: activePortfolioDecoration,
                premiumActive,
                premiumExpiresAt: premiumExpiresAt
                    ? new Date(premiumExpiresAt).toISOString()
                    : null,
            },
            experienceBalances: {
                vinyls,
                vinTokens,
            },
        })
    );
}
