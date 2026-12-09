import type { Request, Response } from "express";
import {
    buildAbsoluteUrl,
    renderPage,
    renderSection,
    renderSkillRoleBadge,
} from "@utils/render";
import {
    buildSessionUser,
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    queryMarketplacePosts,
    fetchMarketplacePostById,
    type MarketplacePostView,
} from "@/services/MarketplaceService/web";
import { getSkillRoleLabel } from "@/services/SkillRoleService";
import { SKILL_ROLE_KEYS } from "@/services/SkillRoleService/config";
import { queryOrgDirectory } from "@/services/OrganizationService/discovery";
import { getPremiumState } from "@/services/PremiumService";
import { Prisma } from "@utils/prisma";
import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";
import { getUserFeaturePreference } from "@/services/FeaturePreferenceService";
import { getNextBestAction } from "@/services/NextActionService";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { renderUserMarkdown } from "@/utils/markdown";
import { renderPremiumPrompt } from "@/utils/premium";
import { premiumTagLiteral, premiumTagMarkup } from "@/utils/premiumTag";
import {
    buildPublicIdentityMap,
    redactMarketplacePostForPublic,
    redactMarketplacePostsForPublic,
    resolveMarketplaceViewer,
} from "@/services/AuthService/marketplaceAccess";
import {
    emitListingDetailView,
} from "@/services/FunnelService";
import { buildViewContext } from "@/views/_context";
import { readMarketplaceFeed, recordMarketplaceBrowse } from "@/views/marketplace";
import { getMarketplaceInsights } from "@/services/MarketplaceSignalService";
import { sanitizeUserText } from "@/utils/textFilter";
import {
    queryAssetListings,
    type AssetListingView,
} from "@/services/AssetMarketplaceService";
import { ASSET_MARKET_VERSION, DISCOVERY_HUB_VERSION } from "./_assetVersions";

const escapeHtml = (value: string) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const FILTER_ICONS = {
    filters: STREAMLINE_ICONS.filters,
    destination: STREAMLINE_ICONS.destination,
    role: STREAMLINE_ICONS.role,
    category: STREAMLINE_ICONS.category,
    verification: STREAMLINE_ICONS.shieldCheck,
    origin: STREAMLINE_ICONS.origin,
    search: STREAMLINE_ICONS.search,
} as const;

const CARD_ACTION_ICONS = {
    apply: STREAMLINE_ICONS.check,
    details: STREAMLINE_ICONS.eye,
    copy: UI_ICONS.copy,
    share: UI_ICONS.share,
    discord: UI_ICONS.chat,
    safety: UI_ICONS.shield,
    identity: UI_ICONS.user,
    roblox: STREAMLINE_ICONS.shieldCheck,
    repost: UI_ICONS.refresh,
    bookmark: UI_ICONS.bookmark,
    portfolio: STREAMLINE_ICONS.portfolios,
    remove: UI_ICONS.close,
} as const;

const renderMarketplaceFact = (label: string, value: string) =>
    `<span class="marketplace-card-fact"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></span>`;

const renderActionContent = (icon: string, label: string) =>
    `<span class="button-icon" aria-hidden="true">${icon}</span><span>${escapeHtml(label)}</span>`;

const isDiscoveryReadyTitle = (value: string) => {
    const normalized = value.trim();
    if (normalized.length < 4) return false;
    if (/^(.)\1{4,}$/i.test(normalized)) return false;
    if (/^(.{2,8})\1{2,}$/i.test(normalized.replace(/\s+/g, ""))) return false;
    return true;
};

const renderMarkdown = (value: string | null | undefined) =>
    renderUserMarkdown(value);

const safeJson = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

const parsePositiveInt = (value: unknown, fallback: number) => {
    if (typeof value !== "string") return fallback;
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const parseOptionalNumber = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
};

type MarketplaceLiveStats = {
    activeListings: number;
    verifiedCreators: number;
    protectedDeals: number;
    averageResponse: string;
    completedProjects: number;
};

type MarketplaceBrowseData = {
    railFresh: MarketplacePostView[];
    railHiring: MarketplacePostView[];
    railForHire: MarketplacePostView[];
    railStudios: MarketplacePostView[];
    railAssets: AssetListingView[];
    railCreators: Array<{
        slug: string;
        title: string;
        focus: string;
        likes: number;
        thumbnailUrl: string | null;
    }>;
};

let marketplaceLiveStatsCache: {
    expiresAt: number;
    value: Omit<MarketplaceLiveStats, "activeListings">;
} | null = null;

const formatResponseDuration = (hours: number | null) => {
    if (hours === null || !Number.isFinite(hours)) return "Collecting";
    if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
    if (hours < 48) return `${Math.max(1, Math.round(hours))}h`;
    return `${Math.max(1, Math.round(hours / 24))}d`;
};

const fetchMarketplaceLiveStats = async (
    activeListings: number,
): Promise<MarketplaceLiveStats> => {
    if (
        marketplaceLiveStatsCache &&
        marketplaceLiveStatsCache.expiresAt > Date.now()
    ) {
        return { activeListings, ...marketplaceLiveStatsCache.value };
    }
    const [approvedSkills, protectedDeals, completedProjects, recentCases] =
        await Promise.all([
            Prisma.skillApplication
                .findMany({
                    where: { status: "Approved" },
                    select: { applicantId: true },
                })
                .catch(() => []),
            Prisma.middlemanCase
                .count({ where: { status: { not: "CANCELLED" } } })
                .catch(() => 0),
            Prisma.middlemanCase
                .count({ where: { status: "COMPLETED" } })
                .catch(() => 0),
            Prisma.middlemanCase
                .findMany({
                    orderBy: { updatedAt: "desc" },
                    take: 80,
                    select: {
                        id: true,
                        clientId: true,
                        developerId: true,
                    },
                })
                .catch(() => []),
        ]);

    const caseDirectory = new Map(
        recentCases.map((entry) => [entry.id, entry]),
    );
    const messages = recentCases.length
        ? await Prisma.middlemanMessage
              .findMany({
                  where: {
                      caseId: { in: recentCases.map((entry) => entry.id) },
                  },
                  orderBy: { createdAt: "asc" },
                  take: 1200,
                  select: { caseId: true, authorId: true, createdAt: true },
              })
              .catch(() => [])
        : [];
    const messagesByCase = new Map<
        string,
        Array<{ authorId: string; createdAt: Date }>
    >();
    for (const message of messages) {
        const bucket = messagesByCase.get(message.caseId) ?? [];
        bucket.push({
            authorId: message.authorId,
            createdAt: message.createdAt,
        });
        messagesByCase.set(message.caseId, bucket);
    }
    const responseGaps: number[] = [];
    for (const [caseId, caseMessages] of messagesByCase) {
        const caseRecord = caseDirectory.get(caseId);
        if (!caseRecord) continue;
        for (let index = 1; index < caseMessages.length; index += 1) {
            const previous = caseMessages[index - 1];
            const current = caseMessages[index];
            if (previous.authorId === current.authorId) continue;
            const participants = new Set([
                caseRecord.clientId,
                caseRecord.developerId,
            ]);
            if (
                !participants.has(previous.authorId) ||
                !participants.has(current.authorId)
            ) {
                continue;
            }
            const hours =
                (current.createdAt.getTime() - previous.createdAt.getTime()) /
                (1000 * 60 * 60);
            if (hours >= 0 && hours <= 24 * 30) responseGaps.push(hours);
        }
    }
    const averageHours = responseGaps.length
        ? responseGaps.reduce((sum, value) => sum + value, 0) /
          responseGaps.length
        : null;

    const value = {
        verifiedCreators: new Set(approvedSkills.map((row) => row.applicantId))
            .size,
        protectedDeals,
        averageResponse: formatResponseDuration(averageHours),
        completedProjects,
    };
    marketplaceLiveStatsCache = {
        expiresAt: Date.now() + 60_000,
        value,
    };
    return { activeListings, ...value };
};

const formatCategoryLabel = (value: string | null) => {
    if (!value) return "";
    return value
        .replace(/-/g, " ")
        .replace(/(^|\s)\S/g, (match) => match.toUpperCase());
};

const renderIntelligenceCard = (intelligence: any) => {
    if (!intelligence) return "";
    // Genuine-data rule: a dispute rate computed from an empty sample is not a
    // measurement, so the cell is omitted rather than printed as 0%.
    const sampleSize = Number(intelligence.sampleSize?.similarPosts ?? 0);
    const cells = [
        [
            "Suggested budget",
            intelligence.suggestedBudget?.label ?? "Needs more history",
        ],
        ["Average for similar listings", intelligence.avgSimilar?.label ?? "Not enough history"],
        ...(sampleSize > 0
            ? [["Dispute rate", `${Number(intelligence.disputeRate ?? 0)}%`]]
            : []),
        [
            "Recommended escrow",
            intelligence.recommendedEscrow?.label ?? "Set once the work is agreed",
        ],
    ]
        .map(
            ([label, value]) => `
        <div class="marketplace-intel-cell">
          <span>${escapeHtml(label)}</span>
          <strong>${escapeHtml(value)}</strong>
        </div>`,
        )
        .join("");
    return `
    <section class="marketplace-intel-card" aria-label="Marketplace data">
      <div class="marketplace-intel-head">
        <div>
          <span class="marketplace-card-eyebrow">Marketplace data</span>
          <strong>${escapeHtml(intelligence.confidence ?? "low")} confidence</strong>
        </div>
        ${sampleSize > 0 ? `<span>${escapeHtml(String(sampleSize))} similar listings</span>` : ""}
      </div>
      <div class="marketplace-intel-grid">${cells}</div>
      <p>${escapeHtml(intelligence.recommendation ?? "Use milestones and protected escrow before work starts.")}</p>
    </section>`;
};

const renderMarketplaceDecorationLayer = (post: MarketplacePostView) => {
    if (!post.decoration?.preview) return "";
    return `<div class="marketplace-decoration-layer" data-decoration-fx data-preview="${escapeHtml(
        post.decoration.preview,
    )}" data-motion="${escapeHtml(post.decoration.motion ?? "drift")}" data-accent="${escapeHtml(
        post.decoration.accent,
    )}" aria-hidden="true"></div>`;
};

/**
 * Shared with the shortlist (src/routes/shortlist/index.ts), which renders the
 * same card so the two surfaces cannot drift. The duplicated CLIENT-side
 * template further down this file is a separate copy, keep it in sync.
 */
export const renderMarketplaceCard = (
    post: MarketplacePostView,
    opts?: {
        allowBookmark?: boolean;
        experimentalEnabled?: boolean;
        canRemove?: boolean;
        /**
         * The Discord deep link is a management affordance for the listing
         * owner and marketplace staff only. Buyers never get direct contact
         * before a protected deal room exists.
         */
        showDiscordLink?: boolean;
        /**
         * "ghost" demotes the card CTA to a quiet button. The shortlist uses
         * it so the accent budget on that page is spent once, on Compare,
         * instead of once per card.
         */
        primaryTone?: "accent" | "ghost";
        /** Extra .vd-iconbtn markup appended inside the card toolbar. */
        extraTools?: string;
        /** Text prepended to the signals line (e.g. "Saved 6 days ago - "). */
        signalsPrefix?: string;
    },
) => {
    const allowBookmark = Boolean(opts?.allowBookmark);
    const canRemove = Boolean(opts?.canRemove);
    const showDiscordLink = Boolean(opts?.showDiscordLink);
    const primaryClass =
        opts?.primaryTone === "ghost" ? "ghost-button" : "apply-button";
    const styleParts = [];
    if (post.decoration) {
        styleParts.push(
            `--decoration-accent:${escapeHtml(post.decoration.accent)};--decoration-bg:${escapeHtml(post.decoration.background)}`,
        );
    }
    if (post.premium?.active && post.premium.color) {
        styleParts.push(`--premium-accent:${escapeHtml(post.premium.color)}`);
    }
    const styleAttr = styleParts.length
        ? ` style="${styleParts.join(";")}"`
        : "";
    const classes = ["card", "marketplace-card"];
    if (post.decoration) classes.push("decorated");
    if (post.premium?.active) classes.push("premium");

    const bookmarked = Boolean(post.bookmarked);
    const availabilityLabel =
        post.portfolio?.availability?.trim() || "Availability on request";
    const paymentSummary = post.paymentSummary || "Payment on request";
    const categoryLabel =
        post.categoryLabel ??
        formatCategoryLabel(post.category) ??
        post.intentLabel ??
        "";
    const headline = post.headline || categoryLabel || post.intentLabel || "";
    const postedLabel = post.postedLabel || "Recently added";
    const activeToday = Boolean(
        post.signals?.lastActivityAt &&
        Date.now() - new Date(post.signals.lastActivityAt).getTime() <
            24 * 60 * 60 * 1000,
    );

    const portfolioTitle = post.portfolio
        ? (post.portfolio.title ??
          (post.portfolio.external ? "External showcase" : "View portfolio"))
        : "";
    const portfolioThumb = post.portfolio?.thumbnailUrl || "";
    const portfolioPreview = post.portfolio
        ? `<a class="marketplace-card-portfolio-preview${portfolioThumb ? "" : " is-mono"}" href="${escapeHtml(post.portfolio.url)}" target="_blank" rel="noopener" aria-label="View portfolio: ${escapeHtml(portfolioTitle)}">
            <span class="marketplace-card-portfolio-preview__thumb" aria-hidden="true">${portfolioThumb ? `<img src="${escapeHtml(portfolioThumb)}" alt="" loading="lazy" />` : escapeHtml((portfolioTitle.trim()[0] || "P").toUpperCase())}</span>
            <span class="marketplace-card-portfolio-preview__meta"><span class="marketplace-card-portfolio-preview__kicker">Portfolio</span><strong>${escapeHtml(portfolioTitle)}</strong></span>
        </a>`
        : "";
    const mediaSnippet = post.thumbnailUrl
        ? `<a class="marketplace-card-media" href="/marketplace?post=${escapeHtml(post.id)}" data-action="open-post" data-id="${escapeHtml(post.id)}" aria-label="View ${escapeHtml(post.title)}">
            <img src="${escapeHtml(post.thumbnailUrl)}" alt="${escapeHtml(
                post.title,
            )}" loading="lazy" decoding="async" />
        </a>`
        : `<a class="marketplace-card-media marketplace-card-media--identity" href="/marketplace?post=${escapeHtml(post.id)}" data-action="open-post" data-id="${escapeHtml(post.id)}" aria-label="View ${escapeHtml(post.title)}">
            <span class="marketplace-card-identity-art" aria-hidden="true"></span>
            <img src="${escapeHtml(post.author.avatarUrl)}" alt="" loading="lazy" />
        </a>`;
    const decorationRibbon = post.decoration
        ? `<div class="decoration-pill">Style overlay - ${escapeHtml(
              post.decoration.label,
          )}</div>`
        : "";
    const badges = [
        post.audience
            ? `<span class="badge card-badge marketplace-segment-badge marketplace-segment-badge--${post.audience}">${escapeHtml(
                  post.audienceLabel ?? "",
              )}${post.orgName ? `, ${escapeHtml(post.orgName)}` : ""}</span>`
            : "",
        post.boost?.active
            ? '<span class="badge premium card-badge">Boosted</span>'
            : "",
        post.premium?.active
            ? premiumTagMarkup({ variant: "compact", className: "card-badge" })
            : "",
        post.flagged
            ? '<span class="badge warning card-badge">Safety review</span>'
            : "",
    ]
        .filter(Boolean)
        .join("");
    const details = [
        renderMarketplaceFact(
            post.category === "for-hire" ? "Rate" : "Budget",
            paymentSummary,
        ),
        renderMarketplaceFact("Availability", availabilityLabel),
    ]
        .filter(Boolean)
        .join("");

    const scanBadges = [
        post.roleLabel
            ? `<span class="marketplace-card-scan-badge">${escapeHtml(post.roleLabel)}</span>`
            : "",
        activeToday
            ? '<span class="marketplace-card-scan-badge is-active">Active today</span>'
            : "",
        post.trust?.responseTimeLabel
            ? `<span class="marketplace-card-scan-badge">Replies in ${escapeHtml(post.trust.responseTimeLabel)}</span>`
            : "",
        // signals.deals counts protected deals STARTED from this listing, so
        // the badge says exactly that (never "completed").
        (post.signals?.deals ?? 0) > 0
            ? `<span class="marketplace-card-scan-badge">${post.signals.deals} protected deal${post.signals.deals === 1 ? "" : "s"} started</span>`
            : '<span class="marketplace-card-scan-badge">New on VinDevs</span>',
    ]
        .filter(Boolean)
        .join("");

    const signalsLine = [
        postedLabel,
        (post.signals?.responses ?? 0) > 0
            ? `${post.signals.responses} inquir${post.signals.responses === 1 ? "y" : "ies"}`
            : "",
        post.deliveryCount > 0
            ? `Shared to ${post.deliveryCount.toLocaleString("en-US")} server${post.deliveryCount === 1 ? "" : "s"}`
            : "",
    ]
        .filter(Boolean)
        .map((value) => `<span>${escapeHtml(value)}</span>`)
        .join("");

    // Trust row: only claims we can stand behind. "Skill verified" is a real
    // staff-confirmed role. The former "Identity linked" / "Roblox verified"
    // pills overstated a weak account link (they read as KYC / a Roblox badge),
    // and "Protected hiring" duplicated the Hire-safely CTA, all removed. The
    // portfolio becomes a real preview tile instead of a text chip.
    const trust = [
        post.category === "for-hire" && post.verification === "verified"
            ? `<span class="marketplace-card-verification verified"><span aria-hidden="true">${STREAMLINE_ICONS.shieldCheck}</span>Skill verified</span>`
            : "",
        portfolioPreview,
    ]
        .filter(Boolean)
        .join("");

    const actionLabel =
        post.category === "for-hire" ? "Hire safely" : "Apply safely";
    const protectedHiringHref = `/marketplace/hiring?listing=${encodeURIComponent(
        post.id,
    )}&action=${post.category === "for-hire" ? "offer" : "apply"}`;

    const cardDescription =
        post.shortDescription || post.description?.trim() || "";
    const decorationLayer = renderMarketplaceDecorationLayer(post);

    return `
        <article class="${classes.join(" ")}" data-id="${escapeHtml(post.id)}"${styleAttr}>
            ${decorationLayer}
            ${canRemove ? `<button class="marketplace-card-remove-x" type="button" data-action="remove-post" data-id="${escapeHtml(post.id)}" aria-label="Remove listing" data-vd-tip="Remove listing">${CARD_ACTION_ICONS.remove}</button>` : ""}
            ${mediaSnippet}
            <div class="marketplace-card-top">
                <a class="marketplace-card-creator" href="/marketplace?post=${escapeHtml(post.id)}" data-action="open-profile" data-id="${escapeHtml(post.id)}" aria-label="View ${escapeHtml(post.author.tag)} profile">
                    <img class="marketplace-card-author-avatar" src="${escapeHtml(post.author.avatarUrl)}" alt="" loading="lazy" />
                    <span><strong>${escapeHtml(post.author.tag)}</strong>${post.sourceGuildName ? `<small>${escapeHtml(post.sourceGuildName)}</small>` : ""}</span>
                </a>
                ${badges ? `<div class="marketplace-card-top-right"><div class="marketplace-card-badges">${badges}</div></div>` : ""}
            </div>
            <div class="marketplace-card-title">
                <span class="marketplace-card-eyebrow">${escapeHtml(headline)}</span>
                <h3><a href="/marketplace?post=${escapeHtml(post.id)}" data-action="open-post" data-id="${escapeHtml(post.id)}">${escapeHtml(post.title)}</a></h3>
            </div>
            ${scanBadges ? `<div class="marketplace-card-scan">${scanBadges}</div>` : ""}
            <div class="marketplace-card-body">
                <div class="marketplace-card-summary markdown-body">${renderMarkdown(cardDescription)}</div>
                ${trust ? `<div class="marketplace-card-trust">${trust}</div>` : ""}
                ${decorationRibbon}
            </div>
            <div class="marketplace-card-footer">
                <div class="marketplace-card-facts">${details}</div>
                ${signalsLine || opts?.signalsPrefix ? `<p class="marketplace-card-signals">${escapeHtml(opts?.signalsPrefix ?? "")}${signalsLine}</p>` : ""}
            </div>
            <div class="marketplace-card-bottom-row">
                <div class="marketplace-card-actions-shell">
                    <div class="marketplace-card-actions-primary">
                        <div class="vd-toolbar marketplace-card-tools">
                            <a class="vd-iconbtn" href="/marketplace?post=${escapeHtml(post.id)}" data-action="open-post" data-id="${escapeHtml(post.id)}" aria-label="View details" data-vd-tip="View details">${CARD_ACTION_ICONS.details}</a>
                            <a class="vd-iconbtn" href="/marketplace?post=${escapeHtml(post.id)}" data-action="copy-link" data-id="${escapeHtml(post.id)}" aria-label="Share listing" data-vd-tip="Share listing">${CARD_ACTION_ICONS.share}</a>
                            ${showDiscordLink && post.messageUrl ? `<a class="vd-iconbtn" href="${escapeHtml(post.messageUrl)}" target="_blank" rel="noopener" aria-label="Open in Discord" data-vd-tip="Open in Discord">${CARD_ACTION_ICONS.discord}</a>` : ""}
                            ${
                                allowBookmark
                                    ? `<button class="vd-iconbtn bookmark-button${bookmarked ? " is-bookmarked" : ""}" type="button" data-action="bookmark-post" data-bookmarked="${bookmarked ? "true" : "false"}" data-id="${escapeHtml(post.id)}" aria-pressed="${bookmarked ? "true" : "false"}" aria-label="${bookmarked ? "Remove bookmark" : "Save to bookmarks"}" data-vd-tip="${bookmarked ? "Remove bookmark" : "Save to bookmarks"}">${CARD_ACTION_ICONS.bookmark}</button>`
                                    : ""
                            }
                            ${opts?.extraTools ?? ""}
                        </div>
                        ${post.flagged ? '<span class="marketplace-card-safety-hold">Hiring paused for safety review</span>' : `<a class="${primaryClass}" href="${escapeHtml(protectedHiringHref)}" data-action="apply-post" data-id="${escapeHtml(post.id)}">${renderActionContent(CARD_ACTION_ICONS.apply, actionLabel)}</a>`}
                    </div>
                </div>
            </div>
        </article>
    `;
};

const MH_RAIL_ICONS = {
    spark: UI_ICONS.sparkle,
    arrowLeft: UI_ICONS.chevronLeft,
    arrowRight: UI_ICONS.chevronRight,
} as const;

/**
 * Compact discovery-rail card. Deliberately a plain anchor to the ?post=
 * deep link: the spotlight + auto-opened detail modal already handle that
 * flow (including the view signal), so rails add zero new JS contracts.
 */
const renderMarketplaceMiniCard = (
    post: MarketplacePostView,
    basePath: string,
) => {
    const href = `${basePath}?post=${encodeURIComponent(post.id)}`;
    const intent =
        post.categoryLabel ?? formatCategoryLabel(post.category) ?? "Listing";
    const flags = [
        post.boost?.active
            ? `<span class="mh-flag mh-flag--boost">Boosted</span>`
            : "",
        post.premium?.active
            ? `<span class="mh-flag mh-flag--premium">Premium</span>`
            : "",
        post.category === "for-hire" && post.verification === "verified"
            ? `<span class="mh-flag mh-flag--verified">Skill verified</span>`
            : "",
    ]
        .filter(Boolean)
        .join("");
    const activeToday = Boolean(
        post.signals?.lastActivityAt &&
        Date.now() - new Date(post.signals.lastActivityAt).getTime() <
            24 * 60 * 60 * 1000,
    );
    const signal = activeToday
        ? `<span class="mh-mini__signal is-live">Active today</span>`
        : (post.signals?.responses ?? 0) > 0
          ? `<span class="mh-mini__signal">${post.signals?.responses} response${post.signals?.responses === 1 ? "" : "s"}</span>`
          : "";
    return `<a class="mh-mini${post.premium?.active ? " mh-mini--premium" : ""}" href="${escapeHtml(href)}">
        <span class="mh-mini__scan">
            <span class="mh-mini__intent${post.category === "hiring" ? " is-hiring" : ""}">${escapeHtml(intent)}${post.roleLabel ? `, ${escapeHtml(post.roleLabel)}` : ""}</span>
            ${flags ? `<span class="mh-mini__flags">${flags}</span>` : ""}
        </span>
        <span class="mh-mini__title">${escapeHtml(post.title)}</span>
        <span class="mh-mini__pay">${escapeHtml(post.paymentSummary || "Payment on request")}</span>
        <span class="mh-mini__foot">
            <img class="mh-mini__avatar" src="${escapeHtml(post.author.avatarUrl)}" alt="" loading="lazy" />
            <span class="mh-mini__author">${escapeHtml(post.author.tag)}</span>
            ${signal}
        </span>
    </a>`;
};

const renderMarketplaceRail = (options: {
    key: string;
    title: string;
    subtitle: string;
    posts: MarketplacePostView[];
    basePath: string;
    seeAllHref?: string;
}) => {
    if (options.posts.length < 2) return "";
    const seeAll = options.seeAllHref
        ? `<a class="am-shelf__all" href="${escapeHtml(options.seeAllHref)}">See all${MH_RAIL_ICONS.arrowRight}</a>`
        : "";
    return `<section class="am-shelf" data-shelf="${escapeHtml(options.key)}">
        <header class="am-shelf__head">
            <div>
                <h2>${escapeHtml(options.title)}</h2>
                <p>${escapeHtml(options.subtitle)}</p>
            </div>
            <div class="am-shelf__tools">
                ${seeAll}
                <button type="button" class="am-paddle" data-rail-prev aria-label="Scroll ${escapeHtml(options.title)} back" data-vd-tip="Scroll back" disabled>${MH_RAIL_ICONS.arrowLeft}</button>
                <button type="button" class="am-paddle" data-rail-next aria-label="Scroll ${escapeHtml(options.title)} forward" data-vd-tip="Scroll forward">${MH_RAIL_ICONS.arrowRight}</button>
            </div>
        </header>
        <div class="am-rail" data-rail role="list" aria-label="${escapeHtml(options.title)}">
            ${options.posts
                .slice(0, 10)
                .map((post) =>
                    renderMarketplaceMiniCard(post, options.basePath),
                )
                .join("")}
        </div>
    </section>`;
};

/**
 * Asset-lifecycle acceptance criteria: this rail stays OFF until asset
 * purchase, delivery, entitlement, and payout are verified end to end and
 * real purchase counts exist to rank by. Ordering by purchases while
 * purchases are zero presents an arbitrary order as popularity, so the rail
 * (and its query) are gated here rather than deleted. Flip to true once the
 * asset transaction lifecycle ships.
 */
const SHOW_ASSET_RAIL = false;

const renderPopularAssetsRail = (assets: AssetListingView[]) => {
    const discoveryAssets = assets.filter((asset) =>
        isDiscoveryReadyTitle(asset.title),
    );
    if (discoveryAssets.length < 3) return "";
    return `<section class="am-shelf mh-assets" data-shelf="popular-assets">
        <header class="am-shelf__head">
            <div>
                <h2>Popular assets</h2>
                <p>Ready-made assets from marketplace sellers.</p>
            </div>
            <div class="am-shelf__tools">
                <a class="am-shelf__all" href="/marketplace/assets?sort=popular">See all${MH_RAIL_ICONS.arrowRight}</a>
                <button type="button" class="am-paddle" data-rail-prev aria-label="Scroll popular assets back" data-vd-tip="Scroll back" disabled>${MH_RAIL_ICONS.arrowLeft}</button>
                <button type="button" class="am-paddle" data-rail-next aria-label="Scroll popular assets forward" data-vd-tip="Scroll forward">${MH_RAIL_ICONS.arrowRight}</button>
            </div>
        </header>
        <div class="am-rail mh-assets__rail" data-rail role="list" aria-label="Popular assets">
            ${discoveryAssets
                .slice(0, 8)
                .map((asset) => {
                    const price =
                        asset.priceUsd === null
                            ? "Free"
                            : `$${asset.priceUsd.toLocaleString("en-US", {
                                  minimumFractionDigits: 0,
                                  maximumFractionDigits: 2,
                              })}`;
                    const rating = asset.rating.average
                        ? `${asset.rating.average.toFixed(1)} (${asset.rating.count})`
                        : "New release";
                    const media = asset.thumbnailUrl
                        ? `<span class="mh-asset__media"><img src="${escapeHtml(asset.thumbnailUrl)}" alt="${escapeHtml(asset.title)}" loading="lazy" /></span>`
                        : `<span class="mh-asset__media mh-asset__media--empty" aria-hidden="true">${UI_ICONS.image}</span>`;
                    return `<a class="mh-asset" href="/marketplace/assets/${encodeURIComponent(asset.id)}" role="listitem">
                        ${media}
                        <span class="mh-asset__body">
                            <span class="mh-asset__meta">${escapeHtml(asset.category || asset.assetType || "Asset")}</span>
                            <strong>${escapeHtml(asset.title)}</strong>
                            <span class="mh-asset__foot"><b>${escapeHtml(price)}</b><span>${UI_ICONS.star}${escapeHtml(rating)}</span></span>
                        </span>
                    </a>`;
                })
                .join("")}
        </div>
    </section>`;
};

/** Feature slab: one listing gets the whole shelf. */
const renderMarketplaceFeature = (
    post: MarketplacePostView,
    basePath: string,
) => {
    const href = `${basePath}?post=${encodeURIComponent(post.id)}`;
    const hireHref = `/marketplace/hiring?listing=${encodeURIComponent(post.id)}&action=${post.category === "for-hire" ? "offer" : "apply"}`;
    const eyebrow = post.boost?.active
        ? "Boosted listing"
        : post.premium?.active
          ? "Premium seller"
          : post.category === "hiring"
            ? "Actively hiring"
            : "Featured creator";
    const media = post.thumbnailUrl
        ? `<a class="am-feature__media" href="${escapeHtml(href)}"><img src="${escapeHtml(post.thumbnailUrl)}" alt="${escapeHtml(post.title)}" onerror="this.closest('.am-feature').classList.add('am-feature--noimg');" /></a>`
        : `<a class="am-feature__media mh-feature-identity" href="${escapeHtml(href)}" aria-label="View ${escapeHtml(post.author.tag)}">
            <span class="mh-feature-identity__light" aria-hidden="true"></span>
            <img src="${escapeHtml(post.author.avatarUrl)}" alt="" loading="lazy" />
        </a>`;
    const backdrop = post.thumbnailUrl
        ? `<div class="am-feature__backdrop" style="background-image:url('${escapeHtml(post.thumbnailUrl)}')"></div>`
        : `<div class="am-feature__backdrop mh-feature__backdrop--identity"></div>`;
    const proof = [
        post.verification === "verified"
            ? `<span class="is-verified">${STREAMLINE_ICONS.shieldCheck}Skill verified</span>`
            : "",
        post.trust?.responseTimeLabel
            ? `<span>Replies in ${escapeHtml(post.trust.responseTimeLabel)}</span>`
            : "",
        post.roleLabel ? `<span>${escapeHtml(post.roleLabel)}</span>` : "",
        (post.signals?.deals ?? 0) > 0
            ? `<span>${post.signals?.deals} protected deal${post.signals?.deals === 1 ? "" : "s"} started</span>`
            : "",
        (post.signals?.responses ?? 0) > 0
            ? `<span>${post.signals?.responses} inquir${post.signals?.responses === 1 ? "y" : "ies"}</span>`
            : "",
        `<span>by ${escapeHtml(post.author.tag)}</span>`,
    ]
        .filter(Boolean)
        .join("");
    return `<section class="am-feature" aria-label="Featured listing">
        ${backdrop}
        ${media}
        <div class="am-feature__info">
            <span class="am-feature__eyebrow">${MH_RAIL_ICONS.spark}${escapeHtml(eyebrow)}</span>
            <h2><a href="${escapeHtml(href)}">${escapeHtml(post.title)}</a></h2>
            <p>${escapeHtml(post.shortDescription || post.description?.slice(0, 200) || "")}</p>
            <div class="am-feature__proof">${proof}</div>
            <div class="am-feature__cta">
                <span class="am-feature__price">${escapeHtml(post.paymentSummary || "Payment on request")}</span>
                ${post.flagged ? '<span class="marketplace-card-safety-hold">Hiring paused for safety review</span>' : `<a class="apply-button" href="${escapeHtml(hireHref)}">${post.category === "for-hire" ? "Hire safely" : "Apply safely"}</a>`}
                <a class="vd-iconbtn vd-iconbtn--lg" href="${escapeHtml(href)}" aria-label="View details" data-vd-tip="View details">${CARD_ACTION_ICONS.details}</a>
            </div>
        </div>
    </section>`;
};

export type MarketplaceSegment = "community" | "talent" | "studios";
export const SEGMENT_AUDIENCE: Record<
    MarketplaceSegment,
    "c2c" | "b2c" | "b2b"
> = {
    community: "c2c",
    talent: "b2c",
    studios: "b2b",
};
// Buyer-facing lane copy. No internal trade jargon (C2C/B2C/B2B) on public
// pages: lanes are named by who is hiring whom.
export const SEGMENT_COPY: Record<
    MarketplaceSegment,
    { eyebrow: string; title: string; blurb: string }
> = {
    community: {
        eyebrow: "Community marketplace",
        title: "Community listings",
        blurb: "Freelancers and creators hiring each other directly.",
    },
    talent: {
        eyebrow: "Hire a freelancer",
        title: "Businesses hiring freelancers",
        blurb: "Work posted by teams and businesses for individual creators.",
    },
    studios: {
        eyebrow: "Hire a studio",
        title: "Businesses hiring studios",
        blurb: "Teams and businesses partnering with studios and agencies.",
    },
};

// Per-lane meta descriptions, buyer-worded. The generic one avoids the
// seller/OS framing ("manage responses") on what is a buyer-first page.
const DEFAULT_META_DESCRIPTION =
    "Browse creator listings and open roles, and hire through protected deals on VinDevs.";
const SEGMENT_META_DESCRIPTION: Record<MarketplaceSegment, string> = {
    community:
        "Browse community listings from creators and hire through protected deals on VinDevs.",
    talent: "Find work posted by teams and businesses for freelancers, and hire through protected deals on VinDevs.",
    studios:
        "Find studios and agencies open for new projects, and hire through protected deals on VinDevs.",
};

export async function GET(req: Request, res: Response) {
    return handleMarketplaceGet(req, res);
}

export async function handleMarketplaceGet(
    req: Request,
    res: Response,
    segment?: MarketplaceSegment,
) {
    const forcedAudience = segment ? SEGMENT_AUDIENCE[segment] : undefined;
    const session = resolveSessionFromRequest(req);
    const sessionUser = buildSessionUser(session);
    const showStaffNav = Boolean(sessionUser?.staffGuilds?.length);
    // ReAudit Stage B: browsing, searching and opening a listing are public.
    // Creating, applying, messaging, bookmarking and boosting still require a
    // linked Discord account, and `viewer.isPublic` drives redaction below.
    const viewer = await resolveMarketplaceViewer(session);
    const marketplaceSignInRedirect = req.originalUrl || "/marketplace";
    const limited = recordMarketplaceBrowse(buildViewContext(req), viewer);
    if (limited) {
        const retryAfter = Math.max(5, limited.retryAfterSeconds ?? 0);
        res.setHeader("Retry-After", String(retryAfter));
        // Deliberately NOT the full shell: a throttled client must not pay
        // another round of app requests (telemetry, config, session) just
        // to read the throttle page, that keeps the client throttled.
        return res
            .status(429)
            .type("html")
            .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Too many requests, VinDevs</title><style>body{margin:0;display:grid;place-items:center;min-height:100vh;background:#fafaf9;color:#182b30;font:16px/1.6 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}main{max-width:28rem;padding:32px;text-align:center}h1{font-size:1.5rem;margin:0 0 8px}p{color:#45585c;margin:0}</style></head><body><main><h1>Too many requests</h1><p>Give it about ${retryAfter} seconds, then reload this page.</p></main></body></html>`);
    }
    // These three reads are independent (all keyed on the session user, none
    // depends on another's result), so kick them off concurrently and await once
    // instead of paying three sequential MongoDB round-trips on the hot path.
    const isMarketplaceStaffPromise: Promise<boolean> = session
        ? (async () => {
              if (canManageVinDevsStaff(session.user.id)) return true;
              const access = await resolveStaffAccessSnapshot(
                  session.user.id,
              ).catch(() => null);
              return access ? hasDepartment(access, "marketplace") : false;
          })()
        : Promise.resolve(false);
    const featurePreferencePromise = session
        ? getUserFeaturePreference(session.user.id).catch(() => ({
              experimentalEnabled: true,
              onboardingIntent: null,
              updatedAt: null,
          }))
        : Promise.resolve({
              experimentalEnabled: true,
              onboardingIntent: null,
              updatedAt: null,
          });
    const premiumStatePromise = session
        ? getPremiumState(session.user.id).catch(() => ({
              active: false,
              expiresAt: null,
              tier: "free",
          }))
        : Promise.resolve({ active: false, expiresAt: null, tier: "free" });
    const bookmarkRowsPromise = session
        ? premiumStatePromise.then((state) =>
              state.active
                  ? Prisma.marketplaceBookmark
                        .findMany({
                            where: { userId: session.user.id },
                            select: { postId: true },
                        })
                        .catch(() => [])
                  : [],
          )
        : Promise.resolve([]);
    // This panel is independent of the marketplace result. Start it now so
    // its profile reads do not sit behind every discovery query.
    const nextActionPromise = session
        ? getNextBestAction(session.user.id).catch(() => null)
        : Promise.resolve(null);
    // Premium discovery upsell is a seller pitch (bookmark limits, lead
    // signals, placement), so it renders only for signed-in users who own at
    // least one listing. It never enters the signed-out buyer journey.
    const ownsListingPromise: Promise<boolean> = session
        ? Prisma.marketplacePost
              .count({ where: { author_id: session.user.id } })
              .then((count) => count > 0)
              .catch(() => false)
        : Promise.resolve(false);

    const [isMarketplaceStaff, featurePreference, premiumState, bookmarkRows] =
        await Promise.all([
            isMarketplaceStaffPromise,
            featurePreferencePromise,
            premiumStatePromise,
            bookmarkRowsPromise,
        ]);
    const experimentalEnabled = featurePreference.experimentalEnabled !== false;
    const bookmarkIds =
        session && premiumState.active
            ? new Set(bookmarkRows.map((row) => row.postId))
            : undefined;

    const selectedDestination =
        typeof req.query.destination === "string" ? req.query.destination : "";
    const selectedAuthorId =
        typeof req.query.authorId === "string"
            ? req.query.authorId.trim().slice(0, 80)
            : "";
    const selectedRole =
        typeof req.query.role === "string" ? req.query.role : "";
    const selectedFamily =
        typeof req.query.family === "string" &&
        ["engineering", "art", "design", "audio", "words", "growth"].includes(
            req.query.family,
        )
            ? req.query.family
            : "";
    const selectedCategory =
        typeof req.query.category === "string" ? req.query.category : "";
    // Audience segment: a dedicated segment route forces it; otherwise a
    // validated ?audience= query param drives it (default: all/unsegmented).
    const selectedAudience =
        forcedAudience ??
        (typeof req.query.audience === "string" &&
        ["c2c", "b2c", "b2b"].includes(req.query.audience)
            ? (req.query.audience as "c2c" | "b2c" | "b2b")
            : "");
    const selectedOrigin =
        typeof req.query.origin === "string" ? req.query.origin : "";
    const selectedVerification =
        typeof req.query.verification === "string"
            ? req.query.verification
            : "";
    const resolvedVerification =
        selectedVerification === "verified" ||
        selectedVerification === "unverified"
            ? selectedVerification
            : undefined;
    const selectedSearch =
        typeof req.query.search === "string"
            ? req.query.search.trim().slice(0, 120)
            : "";
    const selectedPriceCurrency =
        typeof req.query.priceCurrency === "string" &&
        ["usd", "robux", "percentage"].includes(req.query.priceCurrency)
            ? req.query.priceCurrency
            : "usd";
    const selectedPriceMin = parseOptionalNumber(req.query.priceMin);
    const selectedPriceMax = parseOptionalNumber(req.query.priceMax);
    const selectedSort =
        typeof req.query.sort === "string" &&
        ["relevance", "newest", "price-low", "price-high"].includes(
            req.query.sort,
        )
            ? req.query.sort
            : "relevance";
    const priceFilterActive =
        Number.isFinite(selectedPriceMin) ||
        Number.isFinite(selectedPriceMax) ||
        selectedSort === "price-low" ||
        selectedSort === "price-high";
    const selectedPage = parsePositiveInt(req.query.page, 1);
    const requestedView =
        typeof req.query.view === "string" ? req.query.view.toLowerCase() : "";
    const requestedPostId =
        typeof req.query.post === "string" ? req.query.post.trim() : "";
    const requestedApply = req.query.apply === "1";
    const allowedViews = new Set(["columns", "gallery", "list"]);
    const initialView =
        premiumState.active && allowedViews.has(requestedView)
            ? requestedView
            : "columns";

    // Discovery shelves are shared, read-only data. Load their reduced card
    // views in parallel with the main result and keep bookmarks out of the
    // cache key so every signed-in visitor can reuse the same shelf snapshot.
    const hasActiveFilterParams = Boolean(
        selectedSearch ||
        selectedCategory ||
        selectedFamily ||
        selectedRole ||
        selectedDestination ||
        selectedOrigin ||
        selectedVerification ||
        selectedAuthorId ||
        selectedPriceMin !== undefined ||
        selectedPriceMax !== undefined ||
        selectedSort !== "relevance" ||
        selectedPage > 1,
    );
    const browseMode = !hasActiveFilterParams && !requestedPostId;
    const audienceOption = selectedAudience || undefined;
    // Lane separation: the Studios (b2b) rail belongs to the unsegmented feed
    // and the Studios lane only. It never renders inside the Community or
    // Talent lanes, so those pages skip the b2b query entirely.
    const includeStudioRail = !audienceOption || audienceOption === "b2b";
    const browseDataPromise: Promise<MarketplaceBrowseData> = browseMode
        ? Promise.all([
              queryMarketplacePosts({
                  sort: "newest",
                  pageSize: 10,
                  audience: audienceOption,
                  lightweight: true,
              }).catch(() => null),
              queryMarketplacePosts({
                  category: "hiring",
                  sort: "relevance",
                  pageSize: 10,
                  audience: audienceOption,
                  lightweight: true,
              }).catch(() => null),
              queryMarketplacePosts({
                  category: "for-hire",
                  sort: "relevance",
                  pageSize: 10,
                  audience: audienceOption,
                  lightweight: true,
              }).catch(() => null),
              includeStudioRail
                  ? queryMarketplacePosts({
                        audience: "b2b",
                        sort: "relevance",
                        pageSize: 10,
                        lightweight: true,
                    }).catch(() => null)
                  : Promise.resolve(null),
              SHOW_ASSET_RAIL
                  ? queryAssetListings({ sort: "popular", pageSize: 8 }).catch(
                        () => null,
                    )
                  : Promise.resolve(null),
              Prisma.portfolio
                  .findMany({
                      where: { isPublic: true, status: "Approved" },
                      take: 8,
                      orderBy: { publishedAt: "desc" },
                      include: { _count: { select: { likes: true } } },
                  })
                  .catch(() => []),
          ]).then(
              ([
                  freshRes,
                  hiringRes,
                  forHireRes,
                  studioRes,
                  assetRes,
                  rows,
              ]) => ({
                  railFresh: freshRes?.posts ?? [],
                  railHiring: hiringRes?.posts ?? [],
                  railForHire: forHireRes?.posts ?? [],
                  railStudios: studioRes?.posts ?? [],
                  railAssets: assetRes?.listings ?? [],
                  railCreators: rows.map((row) => ({
                      slug: row.slug,
                      title: sanitizeUserText(
                          row.title ?? "Untitled Portfolio",
                      ),
                      focus: (row.focusAreas ?? []).slice(0, 2).join(", "),
                      likes: row._count?.likes ?? 0,
                      thumbnailUrl:
                          row.thumbnailUrl &&
                          /^https?:\/\//i.test(row.thumbnailUrl)
                              ? row.thumbnailUrl
                              : null,
                  })),
              }),
          )
        : Promise.resolve({
              railFresh: [],
              railHiring: [],
              railForHire: [],
              railStudios: [],
              railAssets: [],
              railCreators: [],
          });
    const orgDirectoryPromise = queryOrgDirectory({
        role: selectedRole || undefined,
        family: selectedFamily || undefined,
        search: selectedSearch || undefined,
        limit: 8,
    }).catch(() => []);

    let filters;
    let result;
    let requestedPost: MarketplacePostView | null = null;
    let browseData: MarketplaceBrowseData;
    let requestedInsights: any = null;
    try {
        [[filters, result], requestedPost, browseData] = await Promise.all([
            readMarketplaceFeed(
                {
                    page: selectedPage,
                    pageSize: 12,
                    authorId: selectedAuthorId || undefined,
                    destination: selectedDestination || undefined,
                    role: selectedRole || undefined,
                    family: selectedFamily
                        ? (selectedFamily as
                              | "engineering"
                              | "art"
                              | "design"
                              | "audio"
                              | "words"
                              | "growth")
                        : undefined,
                    origin: selectedOrigin || undefined,
                    category: selectedCategory || undefined,
                    audience: selectedAudience || undefined,
                    verification: resolvedVerification,
                    search: selectedSearch || undefined,
                    priceCurrency: priceFilterActive
                        ? (selectedPriceCurrency as
                              | "usd"
                              | "robux"
                              | "percentage")
                        : undefined,
                    priceMin: selectedPriceMin,
                    priceMax: selectedPriceMax,
                    sort: selectedSort as
                        | "relevance"
                        | "newest"
                        | "price-low"
                        | "price-high",
                    // Trust, portfolio, premium, and audience signals are part
                    // of the browse card, so this surface needs the full view.
                    lightweight: false,
                },
                bookmarkIds,
            ),
            requestedPostId
                ? fetchMarketplacePostById(requestedPostId, bookmarkIds)
                : Promise.resolve(null),
            browseDataPromise,
        ]);
    } catch (error) {
        console.error("Failed to load marketplace:", error);
        return res.status(500).send(
            renderPage({
                title: "Marketplace",
                body: renderSection({
                    title: "Marketplace unavailable",
                    subtitle:
                        "We hit an error loading listings. Please try again in a moment.",
                    body: `<pre style="white-space:pre-wrap;color:#ff7373;">${escapeHtml(
                        String(error),
                    )}</pre>`,
                    tone: "surface",
                }),
                sessionUser,
                showStaffNav,
            }),
        );
    }
    if (requestedPost) {
        requestedInsights = await getMarketplaceInsights({
            postId: requestedPost.id,
            requesterId: session?.user?.id ?? null,
        }).catch(() => null);
    }

    // ---- redaction choke point ------------------------------------------
    // Every card, rail, feature slab, spotlight and the #marketplace-initial-data
    // payload below all read from these four values, so redacting here covers
    // the HTML and the JSON in one place. The listing cache hands back shared
    // objects, so the redactors return copies and never mutate in place.
    if (viewer.isPublic) {
        const identities = await buildPublicIdentityMap([
            ...result.posts.map((post) => post.author?.id),
            ...browseData.railFresh.map((post) => post.author?.id),
            ...browseData.railHiring.map((post) => post.author?.id),
            ...browseData.railForHire.map((post) => post.author?.id),
            ...browseData.railStudios.map((post) => post.author?.id),
            requestedPost?.author?.id,
        ]);
        result = {
            ...result,
            posts: redactMarketplacePostsForPublic(result.posts, identities),
        };
        browseData = {
            ...browseData,
            railFresh: redactMarketplacePostsForPublic(
                browseData.railFresh,
                identities,
            ),
            railHiring: redactMarketplacePostsForPublic(
                browseData.railHiring,
                identities,
            ),
            railForHire: redactMarketplacePostsForPublic(
                browseData.railForHire,
                identities,
            ),
            railStudios: redactMarketplacePostsForPublic(
                browseData.railStudios,
                identities,
            ),
        };
        requestedPost = requestedPost
            ? redactMarketplacePostForPublic(requestedPost, identities)
            : null;
        // `destinations[].id` is a Discord guild id. The filter is dropped
        // rather than tokenised, so no guild id reaches the option list or the
        // initial-data payload.
        filters = { ...filters, destinations: [] };
    }

    if (requestedPost) {
        emitListingDetailView({
            req,
            userId: viewer.userId,
            listingId: requestedPost.id,
            listingKind: "marketplace_post",
        });
    }

    const liveStatsPromise = fetchMarketplaceLiveStats(result.total).catch(
        () => ({
            activeListings: result.total,
            verifiedCreators: 0,
            protectedDeals: 0,
            averageResponse: "Collecting",
            completedProjects: 0,
        }),
    );

    const {
        railFresh,
        railHiring,
        railForHire,
        railStudios,
        railAssets,
        railCreators,
    } = browseData;

    const liveStats = await liveStatsPromise;

    const baseRoleLabels: Record<string, string> = {
        ...(filters.roleLabels ?? {}),
    };
    for (const key of SKILL_ROLE_KEYS) {
        if (!baseRoleLabels[key]) {
            baseRoleLabels[key] = getSkillRoleLabel(key);
        }
    }
    const baseRoleKeys = Object.keys(baseRoleLabels);

    const sessionDiscriminator = session?.user?.discriminator;
    const sessionIsStubDiscriminator =
        !sessionDiscriminator ||
        sessionDiscriminator === "0" ||
        sessionDiscriminator === "0000";
    // Only the account that can actually open a deal room gets its own contact
    // baked into the page; public viewers get no identity of any kind.
    const applicantDefault =
        session && viewer.canInteract
            ? `${session.user.username}${sessionIsStubDiscriminator ? "" : `#${sessionDiscriminator}`}`
            : "";
    const nextAction = await nextActionPromise;
    const ownsListing = await ownsListingPromise;
    const nextActionPanel = nextAction
        ? `<section class="panel next-action-panel">
            <div>
                <div class="subtle">Where you are now - ${escapeHtml(nextAction.state)}</div>
                <h2>${escapeHtml(nextAction.title)}</h2>
                <p class="subtle">${escapeHtml(nextAction.body)}</p>
            </div>
            <a class="apply-button" href="${escapeHtml(nextAction.href)}">${escapeHtml(nextAction.ctaLabel)}</a>
        </section>`
        : "";

    const initialFilters = {
        ...filters,
        roleLabels: baseRoleLabels,
        roles: baseRoleKeys,
    };
    const initialData = {
        filters: initialFilters,
        result,
        premium: premiumState,
        experimentalEnabled,
        bookmarks: bookmarkIds ? Array.from(bookmarkIds) : [],
        sessionUserId: viewer.canInteract ? (session?.user?.id ?? null) : null,
        canModerateAny: isMarketplaceStaff,
        // Public viewers get a server-rendered, redacted page only: the client
        // never re-fetches listings from the JSON API for them, because that
        // response is not redacted.
        publicViewer: viewer.isPublic,
        signInUrl: `/login/start?redirect=${encodeURIComponent(marketplaceSignInRedirect)}`,
        applicantDefault,
        actionIcons: CARD_ACTION_ICONS,
        selected: {
            // Both carry Discord ids when set, so neither is echoed back to a
            // public viewer even when the request supplied one.
            authorId: viewer.isPublic ? "" : selectedAuthorId,
            destination: viewer.isPublic ? "" : selectedDestination,
            role: selectedRole,
            family: selectedFamily,
            category: selectedCategory,
            audience: selectedAudience,
            origin: selectedOrigin,
            verification: selectedVerification,
            search: selectedSearch,
            priceCurrency: selectedPriceCurrency,
            priceMin: selectedPriceMin ?? "",
            priceMax: selectedPriceMax ?? "",
            sort: selectedSort,
            page: selectedPage,
            view: initialView,
        },
    };
    const initialCards = result.posts
        .map((post) =>
            renderMarketplaceCard(post, {
                allowBookmark: premiumState.active,
                experimentalEnabled,
                canRemove:
                    isMarketplaceStaff || post.author.id === session?.user?.id,
                showDiscordLink:
                    isMarketplaceStaff || post.author.id === session?.user?.id,
            }),
        )
        .join("");
    const requestedPostCard =
        requestedPost && !requestedApply
            ? renderMarketplaceCard(requestedPost, {
                  allowBookmark: premiumState.active,
                  experimentalEnabled,
                  canRemove:
                      isMarketplaceStaff ||
                      requestedPost.author.id === session?.user?.id,
                  showDiscordLink:
                      isMarketplaceStaff ||
                      requestedPost.author.id === session?.user?.id,
              })
            : "";

    const destinationOptions = filters.destinations
        .map((option) => {
            const selected =
                selectedDestination && option.id === selectedDestination
                    ? " selected"
                    : "";
            return `<option value="${escapeHtml(option.id)}"${selected}>${escapeHtml(option.name)}</option>`;
        })
        .join("");
    const roleOptions = baseRoleKeys
        .map((role) => {
            const label = baseRoleLabels?.[role] ?? role;
            const selected =
                selectedRole && role === selectedRole ? " selected" : "";
            return `<option value="${escapeHtml(role)}"${selected}>${escapeHtml(label)}</option>`;
        })
        .join("");
    const categoryOptions = filters.categories
        .map((category) => {
            const label = formatCategoryLabel(category);
            const selected =
                selectedCategory && category === selectedCategory
                    ? " selected"
                    : "";
            return `<option value="${escapeHtml(category)}"${selected}>${escapeHtml(label)}</option>`;
        })
        .join("");
    const originOptions = filters.origins
        .map((origin) => {
            const selected =
                selectedOrigin && origin === selectedOrigin ? " selected" : "";
            return `<option value="${escapeHtml(origin)}"${selected}>${escapeHtml(origin)}</option>`;
        })
        .join("");
    const verificationOptions = [
        { value: "verified", label: "Skill verified" },
        // Exact verification language: unverified creators may never have
        // applied, so this must not imply a review is underway.
        { value: "unverified", label: "Not yet verified" },
    ]
        .map((option) => {
            const selected =
                selectedVerification && option.value === selectedVerification
                    ? " selected"
                    : "";
            return `<option value="${escapeHtml(option.value)}"${selected}>${escapeHtml(option.label)}</option>`;
        })
        .join("");
    const familyOptions = [
        { value: "engineering", label: "Engineering" },
        { value: "art", label: "Art & 3D" },
        { value: "design", label: "Design" },
        { value: "audio", label: "Audio" },
        { value: "words", label: "Writing" },
        { value: "growth", label: "Growth" },
    ]
        .map((option) => {
            const selected = selectedFamily === option.value ? " selected" : "";
            return `<option value="${escapeHtml(option.value)}"${selected}>${escapeHtml(option.label)}</option>`;
        })
        .join("");
    const sortOptions = [
        { value: "relevance", label: "Recommended" },
        { value: "newest", label: "Newest" },
        { value: "price-low", label: "Price: low to high" },
        { value: "price-high", label: "Price: high to low" },
    ]
        .map((option) => {
            const selected = selectedSort === option.value ? " selected" : "";
            return `<option value="${escapeHtml(option.value)}"${selected}>${escapeHtml(option.label)}</option>`;
        })
        .join("");
    const currencyOptions = [
        { value: "usd", label: "USD" },
        { value: "robux", label: "Robux" },
        { value: "percentage", label: "Revenue %" },
    ]
        .map((option) => {
            const selected =
                selectedPriceCurrency === option.value ? " selected" : "";
            return `<option value="${escapeHtml(option.value)}"${selected}>${escapeHtml(option.label)}</option>`;
        })
        .join("");
    const trendingRoleScores = new Map<
        string,
        { label: string; score: number }
    >();
    const discoveryPosts = [
        ...result.posts,
        ...railForHire,
        ...railHiring,
        ...railStudios,
        ...railFresh,
    ];
    for (const post of discoveryPosts) {
        if (!post.role || !post.roleLabel) continue;
        const current = trendingRoleScores.get(post.role) ?? {
            label: post.roleLabel,
            score: 0,
        };
        current.score +=
            10 +
            (post.signals?.responses ?? 0) * 2 +
            (post.signals?.deals ?? 0) * 4 +
            (post.boost?.active ? 3 : 0);
        trendingRoleScores.set(post.role, current);
    }
    const trendingRoles = Array.from(trendingRoleScores.entries())
        .sort((left, right) => right[1].score - left[1].score)
        .slice(0, 6);
    const listingCount = result.total.toLocaleString("en-US");
    const rangeStart = result.total
        ? (result.page - 1) * result.pageSize + 1
        : 0;
    const rangeEnd = result.total
        ? Math.min(result.total, result.page * result.pageSize)
        : 0;
    const resultsLabel = result.total
        ? `Showing ${rangeStart}-${rangeEnd} of ${listingCount} listings`
        : "No listings match your filters yet.";
    // Segment pages carry the audience in the PATH; keep pagination/view links on
    // the same segment path so the room is preserved as you page through.
    const marketplaceBasePath = segment
        ? `/marketplace/${segment}`
        : "/marketplace";
    // Honest label: the chip scores rank by presence + light activity, which
    // is a browse aid, not a measured trend. No fake-popularity framing.
    const trendingChips = trendingRoles.length
        ? `<div class="mh-trending" aria-label="Browse by role">
            <span>Browse by role</span>
            <div>${trendingRoles
                .map(
                    ([role, entry]) =>
                        `<a href="${marketplaceBasePath}?role=${encodeURIComponent(role)}">${escapeHtml(entry.label)}</a>`,
                )
                .join("")}</div>
        </div>`
        : "";
    // Recovery chips for the empty state. trendingRoles is only populated in
    // browse mode (its scores come from the discovery rails), so on a directly
    // loaded filtered URL that returns nothing it would be empty, exactly the
    // dead-end the chips exist for. Fall back to the role facet list, which is
    // always available, so a broaden-your-search affordance is always offered.
    const emptyRoleChips: Array<{ role: string; label: string }> =
        trendingRoles.length
            ? trendingRoles.map(([role, entry]) => ({
                  role,
                  label: entry.label,
              }))
            : Object.entries(filters.roleLabels ?? {})
                  .slice(0, 6)
                  .map(([role, label]) => ({ role, label: String(label) }));
    const emptyRoleChipsLabel = "Browse by role";
    const activeAdvancedFilterCount = [
        selectedDestination,
        selectedRole,
        selectedFamily,
        selectedVerification,
        selectedOrigin,
        selectedPriceMin !== undefined ? "min" : "",
        selectedPriceMax !== undefined ? "max" : "",
        selectedSort !== "relevance" ? selectedSort : "",
    ].filter(Boolean).length;
    // Hiring stays within the current audience. Assets opens the asset catalog.
    const modeLinks = [
        {
            label: "Talent",
            href: "/marketplace/talent",
            active: segment === "talent" && selectedCategory !== "hiring",
        },
        {
            label: "Studios",
            href: "/marketplace/studios",
            active: segment === "studios" && selectedCategory !== "hiring",
        },
        {
            label: "Hiring",
            href: `${marketplaceBasePath}?category=hiring`,
            active: selectedCategory === "hiring",
        },
        {
            label: "Community",
            href: "/marketplace/community",
            active: segment === "community" && selectedCategory !== "hiring",
        },
        { label: "Assets", href: "/marketplace/assets", active: false },
    ];
    const buildMarketplaceQuery = (overrides: {
        view?: string;
        page?: number;
    }) => {
        const params = new URLSearchParams();
        if (selectedAuthorId) params.set("authorId", selectedAuthorId);
        if (selectedDestination) params.set("destination", selectedDestination);
        if (selectedRole) params.set("role", selectedRole);
        if (selectedFamily) params.set("family", selectedFamily);
        if (selectedCategory) params.set("category", selectedCategory);
        // Only carry audience as a query param when it's NOT route-forced.
        if (selectedAudience && !forcedAudience)
            params.set("audience", selectedAudience);
        if (selectedOrigin) params.set("origin", selectedOrigin);
        if (selectedVerification)
            params.set("verification", selectedVerification);
        if (selectedSearch) params.set("search", selectedSearch);
        if (selectedPriceCurrency !== "usd")
            params.set("priceCurrency", selectedPriceCurrency);
        if (selectedPriceMin !== undefined)
            params.set("priceMin", String(selectedPriceMin));
        if (selectedPriceMax !== undefined)
            params.set("priceMax", String(selectedPriceMax));
        if (selectedSort !== "relevance") params.set("sort", selectedSort);
        if (typeof overrides.page === "number") {
            params.set("page", String(overrides.page));
        }
        if (overrides.view) {
            params.set("view", overrides.view);
        }
        const query = params.toString();
        return query ? `?${query}` : "";
    };
    const viewToggle = premiumState.active
        ? `
        <div class="marketplace-view-toggle" data-premium="${
            premiumState.active ? "true" : "false"
        }">
            <span>View</span>
            <div class="vd-seg" role="group" aria-label="Listing view style">
                <a class="${initialView === "columns" ? "is-active" : ""}" href="${marketplaceBasePath}${buildMarketplaceQuery(
                    {
                        view: "columns",
                        page: 1,
                    },
                )}" data-marketplace-view="columns"${
                    premiumState.active ? "" : ' aria-disabled="true"'
                }>${UI_ICONS.board}<span class="vd-seg__label">Columns</span></a>
                <a class="${initialView === "gallery" ? "is-active" : ""}" href="${marketplaceBasePath}${buildMarketplaceQuery(
                    {
                        view: "gallery",
                        page: 1,
                    },
                )}" data-marketplace-view="gallery"${
                    premiumState.active ? "" : ' aria-disabled="true"'
                }>${UI_ICONS.grid}<span class="vd-seg__label">Gallery</span></a>
                <a class="${initialView === "list" ? "is-active" : ""}" href="${marketplaceBasePath}${buildMarketplaceQuery(
                    {
                        view: "list",
                        page: 1,
                    },
                )}" data-marketplace-view="list"${
                    premiumState.active ? "" : ' aria-disabled="true"'
                }>${UI_ICONS.list}<span class="vd-seg__label">List</span></a>
            </div>
        </div>
    `
        : "";

    // Posting is an interaction, so it points at sign-in for public viewers.
    const postListingHref = viewer.canInteract
        ? "/marketplace/create"
        : `/login/start?redirect=${encodeURIComponent("/marketplace/create")}`;
    const postListingLabel = viewer.canInteract
        ? "Post a listing"
        : "Sign in to post";
    // No standalone sign-in panel on the browse page. The prompt belongs at the
    // point of interaction only (the CTA above, the per-card apply path, and
    // BOOT.signInUrl), never as a block a visitor meets before browsing.

    const heroTitle = segment
        ? SEGMENT_COPY[segment].title
        : "Find the right creator.";
    const heroBlurb = segment
        ? SEGMENT_COPY[segment].blurb
        : "Search creators, studios, and open roles. Every hire runs through a protected deal.";
    const hero = `
        <header class="mh-masthead">
            <div class="mh-masthead__row">
                <div class="mh-masthead__title">
                    <span class="mh-masthead__eyebrow">${segment ? escapeHtml(SEGMENT_COPY[segment].eyebrow) : "Creator marketplace"}</span>
                    <h1>${escapeHtml(heroTitle)}</h1>
                    <p>${escapeHtml(heroBlurb)}</p>
                </div>
                <div class="mh-masthead__actions">
                    <a class="button button-secondary button-md" href="${escapeHtml(postListingHref)}">${escapeHtml(postListingLabel)}</a>
                    <a class="mh-safety-link" href="/marketplace/hiring">${UI_ICONS.shield}<span>How protected hiring works</span></a>
                </div>
            </div>
        </header>
    `;
    // Sellers only: never shown to anonymous visitors or to signed-in buyers
    // without a listing of their own (Premium stays out of the buyer journey).
    const premiumDiscoveryPrompt =
        premiumState.active || !session || !ownsListing
            ? ""
            : renderPremiumPrompt({
              eyebrow: "Premium marketplace preview",
              title: "Save listings and choose how you browse",
              body: "Premium adds bookmarks, gallery and list views, priority placement for your listings, custom listing accents, and private stats on who is interested.",
              features: [
                  "Save up to 25 listings",
                  "Switch between three marketplace views",
                  "See who is showing interest in your own listings",
              ],
              secondaryHref: "/profile/growth-studio",
              secondaryLabel: "Preview Growth Studio",
          });

    const filtersSection = `
        <section class="marketplace-command-surface" id="marketplace-filters" aria-label="Marketplace search and filters">
        <form class="marketplace-filter-grid" id="marketplace-filter-form" method="GET" action="${marketplaceBasePath}">
            <input type="hidden" name="page" value="1" />
            <input type="hidden" name="view" id="marketplace-view-field" value="${escapeHtml(initialView)}" />
            <div class="marketplace-command-bar">
                <nav class="marketplace-modebar" aria-label="Marketplace modes">
                    ${modeLinks
                        .map(
                            (mode) =>
                                `<a class="marketplace-mode${mode.active ? " is-active" : ""}" href="${escapeHtml(mode.href)}"${mode.active ? ' aria-current="page"' : ""}>${escapeHtml(mode.label)}</a>`,
                        )
                        .join("")}
                </nav>
                <label class="marketplace-filter marketplace-filter-search">
                    <span class="sr-only">Search creators, skills, studios, or jobs</span>
                    <div class="marketplace-search-combobox">
                        <span class="marketplace-search-icon" aria-hidden="true">${FILTER_ICONS.search}</span>
                        <input type="search" id="marketplace-filter-search" name="search" placeholder="Search marketplace" value="${escapeHtml(selectedSearch)}" autocomplete="off" aria-autocomplete="list" aria-controls="marketplace-search-suggestions" aria-expanded="false" aria-keyshortcuts="/" />
                        <span class="marketplace-search-key" aria-hidden="true">/</span>
                        <div class="marketplace-search-suggestions" id="marketplace-search-suggestions" role="listbox" hidden></div>
                    </div>
                </label>
                <button type="submit" class="marketplace-search-submit">Search</button>
                <button type="button" class="marketplace-filter-toggle" id="marketplace-filter-toggle" aria-expanded="${activeAdvancedFilterCount ? "true" : "false"}" aria-controls="marketplace-filter-drawer">
                    <span aria-hidden="true">${FILTER_ICONS.filters}</span>
                    <span>Filters</span>
                    ${activeAdvancedFilterCount ? `<strong>${activeAdvancedFilterCount}</strong>` : ""}
                </button>
            </div>
            <div class="marketplace-filter-drawer" id="marketplace-filter-drawer"${activeAdvancedFilterCount ? "" : " hidden"}>
            <label class="marketplace-filter">
                <span class="filter-label">
                    <span class="filter-icon" aria-hidden="true">${FILTER_ICONS.destination}</span>
                    <span>Server</span>
                </span>
                <select id="marketplace-filter-destination" data-select-panel name="destination">
                    <option value="">Any server</option>
                    ${destinationOptions}
                </select>
            </label>
            <label class="marketplace-filter">
                <span class="filter-label">
                    <span class="filter-icon" aria-hidden="true">${FILTER_ICONS.role}</span>
                    <span>Role</span>
                </span>
                <select id="marketplace-filter-role" data-select-panel name="role">
                    <option value="">All roles</option>
                    ${roleOptions}
                </select>
            </label>
            <label class="marketplace-filter">
                <span class="filter-label">
                    <span class="filter-icon" aria-hidden="true">${FILTER_ICONS.category}</span>
                    <span>Skill</span>
                </span>
                <select id="marketplace-filter-family" data-select-panel name="family">
                    <option value="">All skills</option>
                    ${familyOptions}
                </select>
            </label>
            <label class="marketplace-filter">
                <span class="filter-label">
                    <span class="filter-icon" aria-hidden="true">${FILTER_ICONS.category}</span>
                    <span>Category</span>
                </span>
                <select id="marketplace-filter-category" data-select-panel name="category">
                    <option value="">All categories</option>
                    ${categoryOptions}
                </select>
            </label>
            <label class="marketplace-filter">
                <span class="filter-label">
                    <span class="filter-icon" aria-hidden="true">${FILTER_ICONS.verification}</span>
                    <span>Verification</span>
                </span>
                <select id="marketplace-filter-verification" data-select-panel name="verification">
                    <option value="">Any verification</option>
                    ${verificationOptions}
                </select>
            </label>
            <label class="marketplace-filter">
                <span class="filter-label">
                    <span class="filter-icon" aria-hidden="true">${FILTER_ICONS.origin}</span>
                    <span>Source</span>
                </span>
                <select id="marketplace-filter-origin" data-select-panel name="origin">
                    <option value="">Any source</option>
                    ${originOptions}
                </select>
            </label>
            <fieldset class="marketplace-budget-filter">
                <legend>Budget</legend>
                <label>
                    <span>Currency</span>
                    <select id="marketplace-filter-price-currency" data-select-panel name="priceCurrency">
                        ${currencyOptions}
                    </select>
                </label>
                <div class="marketplace-budget-range">
                    <label>
                        <span>Minimum</span>
                        <input type="number" id="marketplace-filter-price-min" name="priceMin" min="0" step="any" inputmode="decimal" placeholder="Any" value="${selectedPriceMin ?? ""}" />
                    </label>
                    <label>
                        <span>Maximum</span>
                        <input type="number" id="marketplace-filter-price-max" name="priceMax" min="0" step="any" inputmode="decimal" placeholder="Any" value="${selectedPriceMax ?? ""}" />
                    </label>
                </div>
            </fieldset>
            <label class="marketplace-filter">
                <span class="filter-label">
                    <span class="filter-icon" aria-hidden="true">${FILTER_ICONS.filters}</span>
                    <span>Sort by</span>
                </span>
                <select id="marketplace-filter-sort" data-select-panel name="sort">
                    ${sortOptions}
                </select>
            </label>
            <div class="marketplace-filter-actions">
                <button type="submit" class="apply-button">Show results</button>
                <button type="button" class="ghost-button" id="marketplace-clear-filters">Clear filters</button>
                <span id="marketplace-filter-status" class="marketplace-filter-status" aria-live="polite"></span>
            </div>
            </div>
        </form>
        </section>
    `;

    // Only surface metrics that carry a genuine, non-zero value. Empty or
    // still-collecting figures are dropped entirely rather than shown as "0"
    // (§10, no dead stats, no fake engagement).
    const liveStatItems = [
        liveStats.activeListings > 0
            ? {
                  label: "Active listings",
                  value: liveStats.activeListings.toLocaleString("en-US"),
              }
            : null,
        liveStats.verifiedCreators > 0
            ? {
                  label: "Verified creators",
                  value: liveStats.verifiedCreators.toLocaleString("en-US"),
              }
            : null,
        liveStats.protectedDeals > 0
            ? {
                  // The count includes unfunded offer-stage rooms, so the
                  // label says "started", never a completion claim.
                  label: "Deals started",
                  value: liveStats.protectedDeals.toLocaleString("en-US"),
              }
            : null,
        liveStats.averageResponse && liveStats.averageResponse !== "Collecting"
            ? { label: "Avg. response", value: liveStats.averageResponse }
            : null,
        liveStats.completedProjects > 0
            ? {
                  label: "Completed projects",
                  value: liveStats.completedProjects.toLocaleString("en-US"),
              }
            : null,
    ].filter((item): item is { label: string; value: string } => Boolean(item));
    const liveStatsBlock = liveStatItems.length
        ? `<dl class="mh-live-stats" data-count="${liveStatItems.length}">
                ${liveStatItems
                    .map(
                        (item) =>
                            `<div><dt>${escapeHtml(item.label)}</dt><dd>${escapeHtml(item.value)}</dd></div>`,
                    )
                    .join("")}
            </dl>`
        : "";
    const discoveryMeta = `
        <section class="mh-discovery-meta" aria-label="Live marketplace summary">
            ${trendingChips}
            ${liveStatsBlock}
            <a class="mh-trust-ribbon" href="/marketplace/hiring">
                <span aria-hidden="true">${UI_ICONS.shield}</span>
                <span><strong>Hire with protected funds.</strong> Delivery is recorded, and staff can step in if there is a dispute.</span>
                ${UI_ICONS.chevronRight}
            </a>
        </section>
    `;

    const renderSpotlight = (post: MarketplacePostView, showApply: boolean) => {
        const roleLabel = post.roleLabel ?? post.role ?? "Role not specified";
        const categoryLabel =
            post.categoryLabel ??
            formatCategoryLabel(post.category) ??
            post.intentLabel ??
            "";
        const paymentSummary = post.paymentSummary || "Payment on request";
        const headline =
            post.headline || categoryLabel || post.intentLabel || "Listing";
        const linkWithDeveloper = true;
        const actionLabel =
            post.category === "for-hire" ? "Hire safely" : "Apply safely";
        const submitLabel = "Open deal room";
        const paymentMethodTags = (
            post.payment?.methods?.length
                ? post.payment.methods
                : post.payment?.method
                  ? [post.payment.method]
                  : []
        )
            .map(
                (method) =>
                    `<span class="preview-chip muted">${escapeHtml(method)}</span>`,
            )
            .join("");

        const tags = [
            categoryLabel
                ? `<span class="preview-chip marketplace-intent-chip">${escapeHtml(categoryLabel)}</span>`
                : "",
            post.category === "for-hire" && post.verification === "verified"
                ? '<span class="preview-chip verification-chip verified">Skill verified</span>'
                : "",
            post.role || post.roleLabel
                ? renderSkillRoleBadge({
                      key: post.role ?? post.roleLabel ?? "",
                      label: post.roleLabel ?? post.role ?? "",
                      size: "sm",
                  })
                : `<span class="preview-chip muted">${escapeHtml(roleLabel)}</span>`,
            paymentMethodTags,
        ]
            .filter(Boolean)
            .join("");

        // A protected deal room needs a real, linked account on both sides, so
        // the form is replaced by the sign-in step for public viewers.
        const requiresLoginForLinkedFlow =
            linkWithDeveloper && !viewer.canInteract;
        const linkedFlowLoginUrl = `/login/start?redirect=${encodeURIComponent(
            `/marketplace?post=${post.id}&apply=1`,
        )}`;
        const applyForm =
            showApply && !post.flagged
                ? requiresLoginForLinkedFlow
                    ? `
        <div class="marketplace-apply-fallback">
            <p class="subtle">Sign in with Discord to open a protected deal room.</p>
            <a class="apply-button" href="${escapeHtml(linkedFlowLoginUrl)}">Sign in to continue</a>
        </div>
      `
                    : `
        <form class="marketplace-apply-fallback" method="POST" action="/api/marketplace/apply">
            <input type="hidden" name="postId" value="${escapeHtml(post.id)}" />
            <input type="hidden" name="authorId" value="${escapeHtml(post.author.id)}" />
            ${
                linkWithDeveloper
                    ? `
            <p class="subtle">Your signed-in profile is used automatically. The button below opens the protected deal room.</p>
            <input type="hidden" name="applicant" value="${escapeHtml(applicantDefault)}" />
            `
                    : `
            <label>
                <span>Your Discord username or contact</span>
                <input type="text" name="applicant" placeholder="Example: VinDevs#0001" required />
            </label>
            `
            }
            <label>
                <span>Role requested</span>
                <input type="text" name="hiringRole" placeholder="${escapeHtml(roleLabel)}" />
            </label>
            <label>
                <span>Optional note</span>
                <textarea name="note" rows="4" placeholder="Add anything else, like your availability."></textarea>
            </label>
            <button class="apply-button" type="submit">${escapeHtml(submitLabel)}</button>
        </form>
      `
                : "";

        return renderSection({
            title: post.title,
            // Buyer surface: the author tag only, never the raw Discord id
            // (renderSection escapes the subtitle itself).
            subtitle: post.author.tag,
            tone: "surface",
            className: "marketplace-panel marketplace-panel-spotlight",
            body: `
        <div class="marketplace-spotlight">
            <div class="marketplace-spotlight-meta">
                <span class="marketplace-card-eyebrow">${escapeHtml(headline)}</span>
                <div class="marketplace-card-badges">
                    ${post.premium?.active ? premiumTagMarkup() : ""}
                    ${post.flagged ? '<span class="badge warning">Safety review</span>' : ""}
                </div>
            </div>
            ${tags ? `<div class="marketplace-detail-tags u-row-8">${tags}</div>` : ""}
            ${
                post.thumbnailUrl
                    ? `<div class="marketplace-card-media marketplace-card-media--spotlight"><img src="${escapeHtml(
                          post.thumbnailUrl,
                      )}" alt="${escapeHtml(post.title)}" loading="lazy" /></div>`
                    : ""
            }
            <div class="marketplace-detail-grid">
                <div class="meta-card">
                    <span class="marketplace-detail-label">Role</span>
                    <strong>${escapeHtml(roleLabel)}</strong>
                    <span class="marketplace-detail-subtext">${escapeHtml(categoryLabel)}</span>
                </div>
                <div class="meta-card">
                    <span class="marketplace-detail-label">Payment</span>
                    <strong>${escapeHtml(paymentSummary)}</strong>
                </div>
                ${
                    post.deliveryCount > 0
                        ? `<div class="meta-card">
                    <span class="marketplace-detail-label">Shared to</span>
                    <strong>${escapeHtml(`${post.deliveryCount.toLocaleString("en-US")} server${post.deliveryCount === 1 ? "" : "s"}`)}</strong>
                </div>`
                        : ""
                }
                ${
                    post.sourceGuildName
                        ? `<div class="meta-card">
                    <span class="marketplace-detail-label">Posted in</span>
                    <strong>${escapeHtml(post.sourceGuildName)}</strong>
                </div>`
                        : ""
                }
            </div>
            <div class="markdown-body">${renderMarkdown(post.description)}</div>
            ${renderIntelligenceCard(requestedInsights?.public?.intelligence)}
            ${
                post.portfolio
                    ? `<div class="marketplace-detail-portfolio" style="display:flex;">
                    <div><strong>${escapeHtml(
                        post.portfolio.title ??
                            (post.portfolio.external
                                ? "External showcase"
                                : "Portfolio"),
                    )}</strong></div>
                    <div>${escapeHtml(
                        post.portfolio.tagline ??
                            (post.portfolio.external
                                ? "Dedicated showcase link"
                                : "Attached showcase"),
                    )}</div>
                    <a href="${escapeHtml(
                        post.portfolio.url,
                    )}" target="_blank" rel="noopener">${
                        post.portfolio.external
                            ? "Open portfolio"
                            : "View portfolio"
                    }</a>
                </div>`
                    : ""
            }
            <div class="marketplace-spotlight-actions">
                ${post.flagged ? '<span class="marketplace-card-safety-hold">Hiring paused for safety review</span>' : `<a class="apply-button" href="/marketplace/hiring?listing=${encodeURIComponent(post.id)}&action=${post.category === "for-hire" ? "offer" : "apply"}">${escapeHtml(actionLabel)}</a>`}
                <div class="vd-toolbar">
                    <a class="vd-iconbtn" href="/marketplace?post=${escapeHtml(post.id)}" aria-label="View details" data-vd-tip="View details">${CARD_ACTION_ICONS.details}</a>
                    <button class="vd-iconbtn" type="button" data-spotlight-copy="/marketplace?post=${escapeHtml(post.id)}" aria-label="Share listing" data-vd-tip="Share listing">${CARD_ACTION_ICONS.share}</button>
                    ${post.messageUrl && (isMarketplaceStaff || post.author.id === session?.user?.id) ? `<a class="vd-iconbtn" href="${escapeHtml(post.messageUrl)}" target="_blank" rel="noopener" aria-label="Open in Discord" data-vd-tip="Open in Discord">${UI_ICONS.external}</a>` : ""}
                </div>
            </div>
            ${applyForm}
        </div>
      `,
        });
    };

    const spotlightSection = requestedPost
        ? renderSpotlight(requestedPost, requestedApply)
        : requestedPostId
          ? renderSection({
                title: "Listing not found",
                subtitle:
                    "The link you opened may have expired or been removed.",
                tone: "surface",
                className: "marketplace-panel marketplace-panel-spotlight",
                body: `<p class="subtle">Double-check the listing ID and try again.</p>`,
            })
          : "";

    // Organization discovery band, discoverable orgs matching the active
    // skill/type/search filters, surfaced as first-class result rows alongside
    // individual developers. Opt-in (discoverable) + self-contained; a failure
    // here must never break the core listings feed.
    const orgDirectory = await orgDirectoryPromise;
    // Styles live in discovery-hub.css (.mp-org-band*): neutral surface +
    // primary-accent hover, no gold (gold is Premium-only), scale spacing.
    const orgBand = orgDirectory.length
        ? `<div class="mp-org-band">
            <div class="mp-org-band__head">Organizations <span>${orgDirectory.length}</span></div>
            <div class="mp-org-band__grid">
                ${orgDirectory
                    .map((o) => {
                        const initials = (o.name || "O")
                            .split(/\s+/)
                            .map((p) => p[0])
                            .filter(Boolean)
                            .join("")
                            .slice(0, 2)
                            .toUpperCase();
                        const mark = o.logoUrl
                            ? `<span class="mp-org-card__mark" style="background-image:url('${escapeHtml(o.logoUrl)}')"></span>`
                            : `<span class="mp-org-card__mark">${escapeHtml(initials)}</span>`;
                        const skillChips = o.skillRoles
                            .slice(0, 3)
                            .map(
                                (s) =>
                                    `<span class="mp-org-card__skill">${escapeHtml(getSkillRoleLabel(s))}</span>`,
                            )
                            .join("");
                        const bits = [
                            o.kind.charAt(0).toUpperCase() + o.kind.slice(1),
                            `${o.memberCount} member${o.memberCount === 1 ? "" : "s"}`,
                            o.listingCount
                                ? `${o.listingCount} listing${o.listingCount === 1 ? "" : "s"}`
                                : "",
                        ].filter(Boolean);
                        return `<a class="mp-org-card" href="/orgs/${encodeURIComponent(o.slug)}">
                            ${mark}
                            <div>
                                <div class="mp-org-card__name">${escapeHtml(o.name)}${o.verified ? `<span class="mp-org-card__verified" role="img" aria-label="Verified organization" data-vd-tip="Verified organization">${STREAMLINE_ICONS.shieldCheck}</span>` : ""}</div>
                                <div class="mp-org-card__meta">${escapeHtml(bits.join(" - "))}</div>
                                ${skillChips ? `<div class="mp-org-card__skills">${skillChips}</div>` : ""}
                            </div>
                        </a>`;
                    })
                    .join("")}
            </div>
        </div>`
        : "";

    const listingsSection = renderSection({
        id: "marketplace-listings",
        title: selectedFamily
            ? `${formatCategoryLabel(selectedFamily)} listings`
            : selectedCategory
              ? `${formatCategoryLabel(selectedCategory)} listings`
              : "All listings",
        subtitle: "Every listing is reviewed before it appears here.",
        className: "marketplace-panel marketplace-panel-results",
        body: `
        ${orgBand}
        <div class="marketplace-results-meta">
            <span id="marketplace-results-count">${escapeHtml(resultsLabel)}</span>
            ${viewToggle}
        </div>
        <div id="marketplace-results" class="card-grid marketplace-grid" data-view="${escapeHtml(initialView)}">
            ${initialCards || ""}
        </div>
        <div id="marketplace-empty" class="mh-empty"${
            result.posts.length ? ' style="display:none;"' : ""
        }>
            <div class="mh-empty__inner">
                <span class="mh-empty__icon" aria-hidden="true">${STREAMLINE_ICONS.search}</span>
                <h3>No listings match these filters</h3>
                <p>Try a wider search, or clear a filter to see more listings.</p>
                ${
                    emptyRoleChips.length
                        ? `<div class="mh-empty__suggest">
                    <span class="mh-empty__suggest-label">${escapeHtml(emptyRoleChipsLabel)}</span>
                    <div class="mh-empty__chips">${emptyRoleChips
                        .map(
                            (chip) =>
                                `<a class="mh-empty__chip" href="${marketplaceBasePath}?role=${encodeURIComponent(chip.role)}">${escapeHtml(chip.label)}</a>`,
                        )
                        .join("")}</div>
                </div>`
                        : ""
                }
                <div class="mh-empty__actions">
                                        <a class="ghost-button" href="${escapeHtml(marketplaceBasePath)}">Clear all filters</a>
                    <a class="mh-empty__aside" href="${escapeHtml(postListingHref)}">${escapeHtml(viewer.canInteract ? "Or post a listing" : "Or sign in to post a listing")}</a>
                </div>
            </div>
        </div>
        <div class="pagination-controls">
            <button class="vd-iconbtn vd-iconbtn--box vd-iconbtn--lg" id="marketplace-prev" aria-label="Previous page" data-vd-tip="Previous page" ${
                result.hasPrevious ? "" : "disabled"
            }>${UI_ICONS.chevronLeft}</button>
            <span id="marketplace-pagination-label">Page ${result.page} of ${result.pageCount}</span>
            <button class="vd-iconbtn vd-iconbtn--box vd-iconbtn--lg" id="marketplace-next" aria-label="Next page" data-vd-tip="Next page" ${
                result.hasNext ? "" : "disabled"
            }>${UI_ICONS.chevronRight}</button>
        </div>
    `,
    });

    const dataScript = `<script type="application/json" id="marketplace-initial-data">${safeJson(
        initialData,
    )}</script>`;

    // ---- browse shelves: curiosity before the grid --------------------
    let browseSection = "";
    if (browseMode) {
        const poolSeen = new Set<string>();
        const uniquePool = [
            ...result.posts,
            ...railForHire,
            ...railHiring,
            ...railStudios,
            ...railFresh,
        ].filter((post) => {
            if (!post || post.flagged || poolSeen.has(post.id)) return false;
            poolSeen.add(post.id);
            return true;
        });
        const featureScore = (post: MarketplacePostView) => {
            const normalizedTitle = post.title.trim();
            const repeatedTitle = !isDiscoveryReadyTitle(normalizedTitle);
            return (
                (post.boost?.active ? 40 : 0) +
                (post.premium?.active ? 20 : 0) +
                (post.thumbnailUrl ? 18 : 0) +
                (post.portfolio ? 10 : 0) +
                Math.min(post.shortDescription.length, 160) / 20 +
                (post.signals?.deals ?? 0) * 6 +
                (post.signals?.responses ?? 0) * 2 +
                Math.min(post.signals?.views ?? 0, 30) / 3 -
                (repeatedTitle ? 120 : 0)
            );
        };
        // Main-grid records carry the full trust and portfolio enrichment;
        // shelf records intentionally use the reduced card path.
        const featureCandidates = result.posts.some(
            (post) => !post.flagged && isDiscoveryReadyTitle(post.title),
        )
            ? result.posts
            : uniquePool;
        const featurePost = [...featureCandidates]
            .filter(
                (post) => !post.flagged && isDiscoveryReadyTitle(post.title),
            )
            .sort((a, b) => featureScore(b) - featureScore(a))[0];
        const consumedListingIds = new Set<string>();
        if (featurePost) consumedListingIds.add(featurePost.id);
        const selectShelf = (posts: MarketplacePostView[], limit = 8) => {
            const localSeen = new Set<string>();
            const selection = posts
                .filter((post) => {
                    if (
                        !post ||
                        post.flagged ||
                        !isDiscoveryReadyTitle(post.title) ||
                        consumedListingIds.has(post.id) ||
                        localSeen.has(post.id)
                    ) {
                        return false;
                    }
                    localSeen.add(post.id);
                    return true;
                })
                .slice(0, limit);
            if (selection.length < 2) return [];
            selection.forEach((post) => consumedListingIds.add(post.id));
            return selection;
        };
        const freshCutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
        const freshPosts = railFresh.filter(
            (post) =>
                post.createdAt &&
                new Date(post.createdAt).getTime() > freshCutoff,
        );
        const creatorsStrip =
            railCreators.length >= 3
                ? `<section class="am-shelf" data-shelf="creators">
                        <header class="am-shelf__head">
                            <div>
                                <h2>Featured creators</h2>
                                <p>Staff-approved portfolios with current work and clear focus areas.</p>
                            </div>
                            <div class="am-shelf__tools">
                                <a class="am-shelf__all" href="/portfolios">See all${MH_RAIL_ICONS.arrowRight}</a>
                            </div>
                        </header>
                        <div class="am-creators">
                            ${railCreators
                                .map(
                                    (
                                        creator,
                                    ) => `<a class="am-creator" href="/portfolios/${encodeURIComponent(creator.slug)}">
                                        <span class="am-creator__avatar" aria-hidden="true">${creator.thumbnailUrl ? `<img src="${escapeHtml(creator.thumbnailUrl)}" alt="" loading="lazy" />` : escapeHtml((creator.title[0] ?? "V").toUpperCase())}</span>
                                        <span class="am-creator__meta">
                                            <strong>${escapeHtml(creator.title)}</strong>
                                            <span>${escapeHtml([creator.focus, creator.likes ? `${creator.likes} likes` : ""].filter(Boolean).join(" / ") || "New showcase")}</span>
                                        </span>
                                    </a>`,
                                )
                                .join("")}
                        </div>
                    </section>`
                : "";
        const browseParts = [
            featurePost
                ? renderMarketplaceFeature(featurePost, marketplaceBasePath)
                : "",
            renderMarketplaceRail({
                key: "hiring",
                title: "Open roles",
                subtitle: "Listings from people who are hiring.",
                posts: selectShelf(railHiring),
                basePath: marketplaceBasePath,
                seeAllHref: `${marketplaceBasePath}?category=hiring`,
            }),
            renderMarketplaceRail({
                key: "verified",
                title: "Recently verified",
                subtitle: "Creators with a confirmed VinDevs skill role.",
                posts: selectShelf(
                    railForHire.filter(
                        (post) => post.verification === "verified",
                    ),
                ),
                basePath: marketplaceBasePath,
                seeAllHref: `${marketplaceBasePath}?category=for-hire&verification=verified`,
            }),
            renderMarketplaceRail({
                key: "studios",
                title: "Studios",
                subtitle: "Studios and agencies taking on new projects.",
                posts: selectShelf(railStudios),
                basePath: "/marketplace/studios",
                seeAllHref: "/marketplace/studios",
            }),
            renderMarketplaceRail({
                key: "recommended",
                // No personalization exists on this shelf, so it never
                // claims "for you".
                title: "Recommended listings",
                subtitle:
                    "A mix of listings from across the marketplace.",
                posts: selectShelf(uniquePool),
                basePath: marketplaceBasePath,
            }),
            renderMarketplaceRail({
                key: "fresh",
                title: "Fresh this week",
                subtitle: "The newest approved listings on VinDevs.",
                posts: selectShelf(
                    freshPosts.length >= 2 ? freshPosts : railFresh,
                ),
                basePath: marketplaceBasePath,
                seeAllHref: `${marketplaceBasePath}?sort=newest`,
            }),
            creatorsStrip,
            SHOW_ASSET_RAIL ? renderPopularAssetsRail(railAssets) : "",
        ].filter(Boolean);
        browseSection = browseParts.length
            ? `<div class="mh-browse">${browseParts.join("\n")}</div>`
            : "";
    }

    const body = /* html */ `
        <link rel="stylesheet" href="/ux/asset-market.css?v=${ASSET_MARKET_VERSION}" />
        <link rel="stylesheet" href="/ux/discovery-hub.css?v=${DISCOVERY_HUB_VERSION}" />
        ${hero}
        <div class="marketplace-explore-surface">
            ${filtersSection}
            ${discoveryMeta}
            ${spotlightSection}
            ${browseSection}
            <div class="marketplace-shell">
                ${listingsSection}
            </div>
            ${premiumDiscoveryPrompt}
            ${nextActionPanel}
        </div>
        <div id="post-modal" class="modal">
            <div class="modal-backdrop"></div>
            <div class="modal-content marketplace-detail-modal">
                <div class="marketplace-detail-topbar">
                    <div class="marketplace-detail-eyebrow">
                        <span class="badge neutral" data-field="intent"></span>
                        <span class="marketplace-detail-date" data-field="posted"></span>
                    </div>
                    <button class="modal-close" type="button" aria-label="Close">&times;</button>
                </div>
                <header class="marketplace-detail-header">
                    <div>
                        <h3 data-field="title"></h3>
                        <p data-field="author"></p>
                    </div>
                    <div class="marketplace-card-badges" data-field="badges"></div>
                </header>
                <div class="marketplace-detail-tags u-row-8" data-field="tags"></div>
                <div class="marketplace-detail-grid">
                    <div class="meta-card">
                        <span class="marketplace-detail-label">Role</span>
                        <strong data-field="role"></strong>
                        <span class="marketplace-detail-subtext" data-field="category"></span>
                    </div>
                    <div class="meta-card">
                        <span class="marketplace-detail-label">Payment</span>
                        <strong data-field="payment-summary"></strong>
                        <ul class="marketplace-detail-payment" data-field="payment-details"></ul>
                    </div>
                    <div class="meta-card" data-field="reach-card">
                        <span class="marketplace-detail-label">Shared to</span>
                        <strong data-field="reach"></strong>
                        <span class="marketplace-detail-subtext" data-field="deliveries-note"></span>
                    </div>
                    <div class="meta-card" data-field="source-card">
                        <span class="marketplace-detail-label">Posted in</span>
                        <strong data-field="source-guild"></strong>
                        <span class="marketplace-detail-subtext" data-field="origin"></span>
                    </div>
                </div>
                <div class="markdown-body" data-field="description"></div>
                <div class="marketplace-detail-media" data-field="image" style="display:none;"></div>
                <div class="marketplace-detail-portfolio" data-field="portfolio" style="display:none;"></div>
                <div class="marketplace-detail-profile" data-field="profile" style="display:none;">
                    <h4>Creator</h4>
                    <div data-field="creator-profile-card"></div>
                    <div data-field="recent-posts" class="marketplace-detail-recent" style="display:none;"></div>
                </div>
                <div class="marketplace-detail-deliveries" data-field="deliveries-section" style="display:none;">
                    <span class="marketplace-detail-label">Delivered to</span>
                    <div class="marketplace-delivery-list u-row-8" data-field="deliveries"></div>
                </div>
                <button type="button" class="marketplace-rating-summary" data-action="open-reviews" data-field="rating-summary">
                    <span class="subtle">Loading reviews...</span>
                </button>
                <div class="marketplace-detail-actions">
                    <button class="apply-button" type="button" id="detail-apply-button" data-action="apply-post">Apply</button>
                    <div class="vd-toolbar marketplace-detail-tools">
                        <a class="vd-iconbtn" id="detail-edit-button" href="#" style="display:none;" aria-label="Edit listing" data-vd-tip="Edit listing">${UI_ICONS.edit}</a>
                        <button class="vd-iconbtn" type="button" id="detail-share-button" data-action="share-post" aria-label="Share listing" data-vd-tip="Share listing">${CARD_ACTION_ICONS.share}</button>
                        <a class="vd-iconbtn" data-field="message-link" href="#" target="_blank" rel="noopener" style="display:none;" aria-label="Open in Discord" data-vd-tip="Open in Discord">${UI_ICONS.external}</a>
                        <button class="vd-iconbtn" type="button" id="detail-repost-button" data-action="repost-post" style="display:none;" aria-label="Repost listing" data-vd-tip="Repost listing">${CARD_ACTION_ICONS.repost}</button>
                        <button class="vd-iconbtn" type="button" id="detail-boost-button" data-action="boost-post" style="display:none;" aria-label="Boost listing" data-vd-tip="Boost listing">${UI_ICONS.chart}</button>
                        <button class="vd-iconbtn bookmark-button" type="button" id="detail-bookmark-button" data-action="bookmark-post" style="display:none;" aria-label="Save to bookmarks" data-vd-tip="Save to bookmarks">${CARD_ACTION_ICONS.bookmark}</button>
                        <button class="vd-iconbtn vd-iconbtn--danger" type="button" id="detail-remove-button" data-action="remove-post" style="display:none;" aria-label="Remove listing" data-vd-tip="Remove listing">${UI_ICONS.trash}</button>
                    </div>
                </div>
            </div>
        </div>
        <div id="apply-modal" class="modal">
            <div class="modal-backdrop"></div>
            <div class="modal-content marketplace-apply-modal">
                <button class="modal-close" type="button">&times;</button>
                <h3 data-field="apply-title">Start a request</h3>
                <p class="marketplace-apply-copy">
                    Select a role and add any details. VinDevs will create a protected deal room and take you there automatically.
                </p>
                <form id="apply-form" style="display:flex;flex-direction:column;gap:14px;">
                    <input type="hidden" name="postId" />
                    <input type="hidden" name="authorId" />
                    <label id="applicant-contact-field">
                        <span>Your Discord username or contact</span>
                        <input type="text" name="applicant" placeholder="Example: VinDevs#0001" value="${escapeHtml(applicantDefault)}" required />
                    </label>
                    <div id="applicant-profile-field" style="display:none;">
                        <span class="subtext">Profile used for the protected deal room</span>
                        <div><code id="applicant-profile-value">${escapeHtml(applicantDefault || "Sign in with Discord")}</code></div>
                    </div>
                    <label>
                        <span id="hiring-role-label">Role requested</span>
                        <select name="hiringRole" id="hiring-role-select" required data-select-panel>
                            <option value="">Select a role</option>
                            ${baseRoleKeys
                                .map((roleKey) => {
                                    const label =
                                        baseRoleLabels?.[roleKey] ?? roleKey;
                                    return `<option value="${escapeHtml(roleKey)}">${escapeHtml(label)}</option>`;
                                })
                                .join("")}
                        </select>
                        <small id="hiring-role-note" class="marketplace-form-note" style="display:none;"></small>
                        <small id="hiring-role-help" class="subtext" style="display:none;"></small>
                    </label>
                    <label>
                        <span>Optional note</span>
                        <textarea name="note" rows="4" placeholder="Add anything else, like your availability."></textarea>
                    </label>
                    <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
                        <button class="apply-button" type="submit" id="apply-submit">Send request</button>
                        <button class="ghost-button" type="button" id="apply-cancel">Cancel</button>
                    </div>
                    <p id="apply-status" style="display:none;margin:0;"></p>
                </form>
            </div>
        </div>
        <div id="remove-modal" class="modal">
            <div class="modal-backdrop"></div>
            <div class="modal-content marketplace-remove-modal">
                <button class="modal-close" type="button" aria-label="Close">&times;</button>
                <h3>Remove listing</h3>
                <p id="remove-modal-subtitle" class="subtle"></p>
                <form id="remove-form" style="display:flex;flex-direction:column;gap:16px;">
                    <input type="hidden" id="remove-post-id" />
                    <div id="remove-reason-field" style="display:none;">
                        <label>
                            <span>Reason for removal</span>
                            <textarea id="remove-reason" rows="3" placeholder="Explain why this listing is being removed..."></textarea>
                        </label>
                    </div>
                    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
                        <button class="ghost-button danger" type="submit" id="remove-submit">Remove listing</button>
                        <button class="ghost-button" type="button" id="remove-cancel">Cancel</button>
                    </div>
                    <p id="remove-status" style="display:none;margin:0;font-size:0.9rem;"></p>
                </form>
            </div>
        </div>
        ${dataScript}
        <script>
            document.addEventListener("DOMContentLoaded", () => {
                const dataElement = document.getElementById("marketplace-initial-data");
                let initialPayload = {
                    filters: { destinations: [], roles: [], categories: [], origins: [], roleLabels: {} },
                    result: { posts: [], page: 1, pageSize: 12, pageCount: 1, hasNext: false, hasPrevious: false },
                    premium: { active: false },
                    experimentalEnabled: true,
                    bookmarks: [],
                    sessionUserId: null,
                    canModerateAny: false,
                };
                if (dataElement?.textContent) {
                    try {
                        initialPayload = JSON.parse(dataElement.textContent);
                    } catch (error) {
                        console.warn("Failed to parse initial marketplace data:", error);
                    }
                }

                const baseRoleLabels = initialPayload.filters?.roleLabels || {};
                const baseRoleKeys = Array.isArray(initialPayload.filters?.roles)
                    ? initialPayload.filters.roles
                    : Object.keys(baseRoleLabels);
                let premiumState = initialPayload.premium || { active: false };
                let bookmarkedIds = new Set(initialPayload.bookmarks || []);
                let allowBookmarks = Boolean(premiumState?.active);
                const sessionUserId = initialPayload.sessionUserId || null;
                // Public viewers stay on the server-rendered, redacted page: the
                // listing JSON API is not redacted, so filters, pagination and
                // listing detail all navigate instead of re-fetching.
                const publicViewer = Boolean(initialPayload.publicViewer);
                const signInUrl = initialPayload.signInUrl || "/login/start";
                const canModerateAny = Boolean(initialPayload.canModerateAny);
                const actionIcons = initialPayload.actionIcons || {};
                const renderActionContent = (icon, label) => {
                    return (icon ? '<span class="button-icon" aria-hidden="true">' + icon + "</span>" : "") +
                        "<span>" + escapeHtmlClient(label) + "</span>";
                };

                // Sticky command surface: flag .is-stuck once it pins to the top
                // bar so it lifts off the page as the hero scrolls away (search +
                // mode selector stay visible). A rAF-throttled scroll listener in
                // capture phase catches document- or inner-container scroll alike.
                (() => {
                    const surface = document.querySelector(".marketplace-command-surface");
                    if (!surface) return;
                    let ticking = false;
                    const update = () => {
                        ticking = false;
                        const stickyTop = parseInt(getComputedStyle(surface).top, 10) || 0;
                        surface.classList.toggle(
                            "is-stuck",
                            surface.getBoundingClientRect().top <= stickyTop + 1,
                        );
                    };
                    const onScroll = () => {
                        if (ticking) return;
                        ticking = true;
                        requestAnimationFrame(update);
                    };
                    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
                    window.addEventListener("resize", onScroll, { passive: true });
                    update();
                })();

                if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                    window.VinDevsSelectPanel.refresh();
                }

                const state = {
                    page: initialPayload.result?.page ?? 1,
                    pageSize: initialPayload.result?.pageSize ?? 12,
                    authorId: initialPayload.selected?.authorId || "",
                    destination: "",
                    role: "",
                    family: "",
                    category: "",
                    // Audience is route-derived and stays pinned (never restored
                    // from localStorage) so switching segments can't be undone.
                    audience: initialPayload.selected?.audience || "",
                    origin: "",
                    verification: "",
                    search: "",
                    priceCurrency: "usd",
                    priceMin: "",
                    priceMax: "",
                    sort: "relevance",
                    loading: false,
                };

                let roleLabels = { ...baseRoleLabels, ...(initialPayload.filters?.roleLabels ?? {}) };

                const postsById = new Map();

                const STORAGE_KEY = "vindevs.marketplace.filters";
                const loadSavedFilters = () => {
                    try {
                        const raw = window.localStorage.getItem(STORAGE_KEY);
                        if (!raw) return null;
                        const parsed = JSON.parse(raw);
                        if (!parsed || typeof parsed !== "object") return null;
                        return parsed;
                    } catch (error) {
                        console.warn("Failed to read saved marketplace filters:", error);
                        return null;
                    }
                };
                const persistFilters = () => {
                    try {
                        const payload = {
                            destination: state.destination || "",
                            role: state.role || "",
                            family: state.family || "",
                            category: state.category || "",
                            origin: state.origin || "",
                            verification: state.verification || "",
                            search: state.search || "",
                            priceCurrency: state.priceCurrency || "usd",
                            priceMin: state.priceMin || "",
                            priceMax: state.priceMax || "",
                            sort: state.sort || "relevance",
                        };
                        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
                        if (filterStatus) {
                            filterStatus.textContent = "Filters saved locally for faster browsing.";
                        }
                    } catch (error) {
                        console.warn("Failed to save marketplace filters:", error);
                    }
                };
                const applySavedFilters = (saved) => {
                    if (!saved || typeof saved !== "object") return false;
                    state.destination = typeof saved.destination === "string" ? saved.destination : "";
                    state.role = typeof saved.role === "string" ? saved.role : "";
                    state.family = typeof saved.family === "string" ? saved.family : "";
                    state.category = typeof saved.category === "string" ? saved.category : "";
                    state.origin = typeof saved.origin === "string" ? saved.origin : "";
                    state.verification =
                        typeof saved.verification === "string" ? saved.verification : "";
                    state.search = typeof saved.search === "string" ? saved.search : "";
                    state.priceCurrency =
                        typeof saved.priceCurrency === "string" ? saved.priceCurrency : "usd";
                    state.priceMin = typeof saved.priceMin === "string" ? saved.priceMin : "";
                    state.priceMax = typeof saved.priceMax === "string" ? saved.priceMax : "";
                    state.sort = typeof saved.sort === "string" ? saved.sort : "relevance";
                    state.page = 1;
                    if (destinationSelect) destinationSelect.value = state.destination;
                    if (roleSelect) roleSelect.value = state.role;
                    if (familySelect) familySelect.value = state.family;
                    if (categorySelect) categorySelect.value = state.category;
                    if (originSelect) originSelect.value = state.origin;
                    if (verificationSelect) verificationSelect.value = state.verification;
                    if (searchInput) searchInput.value = state.search;
                    if (priceCurrencySelect) priceCurrencySelect.value = state.priceCurrency;
                    if (priceMinInput) priceMinInput.value = state.priceMin;
                    if (priceMaxInput) priceMaxInput.value = state.priceMax;
                    if (sortSelect) sortSelect.value = state.sort;
                    syncCategoryRail();
                    if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                        window.VinDevsSelectPanel.refresh();
                    }
                    if (filterStatus) {
                        filterStatus.textContent = "Loaded saved filters.";
                    }
                    return true;
                };
                const clearSavedFilters = () => {
                    try {
                        window.localStorage.removeItem(STORAGE_KEY);
                        if (filterStatus) {
                            filterStatus.textContent = "Filters cleared.";
                        }
                    } catch (error) {
                        console.warn("Failed to clear marketplace filters:", error);
                    }
                };

                const applyQueryFilters = () => {
                    const authorId = urlParams.get("authorId") || "";
                    const destination = urlParams.get("destination") || "";
                    const role = urlParams.get("role") || "";
                    const family = urlParams.get("family") || "";
                    const category = urlParams.get("category") || "";
                    const origin = urlParams.get("origin") || "";
                    const verification = urlParams.get("verification") || "";
                    const search = urlParams.get("search") || "";
                    const priceCurrency = urlParams.get("priceCurrency") || "usd";
                    const priceMin = urlParams.get("priceMin") || "";
                    const priceMax = urlParams.get("priceMax") || "";
                    const sort = urlParams.get("sort") || "relevance";
                    const page = parseInt(urlParams.get("page") || "1", 10);
                    state.authorId = authorId;
                    state.destination = destination;
                    state.role = role;
                    state.family = family;
                    state.category = category;
                    state.origin = origin;
                    state.verification = verification;
                    state.search = search;
                    state.priceCurrency = priceCurrency;
                    state.priceMin = priceMin;
                    state.priceMax = priceMax;
                    state.sort = sort;
                    state.page = Number.isFinite(page) && page > 0 ? page : 1;
                    if (destinationSelect) destinationSelect.value = destination;
                    if (roleSelect) roleSelect.value = role;
                    if (familySelect) familySelect.value = family;
                    if (categorySelect) categorySelect.value = category;
                    if (originSelect) originSelect.value = origin;
                    if (verificationSelect) verificationSelect.value = verification;
                    if (searchInput) searchInput.value = search;
                    if (priceCurrencySelect) priceCurrencySelect.value = priceCurrency;
                    if (priceMinInput) priceMinInput.value = priceMin;
                    if (priceMaxInput) priceMaxInput.value = priceMax;
                    if (sortSelect) sortSelect.value = sort;
                    syncCategoryRail();
                    if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                        window.VinDevsSelectPanel.refresh();
                    }
                };

                const resultsEl = document.getElementById("marketplace-results");
                const emptyEl = document.getElementById("marketplace-empty");
                const resultsCountEl = document.getElementById("marketplace-results-count");
                const viewButtons = Array.from(
                    document.querySelectorAll("[data-marketplace-view]")
                );
                const filterForm = document.getElementById("marketplace-filter-form");
                const viewField = document.getElementById("marketplace-view-field");
                const prevBtn = document.getElementById("marketplace-prev");
                const nextBtn = document.getElementById("marketplace-next");
                const paginationLabel = document.getElementById("marketplace-pagination-label");
                const destinationSelect = document.getElementById("marketplace-filter-destination");
                const roleSelect = document.getElementById("marketplace-filter-role");
                const familySelect = document.getElementById("marketplace-filter-family");
                const categorySelect = document.getElementById("marketplace-filter-category");
                const verificationSelect = document.getElementById("marketplace-filter-verification");
                const originSelect = document.getElementById("marketplace-filter-origin");
                const searchInput = document.getElementById("marketplace-filter-search");
                const searchSuggestions = document.getElementById("marketplace-search-suggestions");
                const priceCurrencySelect = document.getElementById("marketplace-filter-price-currency");
                const priceMinInput = document.getElementById("marketplace-filter-price-min");
                const priceMaxInput = document.getElementById("marketplace-filter-price-max");
                const sortSelect = document.getElementById("marketplace-filter-sort");
                const categoryRailButtons = Array.from(
                    document.querySelectorAll("[data-marketplace-category]")
                );
                const clearFiltersBtn = document.getElementById("marketplace-clear-filters");
                const filterStatus = document.getElementById("marketplace-filter-status");
                const filterToggle = document.getElementById("marketplace-filter-toggle");
                const filterDrawer = document.getElementById("marketplace-filter-drawer");
                const urlParams = new URLSearchParams(window.location.search);

                const postModal = document.getElementById("post-modal");
                const postModalClose = postModal?.querySelector(".modal-close");
                const postModalContent = postModal?.querySelector(".marketplace-detail-modal");
                const applyModal = document.getElementById("apply-modal");
                const applyClose = applyModal?.querySelector(".modal-close");
                const applyCancel = document.getElementById("apply-cancel");
                const applyForm = document.getElementById("apply-form");
                const applyStatus = document.getElementById("apply-status");
                const applyTitle = applyModal?.querySelector("[data-field='apply-title']");
                let applicantDefaultContact = initialPayload.applicantDefault || "";
                const hiringRoleSelect = document.getElementById("hiring-role-select");
                const hiringRoleLabel = document.getElementById("hiring-role-label");
                const hiringRoleNote = document.getElementById("hiring-role-note");
                const hiringRoleHelp = document.getElementById("hiring-role-help");
                const applySubmitBtn = document.getElementById("apply-submit");
                const applicantContactField = document.getElementById("applicant-contact-field");
                const applicantProfileField = document.getElementById("applicant-profile-field");
                const applicantProfileValue = document.getElementById("applicant-profile-value");

                const updateApplicantProfilePreview = () => {
                    if (!applicantProfileValue) return;
                    applicantProfileValue.textContent =
                        applicantDefaultContact || "Sign in with Discord";
                };

                let applySubmitButton = null;
                if (applyForm) {
                    applySubmitButton = applyForm.querySelector("button[type='submit']");
                    const applicantInput = applyForm.querySelector("input[name='applicant']");
                    if (applicantInput && applicantDefaultContact) {
                        applicantInput.value = applicantDefaultContact;
                    }
                }

                const hydrateApplicantFromSession = async () => {
                    try {
                        const response = await fetch("/api/session", {
                            method: "GET",
                            credentials: "same-origin",
                        });
                        if (!response.ok) return;
                        const payload = await response.json().catch(() => null);
                        if (!payload?.authenticated || !payload?.user) return;
                        const candidate =
                            payload.user.tag ||
                            payload.user.username ||
                            payload.user.globalName ||
                            "";
                        if (!candidate) return;
                        const previous = applicantDefaultContact;
                        if (candidate === previous) return;
                        applicantDefaultContact = candidate;
                        updateApplicantProfilePreview();
                        if (applyForm) {
                            const applicantInput = applyForm.querySelector("input[name='applicant']");
                            if (
                                applicantInput &&
                                (!applicantInput.value ||
                                    applicantInput.value === previous ||
                                    applicantInput.value === "")
                            ) {
                                applicantInput.value = candidate;
                            }
                        }
                    } catch (error) {
                        console.warn("Unable to hydrate session applicant info:", error);
                    }
                };

                updateApplicantProfilePreview();
                hydrateApplicantFromSession();

                const VIEW_KEY = "vindevs.marketplace.viewstyle";
                const allowedViews = ["columns", "gallery", "list"];
                const premiumActive = Boolean(premiumState?.active);

                const applyViewStyle = (view) => {
                    const nextView = allowedViews.includes(view) ? view : "columns";
                    if (resultsEl) {
                        resultsEl.dataset.view = nextView;
                    }
                    if (premiumActive) {
                        try {
                            window.localStorage.setItem(VIEW_KEY, nextView);
                        } catch (error) {
                            console.warn("Failed to save view style:", error);
                        }
                    }
                    viewButtons.forEach((btn) => {
                        const buttonView = btn.getAttribute("data-marketplace-view");
                        btn.classList.toggle("is-active", buttonView === nextView);
                    });
                };

                if (!premiumActive) {
                    applyViewStyle("columns");
                } else {
                    let savedView = "columns";
                    try {
                        const stored = window.localStorage.getItem(VIEW_KEY);
                        if (stored && allowedViews.includes(stored)) {
                            savedView = stored;
                        }
                    } catch (error) {
                        console.warn("Failed to read view style:", error);
                    }
                    const queryView = urlParams.get("view") || "";
                    if (queryView && allowedViews.includes(queryView)) {
                        savedView = queryView;
                    }
                    applyViewStyle(savedView);
                }

                viewButtons.forEach((btn) => {
                    btn.addEventListener("click", (event) => {
                        const view = btn.getAttribute("data-marketplace-view") || "columns";
                        if (!premiumActive) return;
                        if (event?.preventDefault) {
                            event.preventDefault();
                        }
                        applyViewStyle(view);
                    });
                });

                const syncCategoryRail = () => {
                    categoryRailButtons.forEach((button) => {
                        const category = button.getAttribute("data-marketplace-category") || "";
                        const family = button.getAttribute("data-marketplace-family") || "";
                        button.classList.toggle(
                            "is-active",
                            category === state.category && family === state.family
                        );
                    });
                };

                // Browse shelves collapse the moment the visitor shows intent
                // (any live filter) and return when everything is cleared.
                const browseShelves = document.querySelector(".mh-browse");
                const syncBrowseVisibility = () => {
                    if (!browseShelves) return;
                    const active = Boolean(
                        state.search ||
                            state.category ||
                            state.family ||
                            state.role ||
                            state.destination ||
                            state.origin ||
                            state.verification ||
                            state.priceMin ||
                            state.priceMax ||
                            (state.sort && state.sort !== "relevance")
                    );
                    browseShelves.classList.toggle("is-hidden", active);
                };

                // The category rail used to be inert decoration; it now drives
                // the same engine as the selects.
                categoryRailButtons.forEach((button) => {
                    button.addEventListener("click", () => {
                        const category = button.getAttribute("data-marketplace-category") || "";
                        const family = button.getAttribute("data-marketplace-family") || "";
                        state.category = category;
                        state.family = family;
                        if (categorySelect) categorySelect.value = category;
                        if (familySelect) familySelect.value = family;
                        if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                            window.VinDevsSelectPanel.refresh();
                        }
                        syncCategoryRail();
                        handleFilterChange();
                        const listingsPanel = document.getElementById("marketplace-listings");
                        if (listingsPanel && (category || family)) {
                            listingsPanel.scrollIntoView({ behavior: "smooth", block: "start" });
                        }
                    });
                });

                // Typeahead for the dormant suggestions listbox: top matches
                // deep-link into the detail flow, so signals keep firing.
                let suggestionsOpen = false;
                let suggestionIndex = -1;
                let suggestionsSeq = 0;
                const closeSearchSuggestions = () => {
                    suggestionsOpen = false;
                    suggestionIndex = -1;
                    if (searchSuggestions) {
                        searchSuggestions.hidden = true;
                        searchSuggestions.innerHTML = "";
                    }
                    searchInput?.setAttribute("aria-expanded", "false");
                    searchInput?.removeAttribute("aria-activedescendant");
                };
                const setActiveSuggestion = (nextIndex) => {
                    if (!searchSuggestions || !searchInput) return;
                    const items = Array.from(
                        searchSuggestions.querySelectorAll(".mh-suggest-item")
                    );
                    if (!items.length) return;
                    suggestionIndex = (nextIndex + items.length) % items.length;
                    items.forEach((item, index) => {
                        const active = index === suggestionIndex;
                        item.classList.toggle("is-hot", active);
                        item.setAttribute("aria-selected", active ? "true" : "false");
                    });
                    const activeItem = items[suggestionIndex];
                    if (activeItem?.id) {
                        searchInput.setAttribute("aria-activedescendant", activeItem.id);
                        activeItem.scrollIntoView({ block: "nearest" });
                    }
                };
                const renderSearchSuggestions = async (query) => {
                    if (!searchSuggestions || !searchInput) return;
                    const trimmed = (query || "").trim();
                    if (trimmed.length < 2) {
                        closeSearchSuggestions();
                        return;
                    }
                    const seq = ++suggestionsSeq;
                    try {
                        const params = new URLSearchParams({ search: trimmed, pageSize: "5" });
                        if (state.audience) params.set("audience", state.audience);
                        const response = await fetch("/api/marketplace?" + params.toString());
                        const payload = await response.json().catch(() => null);
                        if (seq !== suggestionsSeq || document.activeElement !== searchInput) return;
                        const posts = payload?.result?.posts || [];
                        if (!posts.length) {
                            closeSearchSuggestions();
                            return;
                        }
                        const basePath = window.location.pathname;
                        searchSuggestions.innerHTML =
                            '<span class="mh-suggest-label">Listings</span>' +
                            posts
                                .map((post, index) => {
                                    const meta = [
                                        post.categoryLabel || post.category || "",
                                        // GET /api/marketplace redacts author for a
                                        // public viewer, so post.author.tag is already
                                        // a neutral label here. The creator line is
                                        // still dropped as a second barrier, so a
                                        // regression in the API cannot surface a tag.
                                        !publicViewer && post.author?.tag
                                            ? "by " + post.author.tag
                                            : "",
                                    ].filter(Boolean).join(", ");
                                    return (
                                        '<a class="mh-suggest-item" id="marketplace-suggestion-' + index + '" role="option" aria-selected="false" href="' +
                                        escapeHtmlClient(basePath + "?post=" + encodeURIComponent(post.id)) +
                                        '"><span><strong>' + escapeHtmlClient(post.title) + "</strong>" +
                                        (meta ? "<small>" + escapeHtmlClient(meta) + "</small>" : "") +
                                        "</span><em>" + escapeHtmlClient(post.paymentSummary || "") + "</em></a>"
                                    );
                                })
                                .join("");
                        searchSuggestions.hidden = false;
                        suggestionsOpen = true;
                        suggestionIndex = -1;
                        searchInput.setAttribute("aria-expanded", "true");
                    } catch (error) {
                        /* typeahead is an enhancement; the grid still updates */
                    }
                };

                const hasQueryFilters = ["authorId", "destination", "role", "family", "category", "verification", "origin", "search", "priceCurrency", "priceMin", "priceMax", "sort"].some(
                    (key) => {
                        const value = urlParams.get(key);
                        return typeof value === "string" && value.trim().length > 0;
                    }
                );

                if (hasQueryFilters) {
                    applyQueryFilters();
                } else if (!applySavedFilters(loadSavedFilters())) {
                    if (filterStatus) {
                        filterStatus.textContent = "Filters ready.";
                    }
                }

                if (filterForm) {
                    filterForm.addEventListener("submit", (event) => {
                        if (publicViewer) {
                            // The filter block is a real GET form and public
                            // viewers navigate anyway, so let the browser
                            // submit it instead of re-implementing the URL.
                            closeSearchSuggestions();
                            return;
                        }
                        event.preventDefault();
                        if (searchInput) state.search = searchInput.value.trim();
                        closeSearchSuggestions();
                        handleFilterChange();
                    });
                }

                const setFilterDrawerOpen = (open) => {
                    if (!filterDrawer || !filterToggle) return;
                    filterDrawer.hidden = !open;
                    filterToggle.setAttribute("aria-expanded", open ? "true" : "false");
                };
                filterToggle?.addEventListener("click", () => {
                    setFilterDrawerOpen(filterToggle.getAttribute("aria-expanded") !== "true");
                });

                document.addEventListener("keydown", (event) => {
                    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
                    const target = event.target;
                    if (
                        target instanceof HTMLInputElement ||
                        target instanceof HTMLTextAreaElement ||
                        target instanceof HTMLSelectElement ||
                        (target instanceof HTMLElement && target.isContentEditable)
                    ) {
                        return;
                    }
                    event.preventDefault();
                    searchInput?.focus();
                });

                const detailFields = postModal
                    ? {
                          intent: postModal.querySelector("[data-field='intent']"),
                          posted: postModal.querySelector("[data-field='posted']"),
                          title: postModal.querySelector("[data-field='title']"),
                          author: postModal.querySelector("[data-field='author']"),
                          badges: postModal.querySelector("[data-field='badges']"),
                          tags: postModal.querySelector("[data-field='tags']"),
                          role: postModal.querySelector("[data-field='role']"),
                          category: postModal.querySelector("[data-field='category']"),
                          paymentSummary: postModal.querySelector("[data-field='payment-summary']"),
                          paymentDetails: postModal.querySelector("[data-field='payment-details']"),
                          reach: postModal.querySelector("[data-field='reach']"),
                          reachCard: postModal.querySelector("[data-field='reach-card']"),
                          deliveriesNote: postModal.querySelector("[data-field='deliveries-note']"),
                          originGuild: postModal.querySelector("[data-field='source-guild']"),
                          sourceCard: postModal.querySelector("[data-field='source-card']"),
                          origin: postModal.querySelector("[data-field='origin']"),
                          description: postModal.querySelector("[data-field='description']"),
                          image: postModal.querySelector("[data-field='image']"),
                          deliveries: postModal.querySelector("[data-field='deliveries']"),
                          deliveriesSection: postModal.querySelector("[data-field='deliveries-section']"),
                          ratingSummary: postModal.querySelector("[data-field='rating-summary']"),
                          messageLink: postModal.querySelector("[data-field='message-link']"),
                          portfolio: postModal.querySelector("[data-field='portfolio']"),
                          applyButton: postModal.querySelector("#detail-apply-button"),
                          profile: postModal.querySelector("[data-field='profile']"),
                          creatorProfileCard: postModal.querySelector("[data-field='creator-profile-card']"),
                          recentPosts: postModal.querySelector("[data-field='recent-posts']"),
                          repostButton: postModal.querySelector("#detail-repost-button"),
                          boostButton: postModal.querySelector("#detail-boost-button"),
                          bookmarkButton: postModal.querySelector("#detail-bookmark-button"),
                          shareButton: postModal.querySelector("#detail-share-button"),
                          removeButton: postModal.querySelector("#detail-remove-button"),
                          editButton: postModal.querySelector("#detail-edit-button"),
                      }
                    : null;
                if (detailFields?.repostButton) {
                    detailFields.repostButton.addEventListener("click", () => {
                        const targetId = detailFields.repostButton.getAttribute("data-id");
                        const post = targetId ? postsById.get(targetId) : null;
                        if (post) repostPost(post);
                    });
                }
                if (detailFields?.bookmarkButton) {
                    detailFields.bookmarkButton.addEventListener("click", () => {
                        const targetId = detailFields.bookmarkButton.getAttribute("data-id");
                        if (!targetId) return;
                        const currentState =
                            detailFields.bookmarkButton.getAttribute("data-bookmarked") === "true";
                        toggleBookmark(targetId, currentState);
                    });
                }
                if (detailFields?.boostButton) {
                    detailFields.boostButton.addEventListener("click", async () => {
                        const targetId = detailFields.boostButton.getAttribute("data-id");
                        if (!targetId) return;
                        // Icon button: feedback lives in the tooltip label +
                        // active tint, never in textContent (it holds the svg).
                        const original = detailFields.boostButton.getAttribute("data-vd-tip") || "Boost listing";
                        detailFields.boostButton.disabled = true;
                        setIconTip(detailFields.boostButton, "Boosting...");
                        try {
                            const response = await fetch("/api/marketplace/boost", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ postId: targetId, tier: "standard" }),
                            });
                            const payload = await response.json().catch(() => null);
                            if (!response.ok || !payload?.success) {
                                throw new Error(payload?.error || "Boost failed.");
                            }
                            detailFields.boostButton.classList.add("is-active");
                            setIconTip(detailFields.boostButton, "Boosted");
                            notifyToast("Listing boosted", "Your listing now gets priority placement.");
                        } catch (error) {
                            notifyToast("Boost failed", error?.message || "Failed to boost listing.", "error");
                            setIconTip(detailFields.boostButton, original);
                        } finally {
                            detailFields.boostButton.disabled = false;
                        }
                    });
                }
                if (detailFields?.applyButton) {
                    detailFields.applyButton.addEventListener("click", () => {
                        const targetId = detailFields.applyButton.getAttribute("data-id");
                        const post = targetId ? postsById.get(targetId) : null;
                        if (post) window.location.href = protectedHiringUrl(post);
                    });
                }
                if (detailFields?.removeButton) {
                    detailFields.removeButton.addEventListener("click", () => {
                        const targetId = detailFields.removeButton.getAttribute("data-id");
                        const post = targetId ? postsById.get(targetId) : null;
                        if (post) openRemoveModal(post);
                    });
                }
                if (detailFields?.shareButton) {
                    detailFields.shareButton.addEventListener("click", async () => {
                        const targetId = detailFields.shareButton.getAttribute("data-id");
                        if (!targetId) return;
                        const shareUrl =
                            window.location.origin +
                            "/marketplace?post=" +
                            encodeURIComponent(targetId);
                        const copied = await copyToClipboard(shareUrl);
                        if (copied) {
                            flashIconTip(detailFields.shareButton, "Copied", "Share listing", 1600);
                        } else {
                            showShareDialog(shareUrl);
                        }
                    });
                }

                const escapeHtmlClient = (value) =>
                    String(value ?? "")
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;")
                        .replace(/"/g, "&quot;")
                        .replace(/'/g, "&#039;");

                // Icon buttons keep their svg forever; state feedback goes
                // through the VinTip label + aria-label instead of textContent.
                const setIconTip = (el, label) => {
                    if (!el) return;
                    el.setAttribute("data-vd-tip", label);
                    el.setAttribute("aria-label", label);
                };
                const flashIconTip = (el, label, revertLabel, ms) => {
                    if (!el) return;
                    setIconTip(el, label);
                    if (window.VinTip && typeof window.VinTip.show === "function") {
                        window.VinTip.show(el);
                    }
                    window.setTimeout(() => {
                        setIconTip(el, revertLabel);
                        // If the pointer is still parked on the control the
                        // live bubble would keep the flash label forever.
                        // re-show so it reads the reverted text.
                        if (window.VinTip && el.isConnected && el.matches(":hover")) {
                            window.VinTip.show(el);
                        } else if (window.VinTip) {
                            window.VinTip.hide();
                        }
                    }, ms || 1400);
                };

                // Non-blocking feedback via the shared toast region.
                const notifyToast = (title, body, tone) => {
                    try {
                        window.dispatchEvent(
                            new CustomEvent("vindevs:toast", {
                                detail: { title: title, body: body, tone: tone },
                            })
                        );
                    } catch (error) {
                        console.error(title, body);
                    }
                };

                // Clipboard-blocked fallback: a copyable link in a VinDialog
                // instead of window.prompt().
                const showShareDialog = (shareUrl) => {
                    if (!window.VinDialog) return;
                    void window.VinDialog.open({
                        title: "Copy link to share",
                        fields: [{ name: "url", value: shareUrl }],
                        buttons: [{ id: "done", label: "Done", variant: "primary" }],
                        onOpen: (dialog) => {
                            const input = dialog?.querySelector("input[name='url']");
                            if (input) {
                                input.readOnly = true;
                                input.focus();
                                input.select();
                            }
                        },
                    });
                };

                // Buyer reviews: a single moon-rating summary in the modal;
                // the full review list (and the review form for eligible
                // buyers) lives in a VinDialog popup.
                let communityCache = {
                    postId: null,
                    reviews: [],
                    rating: { average: null, count: 0 },
                    canReview: false,
                };

                const MOON_ICON =
                    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

                const renderMoonRow = (average) => {
                    const moons = Array.from({ length: 5 }, () => MOON_ICON).join("");
                    const pct = Math.max(0, Math.min(100, ((Number(average) || 0) / 5) * 100));
                    return (
                        '<span class="moon-rating" aria-hidden="true">' +
                        '<span class="moon-rating__track">' + moons + "</span>" +
                        '<span class="moon-rating__fill" style="width:' + pct + '%">' + moons + "</span>" +
                        "</span>"
                    );
                };

                const renderRatingSummary = () => {
                    const summary = detailFields?.ratingSummary;
                    if (!summary) return;
                    const rating = communityCache.rating || {};
                    const count = Number(rating.count) || 0;
                    if (count > 0) {
                        const average = Number(rating.average) || 0;
                        summary.innerHTML =
                            renderMoonRow(average) +
                            '<span class="marketplace-rating-copy"><strong>' +
                            average.toFixed(1) +
                            "</strong> " +
                            count +
                            " buyer review" + (count === 1 ? "" : "s") +
                            "</span>" +
                            '<span class="marketplace-rating-hint">Read reviews</span>';
                    } else {
                        summary.innerHTML =
                            renderMoonRow(0) +
                            '<span class="marketplace-rating-copy">No buyer reviews yet</span>' +
                            (communityCache.canReview
                                ? '<span class="marketplace-rating-hint">Be the first</span>'
                                : "");
                    }
                };

                const loadCommunity = async (postId) => {
                    if (!detailFields?.ratingSummary) return;
                    detailFields.ratingSummary.innerHTML =
                        '<span class="subtle">Loading reviews...</span>';
                    communityCache = {
                        postId,
                        reviews: [],
                        rating: { average: null, count: 0 },
                        canReview: false,
                    };
                    try {
                        const response = await fetch(
                            "/api/marketplace/community?targetType=post&targetId=" +
                            encodeURIComponent(postId)
                        );
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "Failed to load reviews.");
                        }
                        communityCache = {
                            postId,
                            reviews: Array.isArray(payload.reviews) ? payload.reviews : [],
                            rating: payload.rating || { average: null, count: 0 },
                            canReview: Boolean(payload.canReview),
                        };
                        renderRatingSummary();
                    } catch (error) {
                        detailFields.ratingSummary.innerHTML =
                            '<span class="subtle">' +
                            escapeHtmlClient(error?.message || "Reviews unavailable.") +
                            "</span>";
                    }
                };

                const openReviewsDialog = async () => {
                    if (!window.VinDialog || !communityCache.postId) return;
                    const reviews = communityCache.reviews || [];
                    const rating = communityCache.rating || {};
                    const count = Number(rating.count) || 0;
                    const headline = count
                        ? '<div class="marketplace-review-headline">' +
                          renderMoonRow(Number(rating.average) || 0) +
                          "<strong>" + (Number(rating.average) || 0).toFixed(1) + "</strong>" +
                          "<span>" + count + " review" + (count === 1 ? "" : "s") + "</span>" +
                          "</div>"
                        : "";
                    const listHtml = reviews.length
                        ? '<div class="marketplace-review-list">' +
                          reviews
                              .map((review) => {
                                  const score = Math.max(1, Math.min(5, Number(review.score) || 0));
                                  return (
                                      '<article class="marketplace-review">' +
                                      '<div class="marketplace-review__score">' + renderMoonRow(score) + "</div>" +
                                      "<p>" + escapeHtmlClient(review.body) + "</p>" +
                                      '<span class="subtle">' + escapeHtmlClient(review.authorLabel || "Member") + "</span>" +
                                      "</article>"
                                  );
                              })
                              .join("") +
                          "</div>"
                        : '<p class="subtle">No buyer reviews yet.' +
                          (communityCache.canReview
                              ? " Be the first to review this listing."
                              : "") +
                          "</p>";
                    const options = {
                        title: "Buyer reviews",
                        size: "md",
                        html: headline + listHtml,
                    };
                    if (communityCache.canReview) {
                        options.fields = [
                            {
                                name: "score",
                                label: "Score",
                                type: "select",
                                value: "5",
                                options: [
                                    { value: "5", label: "5 moons - Excellent" },
                                    { value: "4", label: "4 moons - Good" },
                                    { value: "3", label: "3 moons - Okay" },
                                    { value: "2", label: "2 moons - Poor" },
                                    { value: "1", label: "1 moon - Bad" },
                                ],
                            },
                            {
                                name: "body",
                                label: "Your review",
                                type: "textarea",
                                placeholder: "What should buyers know?",
                                required: true,
                            },
                        ];
                        options.buttons = [
                            { id: "close", label: "Close", variant: "ghost", dismiss: true },
                            { id: "publish", label: "Publish review", variant: "primary" },
                        ];
                    } else {
                        options.buttons = [
                            { id: "close", label: "Close", variant: "primary", autofocus: true },
                        ];
                    }
                    const result = await window.VinDialog.open(options);
                    if (result.id !== "publish" || !communityCache.canReview) return;
                    try {
                        const response = await fetch("/api/marketplace/community", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify({
                                kind: "review",
                                targetType: "post",
                                targetId: communityCache.postId,
                                score: result.values.score,
                                body: result.values.body,
                            }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "Failed to publish review.");
                        }
                        notifyToast("Review published", "Thanks for helping other buyers.");
                        await loadCommunity(communityCache.postId);
                    } catch (error) {
                        notifyToast(
                            "Review failed",
                            error?.message || "Failed to publish review.",
                            "error"
                        );
                    }
                };
                detailFields?.ratingSummary?.addEventListener("click", () => {
                    void openReviewsDialog();
                });

                // Creator card → Discord profile popup (profile information,
                // not a link out to Discord).
                const openCreatorProfile = async (userId) => {
                    // The creator endpoint answers with a live Discord profile
                    // keyed by snowflake; public viewers never hold one.
                    if (publicViewer) return;
                    if (!window.VinDialog || !userId) return;
                    try {
                        const response = await fetch(
                            "/api/marketplace/creator?userId=" + encodeURIComponent(userId)
                        );
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success || !payload.creator) {
                            throw new Error(payload?.error || "Unable to load this profile.");
                        }
                        const creator = payload.creator;
                        const displayName = creator.displayName || creator.username || "Unknown user";
                        const createdLabel = creator.createdAt
                            ? new Date(creator.createdAt).toLocaleDateString(undefined, {
                                  year: "numeric",
                                  month: "long",
                                  day: "numeric",
                              })
                            : null;
                        const stats = [
                            '<div class="creator-profile__stat"><span>Discord ID</span><strong><code>' +
                                escapeHtmlClient(creator.id) +
                                "</code></strong></div>",
                            createdLabel
                                ? '<div class="creator-profile__stat"><span>Account created</span><strong>' +
                                  escapeHtmlClient(createdLabel) +
                                  "</strong></div>"
                                : "",
                            '<div class="creator-profile__stat"><span>Marketplace listings</span><strong>' +
                                Number(creator.listingCount || 0) +
                                "</strong></div>",
                            creator.rating && creator.rating.count
                                ? '<div class="creator-profile__stat"><span>Buyer rating</span><strong>' +
                                  renderMoonRow(creator.rating.average) +
                                  " " +
                                  (Number(creator.rating.average) || 0).toFixed(1) +
                                  " (" + creator.rating.count + " review" +
                                  (creator.rating.count === 1 ? "" : "s") + ")" +
                                  "</strong></div>"
                                : "",
                        ]
                            .filter(Boolean)
                            .join("");
                        const banner = creator.bannerUrl
                            ? '<div class="creator-profile__banner" style="background-image:url(&quot;' +
                              escapeHtmlClient(creator.bannerUrl) +
                              '&quot;)"></div>'
                            : '<div class="creator-profile__banner creator-profile__banner--plain"></div>';
                        const html =
                            '<div class="creator-profile">' +
                            banner +
                            '<div class="creator-profile__head">' +
                            (creator.avatarUrl
                                ? '<img class="creator-profile__avatar" src="' +
                                  escapeHtmlClient(creator.avatarUrl) +
                                  '" alt="" loading="lazy" />'
                                : "") +
                            "<div>" +
                            '<strong class="creator-profile__name">' +
                            escapeHtmlClient(displayName) +
                            "</strong>" +
                            '<span class="creator-profile__tag">@' +
                            escapeHtmlClient(creator.username || creator.id) +
                            "</span>" +
                            "</div>" +
                            "</div>" +
                            '<div class="creator-profile__stats">' + stats + "</div>" +
                            "</div>";
                        void window.VinDialog.open({
                            title: "Discord profile",
                            size: "md",
                            html,
                            buttons: [
                                { id: "close", label: "Close", variant: "primary", autofocus: true },
                            ],
                        });
                    } catch (error) {
                        notifyToast(
                            "Profile unavailable",
                            error?.message || "Unable to load this profile.",
                            "error"
                        );
                    }
                };

                document.addEventListener("click", (event) => {
                    if (!(event.target instanceof Element)) return;
                    if (event.target.closest("a, button:not([data-action='open-creator-profile'])")) return;
                    const card = event.target.closest("[data-action='open-creator-profile']");
                    if (!card) return;
                    void openCreatorProfile(card.getAttribute("data-user-id"));
                });
                document.addEventListener("keydown", (event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    const card =
                        event.target instanceof Element
                            ? event.target.closest("[data-action='open-creator-profile']")
                            : null;
                    if (!card) return;
                    event.preventDefault();
                    void openCreatorProfile(card.getAttribute("data-user-id"));
                });

                const renderDecorationLayer = (decoration) => {
                    if (!decoration?.preview) return "";
                    return (
                        '<div class="marketplace-decoration-layer" data-decoration-fx data-preview="' +
                        escapeHtmlClient(decoration.preview) +
                        '" data-motion="' +
                        escapeHtmlClient(decoration.motion || "drift") +
                        '" data-accent="' +
                        escapeHtmlClient(decoration.accent || "") +
                        '" aria-hidden="true"></div>'
                    );
                };

                const mountDecorationLayers = (root) => {
                    const VinFX = window.VinDecoFX;
                    if (!root || !VinFX || typeof VinFX.buildLayers !== "function") return;
                    root.querySelectorAll("[data-decoration-fx]").forEach((layer) => {
                        if (layer.getAttribute("data-fx-mounted") === "true") return;
                        const pack = {
                            preview: layer.getAttribute("data-preview") || "",
                            motion: layer.getAttribute("data-motion") || "drift",
                            accent: layer.getAttribute("data-accent") || "",
                        };
                        const markup = VinFX.buildLayers(pack);
                        if (!markup) return;
                        layer.innerHTML = markup;
                        layer.setAttribute("data-fx-mounted", "true");
                        if (typeof VinFX.mountIn === "function") VinFX.mountIn(layer);
                    });
                };

                const syncDecorationLayer = (container, decoration) => {
                    if (!container) return;
                    let layer = container.querySelector(":scope > .marketplace-detail-decoration-layer");
                    if (!decoration?.preview) {
                        if (layer && window.VinDecoFX && typeof window.VinDecoFX.disposeIn === "function") {
                            window.VinDecoFX.disposeIn(layer);
                        }
                        layer?.remove();
                        return;
                    }
                    if (!layer) {
                        layer = document.createElement("div");
                        layer.className = "marketplace-decoration-layer marketplace-detail-decoration-layer";
                        layer.setAttribute("aria-hidden", "true");
                        container.prepend(layer);
                    } else if (window.VinDecoFX && typeof window.VinDecoFX.disposeIn === "function") {
                        window.VinDecoFX.disposeIn(layer);
                        layer.innerHTML = "";
                    }
                    layer.setAttribute("data-decoration-fx", "");
                    layer.setAttribute("data-preview", decoration.preview || "");
                    layer.setAttribute("data-motion", decoration.motion || "drift");
                    layer.setAttribute("data-accent", decoration.accent || "");
                    layer.removeAttribute("data-fx-mounted");
                    mountDecorationLayers(container);
                };

                const copyToClipboard = async (text) => {
                    try {
                        if (navigator.clipboard && navigator.clipboard.writeText) {
                            await navigator.clipboard.writeText(text);
                            return true;
                        }
                    } catch (error) {
                        console.warn("Clipboard API failed:", error);
                    }
                    try {
                        const textarea = document.createElement("textarea");
                        textarea.value = text;
                        textarea.setAttribute("readonly", "true");
                        textarea.style.position = "fixed";
                        textarea.style.opacity = "0";
                        document.body.appendChild(textarea);
                        textarea.select();
                        const success = document.execCommand("copy");
                        document.body.removeChild(textarea);
                        return success;
                    } catch (error) {
                        console.warn("Legacy clipboard copy failed:", error);
                        return false;
                    }
                };

                const inlineFormat = (value) => {
                    return value
                        .replace(/\\*\\*(.+?)\\*\\*/g, "<strong>$1</strong>")
                        .replace(/__(.+?)__/g, "<strong>$1</strong>")
                        .replace(/\\*(.+?)\\*/g, "<em>$1</em>")
                        .replace(/_(.+?)_/g, "<em>$1</em>")
                        .replace(/\\u0060(.+?)\\u0060/g, "<code>$1</code>");
                };

                const resolveIntentLabel = (post) => {
                    return (
                        post.intentLabel ||
                        post.categoryLabel ||
                        post.category ||
                        "Listing"
                    );
                };

                const resolveHeadline = (post) => {
                    return post.headline || resolveIntentLabel(post);
                };

                const resolvePostedLabel = (post) => {
                    if (post.postedLabel) return post.postedLabel;
                    if (post.createdAt) {
                        const date = new Date(post.createdAt);
                        if (!Number.isNaN(date.getTime())) {
                            return date.toLocaleDateString("en-US");
                        }
                    }
                    return "Recently added";
                };

                const resolveAvailabilityLabel = (post) => {
                    const availability = post?.portfolio?.availability;
                    return typeof availability === "string" && availability.trim()
                        ? availability.trim()
                        : "Availability on request";
                };

                const resolvePaymentMethods = (payment) => {
                    if (!payment) return [];
                    if (Array.isArray(payment.methods)) {
                        return payment.methods.filter((value) => value && value.trim().length > 0);
                    }
                    if (typeof payment.method === "string") {
                        return payment.method
                            .split(",")
                            .map((value) => value.trim())
                            .filter((value) => value.length > 0);
                    }
                    return [];
                };

                const resolvePaymentSummary = (post) => {
                    if (post.paymentSummary) return post.paymentSummary;
                    const methods = resolvePaymentMethods(post.payment);
                    const parts = [
                        methods.length ? methods.join(" / ") : null,
                        post.payment?.usd,
                        post.payment?.robux,
                        post.payment?.percentage,
                    ].filter(Boolean);
                    return parts.length ? parts.join(" - ") : "Payment on request";
                };

                const CODE_FENCE = String.fromCharCode(96).repeat(3);
                const formatMarkdown = (input) => {
                    if (!input) return "<p>No description provided.</p>";
                    const normalizedInput = String(input || "")
                        .trim()
                        .replace(/([^\\n])\\s+(#{1,3}\\s+\\S)/g, "$1\\n\\n$2");
                    if (!normalizedInput) return "<p>No description provided.</p>";
                    const lines = normalizedInput.split(/\\r?\\n/);
                    const html = [];
                    let inList = false;
                    let inCode = false;
                    let codeLines = [];

                    const flushCode = () => {
                        if (!codeLines.length) return;
                        const code = escapeHtmlClient(codeLines.join("\\n"));
                        html.push("<pre><code>" + code + "</code></pre>");
                        codeLines = [];
                    };

                    for (const rawLine of lines) {
                        if (rawLine.trim().startsWith(CODE_FENCE)) {
                            if (inCode) {
                                flushCode();
                                inCode = false;
                            } else {
                                if (inList) {
                                    html.push("</ul>");
                                    inList = false;
                                }
                                inCode = true;
                                codeLines = [];
                            }
                            continue;
                        }

                        if (inCode) {
                            codeLines.push(rawLine);
                            continue;
                        }

                        const line = rawLine.trim();
                        if (!line) {
                            if (inList) {
                                html.push("</ul>");
                                inList = false;
                            }
                            continue;
                        }

                        const safeLine = inlineFormat(escapeHtmlClient(line));

                        if (line.startsWith("### ")) {
                            if (inList) {
                                html.push("</ul>");
                                inList = false;
                            }
                            html.push("<h3>" + inlineFormat(escapeHtmlClient(line.slice(4).trim())) + "</h3>");
                        } else if (line.startsWith("## ")) {
                            if (inList) {
                                html.push("</ul>");
                                inList = false;
                            }
                            html.push("<h2>" + inlineFormat(escapeHtmlClient(line.slice(3).trim())) + "</h2>");
                        } else if (line.startsWith("# ")) {
                            if (inList) {
                                html.push("</ul>");
                                inList = false;
                            }
                            html.push("<h1>" + inlineFormat(escapeHtmlClient(line.slice(2).trim())) + "</h1>");
                        } else if (line.startsWith("-#")) {
                            if (inList) {
                                html.push("</ul>");
                                inList = false;
                            }
                            html.push('<p class="subtext">' + inlineFormat(escapeHtmlClient(line.slice(2).trim())) + "</p>");
                        } else if (line.startsWith("- ") || line.startsWith("* ")) {
                            if (!inList) {
                                html.push("<ul>");
                                inList = true;
                            }
                            html.push("<li>" + inlineFormat(escapeHtmlClient(line.slice(2).trim())) + "</li>");
                        } else {
                            if (inList) {
                                html.push("</ul>");
                                inList = false;
                            }
                            html.push("<p>" + safeLine + "</p>");
                        }
                    }

                    if (inCode) {
                        flushCode();
                    }
                    if (inList) {
                        html.push("</ul>");
                    }

                    return html.join("");
                };

                const renderTrust = (post) => {
                    // Mirrors renderMarketplaceCard's trust row (keep in lockstep):
                    // only "Skill verified" + the portfolio preview tile. The
                    // identity/Roblox/protected pills were removed as misleading or
                    // redundant.
                    const items = [];
                    if (post.category === "for-hire" && post.verification === "verified") {
                        items.push(
                            '<span class="marketplace-card-verification verified"><span aria-hidden="true">' +
                                (actionIcons.safety || "") +
                                '</span>Skill verified' +
                                "</span>"
                        );
                    }
                    if (post.portfolio?.url) {
                        const title = post.portfolio.title ||
                            (post.portfolio.external ? "External showcase" : "View portfolio");
                        const thumb = post.portfolio.thumbnailUrl || "";
                        const thumbInner = thumb
                            ? '<img src="' + escapeHtmlClient(thumb) + '" alt="" loading="lazy" />'
                            : escapeHtmlClient((title.trim()[0] || "P").toUpperCase());
                        items.push(
                            '<a class="marketplace-card-portfolio-preview' + (thumb ? "" : " is-mono") + '" href="' +
                                escapeHtmlClient(post.portfolio.url) +
                                '" target="_blank" rel="noopener" aria-label="View portfolio: ' +
                                escapeHtmlClient(title) +
                                '"><span class="marketplace-card-portfolio-preview__thumb" aria-hidden="true">' +
                                thumbInner +
                                '</span><span class="marketplace-card-portfolio-preview__meta"><span class="marketplace-card-portfolio-preview__kicker">Portfolio</span><strong>' +
                                escapeHtmlClient(title) +
                                "</strong></span></a>"
                        );
                    }
                    return items.join("");
                };

                const renderTags = (post) => {
                    const tags = [];
                    const intent = resolveIntentLabel(post);
                    if (intent) {
                        tags.push(
                            '<span class="preview-chip marketplace-intent-chip">' +
                                escapeHtmlClient(intent) +
                                "</span>"
                        );
                    }
                    if (post.category === "for-hire" && post.verification === "verified") {
                        tags.push(
                            '<span class="preview-chip verification-chip verified">Skill verified</span>'
                        );
                    }
                    const role = post.roleLabel || post.role;
                    if (role) {
                        tags.push('<span class="preview-chip muted">' + escapeHtmlClient(role) + "</span>");
                    }
                    return tags.join("");
                };

                const resolveActionLabel = (post) => {
                    if (post?.category === "for-hire") {
                        return "Hire safely";
                    }
                    return "Apply safely";
                };
                const protectedHiringUrl = (post) =>
                    "/marketplace/hiring?listing=" +
                    encodeURIComponent(post?.id || "") +
                    "&action=" +
                    (post?.category === "for-hire" ? "offer" : "apply");

                const applyVerificationFilter = (posts) => {
                    if (!state.verification) return posts;
                    return posts.filter((post) => post.verification === state.verification);
                };

                const renderDeliveries = (post) => {
                    if (!post.deliveries || !post.deliveries.length) return "";
                    return post.deliveries
                        .map((delivery) => {
                            const name = delivery.guildName || delivery.guildId || "Server";
                            const avatar = delivery.iconUrl
                                ? '<img class="marketplace-delivery-chip__icon" src="' +
                                  escapeHtmlClient(delivery.iconUrl) +
                                  '" alt="" loading="lazy" />'
                                : '<span class="marketplace-delivery-chip__icon marketplace-delivery-chip__icon--fallback">' +
                                  escapeHtmlClient(String(name).charAt(0).toUpperCase()) +
                                  "</span>";
                            return (
                                '<a class="marketplace-delivery-chip" href="' +
                                escapeHtmlClient(delivery.url) +
                                '" target="_blank" rel="noopener" data-vd-tip="Open the delivered message">' +
                                avatar +
                                "<span>" + escapeHtmlClient(name) + "</span>" +
                                '<svg class="marketplace-delivery-chip__arrow" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M7 17 17 7M9 7h8v8"/></svg>' +
                                "</a>"
                            );
                        })
                        .join("");
                };

                const renderPaymentDetails = (post) => {
                    const details = Array.isArray(post.paymentDetails)
                        ? post.paymentDetails
                        : [];
                    const fallback = [];
                    if (details.length === 0) {
                        const methods = resolvePaymentMethods(post.payment);
                        if (methods.length) {
                            fallback.push({
                                label: methods.length > 1 ? "Methods" : "Method",
                                value: methods.join(", "),
                            });
                        }
                        if (post.payment?.usd) {
                            fallback.push({ label: "USD", value: post.payment.usd });
                        }
                        if (post.payment?.robux) {
                            fallback.push({ label: "Robux", value: post.payment.robux });
                        }
                        if (post.payment?.percentage) {
                            fallback.push({ label: "Percentage", value: post.payment.percentage });
                        }
                    }
                    const rows = details.length ? details : fallback;
                    if (!rows.length) {
                        return "<li>Payment details on request.</li>";
                    }
                    return rows
                        .map(
                            (item) =>
                                "<li><strong>" +
                                escapeHtmlClient(item.label) +
                                "</strong> - " +
                                escapeHtmlClient(item.value) +
                                "</li>"
                        )
                        .join("");
                };

                const syncBookmarkButtons = (postId) => {
                    const isSaved = bookmarkedIds.has(postId);
                    document
                        .querySelectorAll('[data-action="bookmark-post"][data-id="' + postId + '"]')
                        .forEach((btn) => {
                            btn.setAttribute("data-bookmarked", isSaved ? "true" : "false");
                            btn.classList.toggle("is-bookmarked", isSaved);
                            btn.setAttribute("aria-pressed", isSaved ? "true" : "false");
                            setIconTip(btn, isSaved ? "Remove bookmark" : "Save to bookmarks");
                        });
                };

                const repostPost = async (post) => {
                    if (!post) return;
                    const confirmed = await window.VinDialog.confirm({
                        title: "Repost listing",
                        body:
                            "Repost this approved listing without a new review?\\n\\n" +
                            post.title,
                        confirmLabel: "Repost",
                    });
                    if (!confirmed) return;
                    try {
                        const response = await fetch("/api/marketplace/repost", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ postId: post.id }),
                        });
                        const data = await response.json().catch(() => null);
                        if (!response.ok || !data?.success) {
                            throw new Error(data?.error || "Repost failed.");
                        }
                        notifyToast("Listing reposted", "Primary delivery: " + (data.messageUrl || "sent to guild channels."));
                        // Refresh listings to reflect new post if it lands in the current page.
                        fetchPosts();
                    } catch (error) {
                        notifyToast("Repost failed", error && error.message ? error.message : "Failed to repost.", "error");
                    }
                };

                const removeModal = document.getElementById("remove-modal");
                const removeForm = document.getElementById("remove-form");
                const removePostIdInput = document.getElementById("remove-post-id");
                const removeReasonField = document.getElementById("remove-reason-field");
                const removeReasonInput = document.getElementById("remove-reason");
                const removeSubmitBtn = document.getElementById("remove-submit");
                const removeCancelBtn = document.getElementById("remove-cancel");
                const removeStatus = document.getElementById("remove-status");
                const removeSubtitle = document.getElementById("remove-modal-subtitle");

                const openRemoveModal = (post) => {
                    if (!removeModal || !removeForm || !removePostIdInput) return;
                    const isOwner = Boolean(sessionUserId && post.author?.id && sessionUserId === post.author.id);
                    if (removePostIdInput) removePostIdInput.value = post.id;
                    if (removeReasonInput) removeReasonInput.value = "";
                    if (removeStatus) { removeStatus.style.display = "none"; removeStatus.textContent = ""; }
                    if (removeSubtitle) {
                        removeSubtitle.textContent = isOwner && !canModerateAny
                            ? "This will permanently remove your listing from all channels."
                            : "Remove this listing and delete it from all delivery channels.";
                    }
                    if (removeReasonField) {
                        removeReasonField.style.display = (!isOwner || canModerateAny) ? "block" : "none";
                    }
                    removeModal.classList.add("active");
                };

                const removePost = async (postId, reason) => {
                    try {
                        const response = await fetch("/api/marketplace/remove", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ postId, reason: reason || undefined }),
                        });
                        const data = await response.json().catch(() => null);
                        if (!response.ok || !data?.success) {
                            throw new Error(data?.error || "Removal failed.");
                        }
                        return true;
                    } catch (error) {
                        throw error;
                    }
                };

                if (removeForm && removeStatus && removeSubmitBtn) {
                    removeForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        const postId = removePostIdInput ? removePostIdInput.value : "";
                        if (!postId) return;
                        const post = postsById.get(postId);
                        const isOwner = Boolean(sessionUserId && post?.author?.id && sessionUserId === post.author.id);
                        const requiresReason = !isOwner || canModerateAny;
                        const reason = removeReasonInput ? removeReasonInput.value.trim() : "";
                        if (requiresReason && !reason) {
                            removeStatus.textContent = "Please provide a reason for removal.";
                            removeStatus.style.color = "#ff5c5c";
                            removeStatus.style.display = "block";
                            return;
                        }
                        removeSubmitBtn.disabled = true;
                        removeSubmitBtn.textContent = "Removing...";
                        removeStatus.style.display = "none";
                        try {
                            await removePost(postId, reason || undefined);
                            removeStatus.textContent = "Listing removed successfully.";
                            removeStatus.style.color = "#5fe3c5";
                            removeStatus.style.display = "block";
                            setTimeout(() => {
                                removeModal?.classList.remove("active");
                                closeModal(postModal);
                                fetchPosts();
                            }, 900);
                        } catch (error) {
                            removeStatus.textContent = error?.message || "Failed to remove listing.";
                            removeStatus.style.color = "#ff5c5c";
                            removeStatus.style.display = "block";
                            removeSubmitBtn.disabled = false;
                            removeSubmitBtn.textContent = "Remove listing";
                        }
                    });
                }
                removeCancelBtn?.addEventListener("click", () => removeModal?.classList.remove("active"));
                removeModal?.querySelector(".modal-backdrop")?.addEventListener("click", () => removeModal.classList.remove("active"));
                removeModal?.querySelector(".modal-close")?.addEventListener("click", () => removeModal.classList.remove("active"));

                const renderPosts = (posts) => {
                    const filtered = applyVerificationFilter(posts);
                    postsById.clear();
                    filtered.forEach((post) => postsById.set(post.id, post));
                    if (resultsEl) {
                        const count = Math.max(1, filtered.length || 1);
                        const columns = Math.min(3, count);
                        resultsEl.style.setProperty("--marketplace-columns", String(columns));
                        const markup = filtered
                            .map((post) => {
                                const isBookmarked = bookmarkedIds.has(post.id) || post.bookmarked;
                                if (isBookmarked) {
                                    bookmarkedIds.add(post.id);
                                }
                                const isOwner = sessionUserId && sessionUserId === post.author.id;
                                const styleParts = [];
                                if (post.decoration) {
                                    styleParts.push(
                                        "--decoration-accent:" +
                                            escapeHtmlClient(post.decoration.accent) +
                                            ";--decoration-bg:" +
                                            escapeHtmlClient(post.decoration.background),
                                    );
                                }
                                if (post.premium?.active && post.premium?.color) {
                                    styleParts.push("--premium-accent:" + escapeHtmlClient(post.premium.color));
                                }
                                const styleAttr = styleParts.length ? ' style="' + styleParts.join(";") + '"' : "";
                                const classes = ["card", "marketplace-card"];
                                if (post.decoration) classes.push("decorated");
                                if (post.premium?.active) classes.push("premium");
                                const availabilityLabel = resolveAvailabilityLabel(post);
                                const paymentSummary = resolvePaymentSummary(post);
                                const roleLabel = post.roleLabel || post.role || "";
                                const headline = resolveHeadline(post);
                                const postedLabel = resolvePostedLabel(post);
                                const activeToday = Boolean(
                                    post.signals?.lastActivityAt &&
                                    Date.now() - new Date(post.signals.lastActivityAt).getTime() < 24 * 60 * 60 * 1000
                                );
                                const authorAvatarUrl = post.author?.avatarUrl || (
                                    "https://cdn.discordapp.com/embed/avatars/" +
                                    (function() {
                                        try { return Number(BigInt(post.author?.id || "0") >> 22n) % 6; } catch { return 0; }
                                    })() + ".png"
                                );
                                const badges = [
                                    post.audience ? '<span class="badge card-badge marketplace-segment-badge marketplace-segment-badge--' + post.audience + '">' + escapeHtmlClient(post.audienceLabel || "") + (post.orgName ? ", " + escapeHtmlClient(post.orgName) : "") + '</span>' : "",
                                    post.boost?.active ? '<span class="badge premium card-badge">Boosted</span>' : "",
                                    post.premium?.active ? ${premiumTagLiteral({ variant: "compact", className: "card-badge" })} : "",
                                    post.flagged ? '<span class="badge warning card-badge">Safety review</span>' : "",
                                ].filter(Boolean).join("");
                                const mediaSnippet = post.thumbnailUrl
                                    ? '<a class="marketplace-card-media" href="/marketplace?post=' + escapeHtmlClient(post.id) + '" data-action="open-post" data-id="' + escapeHtmlClient(post.id) + '" aria-label="View ' + escapeHtmlClient(post.title) + '"><img src="' +
                                      escapeHtmlClient(post.thumbnailUrl) +
                                      '" alt="' +
                                      escapeHtmlClient(post.title) +
                                      '" loading="lazy" decoding="async" /></a>'
                                    : '<a class="marketplace-card-media marketplace-card-media--identity" href="/marketplace?post=' + escapeHtmlClient(post.id) + '" data-action="open-post" data-id="' + escapeHtmlClient(post.id) + '" aria-label="View ' + escapeHtmlClient(post.title) + '"><span class="marketplace-card-identity-art" aria-hidden="true"></span><img src="' + escapeHtmlClient(authorAvatarUrl) + '" alt="" loading="lazy" /></a>';
                                const detailItems = [
                                    '<span class="marketplace-card-fact"><span>' + (post.category === "for-hire" ? "Rate" : "Budget") + '</span><strong>' + escapeHtmlClient(paymentSummary) + "</strong></span>",
                                    '<span class="marketplace-card-fact"><span>Availability</span><strong>' + escapeHtmlClient(availabilityLabel) + "</strong></span>",
                                ].filter(Boolean).join("");
                                const scanBadges = [
                                    roleLabel ? '<span class="marketplace-card-scan-badge">' + escapeHtmlClient(roleLabel) + '</span>' : "",
                                    activeToday ? '<span class="marketplace-card-scan-badge is-active">Active today</span>' : "",
                                    post.trust?.responseTimeLabel
                                        ? '<span class="marketplace-card-scan-badge">Replies in ' + escapeHtmlClient(post.trust.responseTimeLabel) + '</span>'
                                        : "",
                                    (post.signals?.deals || 0) > 0
                                        ? '<span class="marketplace-card-scan-badge">' + post.signals.deals + " protected deal" + (post.signals.deals === 1 ? "" : "s") + " started</span>"
                                        : '<span class="marketplace-card-scan-badge">New on VinDevs</span>',
                                ].filter(Boolean).join("");
                                const signalsLine = [
                                    postedLabel,
                                    (post.signals?.responses || 0) > 0
                                        ? String(post.signals.responses) + " inquir" + (post.signals.responses === 1 ? "y" : "ies")
                                        : "",
                                    (post.deliveryCount || 0) > 0
                                        ? "Shared to " + post.deliveryCount + " server" + (post.deliveryCount === 1 ? "" : "s")
                                        : "",
                                ].filter(Boolean).map((value) => '<span>' + escapeHtmlClient(value) + '</span>').join("");
                                const decorationRibbon = post.decoration
                                    ? '<div class="decoration-pill">Style overlay - ' +
                                      escapeHtmlClient(post.decoration.label) +
                                      "</div>"
                                    : "";
                                const decorationLayer = renderDecorationLayer(post.decoration);

                                const trustMarkup = renderTrust(post);
                                const actionLabel = resolveActionLabel(post);
                                const canRemoveCard = isOwner || canModerateAny;
                                const topRightContent =
                                    badges ? '<div class="marketplace-card-badges">' + badges + "</div>" : "";
                                const cardDescription = post.shortDescription || post.description || "";

                                return (
                                    '<article class="' + classes.join(" ") + '" data-id="' + escapeHtmlClient(post.id) + '"' + styleAttr + ">" +
                                      decorationLayer +
                                      (canRemoveCard ? '<button class="marketplace-card-remove-x" type="button" data-action="remove-post" data-id="' + escapeHtmlClient(post.id) + '" aria-label="Remove listing" data-vd-tip="Remove listing">' + (actionIcons.remove || "×") + "</button>" : "") +
                                      mediaSnippet +
                                      '<div class="marketplace-card-top">' +
                                        '<a class="marketplace-card-creator" href="/marketplace?post=' + escapeHtmlClient(post.id) + '" data-action="open-profile" data-id="' + escapeHtmlClient(post.id) + '" aria-label="View ' + escapeHtmlClient(post.author?.tag || "Creator") + ' profile">' +
                                          '<img class="marketplace-card-author-avatar" src="' + escapeHtmlClient(authorAvatarUrl) + '" alt="" loading="lazy" />' +
                                          '<span><strong>' + escapeHtmlClient(post.author?.tag || "Creator") + '</strong>' +
                                          (post.sourceGuildName ? '<small>' + escapeHtmlClient(post.sourceGuildName) + '</small>' : '') +
                                          '</span></a>' +
                                        (topRightContent ? '<div class="marketplace-card-top-right">' + topRightContent + "</div>" : "") +
                                      "</div>" +
                                      '<div class="marketplace-card-title">' +
                                        '<span class="marketplace-card-eyebrow">' + escapeHtmlClient(headline) + '</span>' +
                                        '<h3><a href="/marketplace?post=' + escapeHtmlClient(post.id) + '" data-action="open-post" data-id="' + escapeHtmlClient(post.id) + '">' + escapeHtmlClient(post.title) + '</a></h3>' +
                                      '</div>' +
                                      (scanBadges ? '<div class="marketplace-card-scan">' + scanBadges + '</div>' : '') +
                                      '<div class="marketplace-card-body">' +
                                        '<div class="marketplace-card-summary markdown-body">' + formatMarkdown(cardDescription) + "</div>" +
                                        (trustMarkup ? '<div class="marketplace-card-trust">' + trustMarkup + "</div>" : "") +
                                        decorationRibbon +
                                      "</div>" +
                                      '<div class="marketplace-card-footer">' +
                                        '<div class="marketplace-card-facts">' + detailItems + "</div>" +
                                        (signalsLine ? '<p class="marketplace-card-signals">' + signalsLine + "</p>" : "") +
                                      "</div>" +
                                      '<div class="marketplace-card-bottom-row">' +
                                        '<div class="marketplace-card-actions-shell">' +
                                          '<div class="marketplace-card-actions-primary">' +
                                            '<div class="vd-toolbar marketplace-card-tools">' +
                                              '<a class="vd-iconbtn" href="/marketplace?post=' + escapeHtmlClient(post.id) + '" data-action="open-post" data-id="' + escapeHtmlClient(post.id) + '" aria-label="View details" data-vd-tip="View details">' + (actionIcons.details || "") + "</a>" +
                                              '<a class="vd-iconbtn" href="/marketplace?post=' + escapeHtmlClient(post.id) + '" data-action="copy-link" data-id="' + escapeHtmlClient(post.id) + '" aria-label="Share listing" data-vd-tip="Share listing">' + (actionIcons.share || actionIcons.copy || "") + "</a>" +
                                              (post.messageUrl && (isOwner || canModerateAny) ? '<a class="vd-iconbtn" href="' + escapeHtmlClient(post.messageUrl) + '" target="_blank" rel="noopener" aria-label="Open in Discord" data-vd-tip="Open in Discord">' + (actionIcons.discord || "") + '</a>' : '') +
                                              (isOwner ? '<button class="vd-iconbtn" type="button" data-action="repost-post" data-id="' + escapeHtmlClient(post.id) + '" aria-label="Repost listing" data-vd-tip="Repost listing">' + (actionIcons.repost || "") + "</button>" : "") +
                                              (allowBookmarks
                                                  ? '<button class="vd-iconbtn bookmark-button' +
                                                    (isBookmarked ? " is-bookmarked" : "") +
                                                    '" type="button" data-action="bookmark-post" data-bookmarked="' +
                                                    (isBookmarked ? "true" : "false") +
                                                    '" data-id="' +
                                                    escapeHtmlClient(post.id) +
                                                    '" aria-pressed="' +
                                                    (isBookmarked ? "true" : "false") +
                                                    '" aria-label="' +
                                                    (isBookmarked ? "Remove bookmark" : "Save to bookmarks") +
                                                    '" data-vd-tip="' +
                                                    (isBookmarked ? "Remove bookmark" : "Save to bookmarks") +
                                                    '">' +
                                                    (actionIcons.bookmark || "") +
                                                    "</button>"
                                                  : "") +
                                            "</div>" +
                                            (post.flagged
                                                ? '<span class="marketplace-card-safety-hold">Hiring paused for safety review</span>'
                                                : '<a class="apply-button" href="' + escapeHtmlClient(protectedHiringUrl(post)) + '" data-action="apply-post" data-id="' + escapeHtmlClient(post.id) + '">' + renderActionContent(actionIcons.apply, actionLabel) + '</a>') +
                                          "</div>" +
                                        "</div>" +
                                      "</div>" +
                                    "</article>"
                                );
                            })
                            .join("");
                        resultsEl.innerHTML = markup;
                        mountDecorationLayers(resultsEl);
                    }
                    if (emptyEl) {
                        emptyEl.style.display = filtered.length ? "none" : "block";
                    }
                    if (!openedFromQuery) {
                        openPostFromQuery();
                    }
                };

                const toggleBookmark = async (postId, currentState) => {
                    if (!allowBookmarks) {
                        notifyToast("Premium feature", "Bookmarks are reserved for Premium members.", "error");
                        return;
                    }
                    const method = currentState ? "DELETE" : "POST";
                    try {
                        const response = await fetch("/api/marketplace/bookmarks", {
                            method,
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ postId }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "Unable to update bookmark.");
                        }
                        if (method === "POST") {
                            bookmarkedIds.add(postId);
                        } else {
                            bookmarkedIds.delete(postId);
                        }
                        syncBookmarkButtons(postId);
                    } catch (error) {
                        console.warn(error);
                        notifyToast("Bookmark failed", error?.message || "Unable to update bookmark right now.", "error");
                    }
                };

                const updatePagination = (meta) => {
                    if (paginationLabel) {
                        paginationLabel.textContent = "Page " + meta.page + " of " + meta.pageCount;
                    }
                    if (prevBtn) prevBtn.disabled = !meta.hasPrevious;
                    if (nextBtn) nextBtn.disabled = !meta.hasNext;
                };

                const updateResultsMeta = (meta, overrideTotal) => {
                    if (!resultsCountEl) return;
                    const total =
                        typeof overrideTotal === "number"
                            ? overrideTotal
                            : typeof meta.total === "number"
                              ? meta.total
                              : 0;
                    if (!total) {
                        resultsCountEl.textContent = "No listings match your filters yet.";
                        return;
                    }
                    const pageSize = meta.pageSize || state.pageSize || 12;
                    const start = (meta.page - 1) * pageSize + 1;
                    const end = Math.min(total, meta.page * pageSize);
                    resultsCountEl.textContent =
                        "Showing " +
                        start +
                        "-" +
                        end +
                        " of " +
                        total.toLocaleString("en-US") +
                        " listings";
                };

                // Build role list from Setup (filters.roles + filters.roleLabels)
                const buildSetupRoles = (filtersObj) => {
                    const seen = new Set();
                    const roles = [];
                    const dynamicLabels = filtersObj?.roleLabels || {};
                    const mergedLabels = { ...baseRoleLabels, ...dynamicLabels };
                    const candidateKeys = [
                        ...(filtersObj?.roles || []),
                        ...Object.keys(dynamicLabels),
                        ...baseRoleKeys,
                    ];
                    candidateKeys.forEach((key) => {
                        const value = (key || "").toString().trim();
                        if (!value) return;
                        const label = (mergedLabels[value] || value).toString().trim();
                        if (!label) return;
                        const signature = label.toLowerCase();
                        if (seen.has(signature)) return;
                        seen.add(signature);
                        roles.push({ value, label });
                    });
                    roles.sort((a, b) => a.label.localeCompare(b.label));
                    return roles;
                };

                const updateHiringRoleSelect = (filtersObj) => {
                    if (!hiringRoleSelect || !applySubmitBtn || !hiringRoleHelp) return;
                    const roles = buildSetupRoles(filtersObj);
                    const current = hiringRoleSelect.value;
                    let options = '<option value="">Select role to hire</option>';
                    roles.forEach((r) => {
                        options += '<option value="' + escapeHtmlClient(r.value) + '">' + escapeHtmlClient(r.label) + "</option>";
                    });
                    hiringRoleSelect.innerHTML = options;
                    if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                        window.VinDevsSelectPanel.refresh();
                    }

                    if (roles.length === 0) {
                        hiringRoleSelect.disabled = true;
                        applySubmitBtn.disabled = true;
                        hiringRoleHelp.style.display = "block";
                        hiringRoleHelp.textContent = "Setup required: add skill roles in Dashboard → Setup to enable hiring.";
                        if (hiringRoleNote) {
                            hiringRoleNote.style.display = "none";
                        }
                    } else {
                        hiringRoleSelect.disabled = false;
                        applySubmitBtn.disabled = false;
                        hiringRoleHelp.style.display = "none";
                        if (hiringRoleNote) {
                            hiringRoleNote.style.display = "none";
                        }
                        // restore value if still present
                        if (current && roles.some((r) => r.value === current)) {
                            hiringRoleSelect.value = current;
                        } else {
                            hiringRoleSelect.value = "";
                        }
                    }
                    hiringRoleSelect.dispatchEvent(new Event("change", { bubbles: true }));
                };

                const authorHireRoleCache = new Map();

                const setHiringRoleOptions = (roles, config = {}) => {
                    if (!hiringRoleSelect || !applySubmitBtn || !hiringRoleHelp) return;
                    const placeholder = config.placeholder || "Select role to hire";
                    const current = hiringRoleSelect.value;
                    let options = '<option value="">' + escapeHtmlClient(placeholder) + "</option>";
                    roles.forEach((r) => {
                        options +=
                            '<option value="' +
                            escapeHtmlClient(r.value) +
                            '">' +
                            escapeHtmlClient(r.label) +
                            "</option>";
                    });
                    hiringRoleSelect.innerHTML = options;
                    if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                        window.VinDevsSelectPanel.refresh();
                    }

                    if (!roles.length) {
                        hiringRoleSelect.disabled = true;
                        if (config.allowSubmitWhenEmpty) {
                            applySubmitBtn.disabled = false;
                        } else {
                            applySubmitBtn.disabled = true;
                        }
                        hiringRoleHelp.style.display = "block";
                        hiringRoleHelp.textContent =
                            config.emptyText || "No verified skill roles on record for this creator.";
                        if (hiringRoleNote) {
                            hiringRoleNote.style.display = "none";
                        }
                        hiringRoleSelect.value = "";
                    } else {
                        hiringRoleSelect.disabled = false;
                        applySubmitBtn.disabled = false;
                        hiringRoleHelp.style.display = "none";
                        if (hiringRoleNote) {
                            hiringRoleNote.style.display = "none";
                        }
                        const preferred = config.preferredValue || "";
                        if (preferred && roles.some((r) => r.value === preferred)) {
                            hiringRoleSelect.value = preferred;
                        } else if (current && roles.some((r) => r.value === current)) {
                            hiringRoleSelect.value = current;
                        } else {
                            hiringRoleSelect.value = "";
                        }
                    }
                    hiringRoleSelect.dispatchEvent(new Event("change", { bubbles: true }));
                };

                const loadAuthorHireRoles = async (post) => {
                    if (!post?.author?.id) return false;
                    const cached = authorHireRoleCache.get(post.author.id);
                    if (cached) {
                        setHiringRoleOptions(cached, {
                            preferredValue: post?.role || "",
                            allowSubmitWhenEmpty: true,
                        });
                        return true;
                    }
                    setHiringRoleOptions([], {
                        placeholder: "Loading roles...",
                        allowSubmitWhenEmpty: true,
                        emptyText: "Loading verified roles...",
                    });
                    try {
                        const response = await fetch(
                            "/api/skills/roles?userId=" + encodeURIComponent(post.author.id),
                            {
                                credentials: "same-origin",
                            }
                        );
                        const payload = await response.json().catch(() => null);
                        if (response.status === 401 || response.status === 403) {
                            setHiringRoleOptions([], {
                                placeholder: "Select role to hire",
                                allowSubmitWhenEmpty: true,
                                emptyText:
                                    "Sign in to load verified roles automatically. You can still send a request.",
                            });
                            return false;
                        }
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "Unable to load roles.");
                        }
                        const roles = Array.isArray(payload.roles)
                            ? payload.roles.map((role) => ({
                                  value: role.key,
                                  label: role.label || role.key,
                              }))
                            : [];
                        authorHireRoleCache.set(post.author.id, roles);
                        setHiringRoleOptions(roles, {
                            preferredValue: post?.role || "",
                            allowSubmitWhenEmpty: true,
                            emptyText: "No verified skill roles on record for this creator.",
                        });
                        return true;
                    } catch (error) {
                        const message = error && error.message ? String(error.message) : "";
                        if (!/authentication required/i.test(message)) {
                            console.warn("Failed to load author roles:", error);
                        }
                        setHiringRoleOptions([], {
                            placeholder: "Select role to hire",
                            allowSubmitWhenEmpty: true,
                            emptyText: "Unable to load verified roles. You can still send a request.",
                        });
                        return false;
                    }
                };

                const updateFilterOptions = (payload) => {
                    const { filters } = payload;
                    const assignOptions = (selectEl, options, placeholder) => {
                        if (!selectEl) return;
                        const currentValue = selectEl.value;
                        selectEl.innerHTML = '<option value="">' + placeholder + "</option>" + options;
                        selectEl.value = currentValue || "";
                        // Re-seeding <option>s is not a user filter change.
                        // Dispatching "change" here ran handleFilterChange() on
                        // every boot, and for a signed-out viewer that means a
                        // full-page navigation to the URL we are already on --
                        // an infinite reload loop that tripped the rate limiter
                        // and served the "Too many requests" page. The custom
                        // select panel only needs its options rebuilt; if it has
                        // not mounted yet it builds from the current options.
                        const panel = selectEl.__panelController;
                        if (panel && typeof panel.refresh === "function") {
                            panel.refresh();
                        }
                    };
                    if (filters?.destinations?.length && destinationSelect) {
                        const options = filters.destinations
                            .map(
                                (option) =>
                                    '<option value="' + escapeHtmlClient(option.id) + '">' + escapeHtmlClient(option.name) + "</option>",
                            )
                            .join("");
                        assignOptions(destinationSelect, options, "Any server");
                    }
                    if (filters?.roleLabels) {
                        roleLabels = { ...roleLabels, ...filters.roleLabels };
                    }
                    if (roleSelect) {
                        const candidateRoles = Array.isArray(filters?.roles) && filters.roles.length
                            ? filters.roles
                            : [];
                        const mergedRoles = Array.from(
                            new Set([
                                ...candidateRoles,
                                ...Object.keys(roleLabels || {}),
                                ...baseRoleKeys,
                            ])
                        );
                        const options = mergedRoles
                            .map((role) => {
                                const label = roleLabels?.[role] ?? baseRoleLabels?.[role] ?? role;
                                return '<option value="' + escapeHtmlClient(role) + '">' + escapeHtmlClient(label) + "</option>";
                            })
                            .join("");
                        assignOptions(roleSelect, options, "All roles");
                    }
                    if (filters?.categories?.length && categorySelect) {
                        const options = filters.categories
                            .map((category) => {
                                const label = String(category)
                                  .replace(/-/g, " ")
                                  .replace(/(^|\\s)\\S/g, (m) => m.toUpperCase());
                                return '<option value="' + escapeHtmlClient(category) + '">' + escapeHtmlClient(label) + "</option>";
                            })
                            .join("");
                        assignOptions(categorySelect, options, "All categories");
                    }
                    if (filters?.origins?.length && originSelect) {
                        const options = filters.origins
                            .map(
                                (origin) =>
                                    '<option value="' + escapeHtmlClient(origin) + '">' + escapeHtmlClient(origin) + "</option>",
                            )
                            .join("");
                        assignOptions(originSelect, options, "Any source");
                    }
                    // keep hiring role select synced with Setup
                    updateHiringRoleSelect(filters);
                };

                // Public viewers get a full navigation so the server can rebuild
                // the page with the same redaction it applied on first load.
                const navigateWithState = () => {
                    const url = new URL(window.location.pathname, window.location.origin);
                    const set = (key, value) => {
                        if (value) url.searchParams.set(key, String(value));
                    };
                    if (state.page > 1) set("page", state.page);
                    set("authorId", state.authorId);
                    set("destination", state.destination);
                    set("role", state.role);
                    set("family", state.family);
                    set("category", state.category);
                    set("audience", state.audience);
                    set("origin", state.origin);
                    set("verification", state.verification);
                    set("search", state.search);
                    set("priceMin", state.priceMin);
                    set("priceMax", state.priceMax);
                    if (state.sort && state.sort !== "relevance") set("sort", state.sort);
                    if (state.priceMin || state.priceMax) set("priceCurrency", state.priceCurrency);
                    // Navigating to the URL we are already on is a reload, never
                    // a filter change. Without this, any stray programmatic
                    // "change" event on a filter select becomes an unbounded
                    // reload loop. Compared on path+query so a hash does not
                    // read as a different destination.
                    const current = window.location.pathname + window.location.search;
                    if (url.pathname + url.search === current) return;
                    window.location.assign(url.toString());
                };

                const fetchPosts = async () => {
                    if (publicViewer) {
                        navigateWithState();
                        return;
                    }
                    if (state.loading) return;
                    state.loading = true;
                    if (resultsEl) {
                        resultsEl.classList.add("loading");
                        resultsEl.setAttribute("aria-busy", "true");
                        resultsEl.innerHTML = Array.from({ length: 6 }, () =>
                            '<article class="ui-skeleton-card marketplace-card-skeleton" aria-hidden="true">' +
                            '<span class="ui-skeleton ui-skeleton--line-sm"></span>' +
                            '<span class="ui-skeleton ui-skeleton--line-lg"></span>' +
                            '<span class="ui-skeleton ui-skeleton--media"></span>' +
                            '<span class="ui-skeleton ui-skeleton--line"></span>' +
                            '<span class="ui-skeleton ui-skeleton--line-sm"></span>' +
                            "</article>"
                        ).join("");
                    }
                    try {
                        const params = new URLSearchParams();
                        params.set("page", String(state.page));
                        params.set("pageSize", String(state.pageSize));
                        if (state.authorId) params.set("authorId", state.authorId);
                        if (state.destination) params.set("destination", state.destination);
                        if (state.role) params.set("role", state.role);
                        if (state.family) params.set("family", state.family);
                        if (state.category) params.set("category", state.category);
                        if (state.audience) params.set("audience", state.audience);
                        if (state.origin) params.set("origin", state.origin);
                        if (state.verification) params.set("verification", state.verification);
                        if (state.search) params.set("search", state.search);
                        if (
                            state.priceCurrency &&
                            (state.priceMin ||
                                state.priceMax ||
                                state.sort === "price-low" ||
                                state.sort === "price-high")
                        ) {
                            params.set("priceCurrency", state.priceCurrency);
                        }
                        if (state.priceMin) params.set("priceMin", state.priceMin);
                        if (state.priceMax) params.set("priceMax", state.priceMax);
                        if (state.sort) params.set("sort", state.sort);

                        const response = await fetch("/api/marketplace?" + params.toString());
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error ?? "Failed to load marketplace posts.");
                        }
                        if (payload.premium) {
                            premiumState = payload.premium;
                            allowBookmarks = Boolean(premiumState?.active);
                        }
                        if (Array.isArray(payload.bookmarks)) {
                            bookmarkedIds = new Set(payload.bookmarks);
                        }
                        if (payload.filters?.roleLabels) {
                            roleLabels = { ...roleLabels, ...payload.filters.roleLabels };
                        }
                        const filteredPosts = applyVerificationFilter(payload.result.posts || []);
                        const meta = state.verification
                            ? {
                                  ...payload.result,
                                  total: filteredPosts.length,
                                  page: 1,
                                  pageCount: 1,
                                  hasNext: false,
                                  hasPrevious: false,
                              }
                            : payload.result;
                        renderPosts(payload.result.posts);
                        updatePagination(meta);
                        updateResultsMeta(meta, state.verification ? filteredPosts.length : undefined);
                        updateFilterOptions(payload);
                    } catch (error) {
                        console.error(error);
                        if (emptyEl) {
                            // Keep the empty state hidden on fetch errors so its rich
                            // markup (heading, popular searches, CTAs) survives for the
                            // real zero-results case. The error is surfaced in the count.
                            emptyEl.style.display = "none";
                        }
                        if (resultsCountEl) {
                            resultsCountEl.textContent = "Unable to load listings.";
                        }
                    } finally {
                        state.loading = false;
                        if (resultsEl) {
                            resultsEl.classList.remove("loading");
                            resultsEl.setAttribute("aria-busy", "false");
                        }
                    }
                };

                const updatePostUrlParam = (postId) => {
                    const url = new URL(window.location.href);
                    if (postId) {
                        url.searchParams.set("post", postId);
                    } else {
                        url.searchParams.delete("post");
                    }
                    window.history.replaceState({}, "", url);
                };

                const openPostModal = (post, options = {}) => {
                    if (!postModal || !detailFields || !post) return;
                    if (publicViewer) {
                        // The modal is hydrated from the unredacted listing API.
                        // Send public viewers to the server-rendered spotlight.
                        window.location.assign(
                            window.location.pathname + "?post=" + encodeURIComponent(post.id)
                        );
                        return;
                    }
                    fetch("/api/marketplace/signals/view", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ postId: post.id }),
                    }).catch(() => null);
                    const {
                        intent,
                        posted,
                        title,
                        author,
                        badges,
                        tags,
                        role,
                        category,
                        paymentSummary,
                        paymentDetails,
                        reach,
                        reachCard,
                        deliveriesNote,
                        originGuild,
                        sourceCard,
                        origin,
                        description,
                        image,
                        deliveries,
                        messageLink,
                        portfolio,
                        applyButton,
                        profile,
                        creatorProfileCard,
                        recentPosts,
                        repostButton,
                        boostButton,
                        bookmarkButton,
                        shareButton,
                        removeButton,
                        editButton,
                    } = detailFields;
                    const authorId = post.author?.id || "";
                    const authorTag = post.author?.tag || "Unknown creator";
                    const isOwner = Boolean(
                        sessionUserId && authorId && sessionUserId === authorId
                    );
                    const isBookmarked = bookmarkedIds.has(post.id);

                    const intentLabel = resolveIntentLabel(post);
                    const postedLabel = resolvePostedLabel(post);
                    const paymentLabel = resolvePaymentSummary(post);
                    const roleLabel = post.roleLabel || post.role || "Role not specified";
                    const categoryLabel =
                        post.category || post.categoryLabel ? resolveIntentLabel(post) : "";

                    if (intent) intent.textContent = intentLabel;
                    if (posted) posted.textContent = postedLabel;
                    if (title) title.textContent = post.title || "Listing details";
                    if (author) {
                        // Buyer surface: the tag only, never the raw Discord id.
                        author.textContent = authorTag;
                    }
                    if (badges) {
                        const badgeItems = [];
                        if (post.boost?.active) {
                            badgeItems.push('<span class="badge premium">Boosted</span>');
                        }
                        if (post.premium?.active) {
                            badgeItems.push(${premiumTagLiteral()});
                        }
                        if (post.flagged) {
                            badgeItems.push('<span class="badge warning">Safety review</span>');
                        }
                        badges.innerHTML = badgeItems.join("");
                        badges.style.display = badgeItems.length ? "flex" : "none";
                    }
                    if (tags) tags.innerHTML = renderTags(post);
                    if (role) role.textContent = roleLabel;
                    if (category) {
                        if (categoryLabel) {
                            category.textContent = "Category: " + categoryLabel;
                            category.style.display = "inline-flex";
                        } else {
                            category.textContent = "";
                            category.style.display = "none";
                        }
                    }
                    if (paymentSummary) paymentSummary.textContent = paymentLabel;
                    if (paymentDetails) paymentDetails.innerHTML = renderPaymentDetails(post);
                    // Zero-value rule: the distribution and source cells are
                    // dropped entirely rather than shown as placeholders
                    // ("Awaiting delivery" / "Network"), matching the SSR
                    // spotlight and listing page.
                    if (reach) {
                        reach.textContent = post.deliveryCount
                            ? post.deliveryCount +
                              " server" +
                              (post.deliveryCount === 1 ? "" : "s")
                            : "";
                    }
                    if (deliveriesNote) {
                        deliveriesNote.textContent = post.deliveryCount
                            ? post.deliveryCount +
                              " deliver" +
                              (post.deliveryCount === 1 ? "y" : "ies") +
                              " logged"
                            : "";
                    }
                    if (reachCard) {
                        reachCard.style.display = post.deliveryCount ? "" : "none";
                    }
                    if (originGuild) {
                        originGuild.textContent = post.sourceGuildName || "";
                    }
                    if (origin) {
                        origin.textContent = post.sourceGuildName ? post.origin || "" : "";
                    }
                    if (sourceCard) {
                        sourceCard.style.display = post.sourceGuildName ? "" : "none";
                    }
                    if (description) {
                        description.innerHTML = formatMarkdown(
                            post.description || post.shortDescription || ""
                        );
                    }
                    if (image) {
                        if (post.thumbnailUrl) {
                            image.innerHTML =
                                '<img src="' +
                                escapeHtmlClient(post.thumbnailUrl) +
                                '" alt="' +
                                escapeHtmlClient(post.title) +
                                '" loading="lazy" />';
                            image.style.display = "block";
                        } else {
                            image.style.display = "none";
                            image.innerHTML = "";
                        }
                    }
                    if (deliveries) {
                        const deliveredMarkup = renderDeliveries(post);
                        deliveries.innerHTML = deliveredMarkup;
                        if (detailFields.deliveriesSection) {
                            detailFields.deliveriesSection.style.display = deliveredMarkup
                                ? "flex"
                                : "none";
                        }
                    }
                    if (portfolio) {
                        if (post.portfolio) {
                            const portfolioMeta = [];
                            if (post.portfolio.availability) {
                                portfolioMeta.push(
                                    '<span class="preview-chip muted">' +
                                        escapeHtmlClient(post.portfolio.availability) +
                                        "</span>"
                                );
                            }
                            if (post.portfolio.rateCard) {
                                portfolioMeta.push(
                                    '<span class="preview-chip muted">' +
                                        escapeHtmlClient(post.portfolio.rateCard) +
                                        "</span>"
                                );
                            }
                            portfolio.innerHTML =
                                "<div><strong>" +
                                escapeHtmlClient(
                                    post.portfolio.title ||
                                        (post.portfolio.external
                                            ? "External showcase"
                                            : "Portfolio")
                                ) +
                                "</strong></div>" +
                                "<div>" +
                                escapeHtmlClient(
                                    post.portfolio.tagline ||
                                        (post.portfolio.external
                                            ? "Dedicated showcase link"
                                            : "Attached showcase")
                                ) +
                                "</div>" +
                                (portfolioMeta.length
                                    ? '<div class="preview-chip-row marketplace-card-portfolio-meta">' +
                                      portfolioMeta.join("") +
                                      "</div>"
                                    : "") +
                                '<a href="' +
                                escapeHtmlClient(post.portfolio.url) +
                                '" target="_blank" rel="noopener">' +
                                escapeHtmlClient(
                                    post.portfolio.external ? "Open portfolio" : "View portfolio"
                                ) +
                                "</a>";
                            portfolio.style.display = "flex";
                        } else {
                            portfolio.style.display = "none";
                            portfolio.innerHTML = "";
                        }
                    }
                    if (messageLink) {
                        // Owner/staff management affordance only; buyers get
                        // the protected-hire CTA as the sole contact route.
                        if (post.messageUrl && (isOwner || canModerateAny)) {
                            messageLink.setAttribute("href", post.messageUrl);
                            messageLink.style.display = "inline-grid";
                        } else {
                            messageLink.removeAttribute("href");
                            messageLink.style.display = "none";
                        }
                    }
                    if (applyButton) {
                        applyButton.setAttribute("data-id", post.id);
                        applyButton.disabled = Boolean(post.flagged);
                        applyButton.setAttribute(
                            "aria-disabled",
                            post.flagged ? "true" : "false"
                        );
                        applyButton.textContent = post.flagged
                            ? "Hiring paused"
                            : resolveActionLabel(post);
                    }
                    if (shareButton) {
                        shareButton.setAttribute("data-id", post.id);
                        setIconTip(shareButton, "Share listing");
                    }
                    if (profile && creatorProfileCard && recentPosts) {
                        const related = authorId
                            ? Array.from(postsById.values()).filter(
                                  (p) => p.author?.id === authorId && p.id !== post.id
                              )
                            : [];
                        const portfolioTitle =
                            post.portfolio?.title ||
                            (post.portfolio?.external ? "External showcase" : "Portfolio");
                        const creatorBio =
                            post.portfolio?.tagline ||
                            post.shortDescription ||
                            "Marketplace creator.";
                        const portfolioLink = post.portfolio?.url
                            ? '<a class="ghost-button" href="' +
                              escapeHtmlClient(post.portfolio.url) +
                              '" target="_blank" rel="noopener">' +
                              renderActionContent(actionIcons.details, post.portfolio.external ? "Open portfolio" : "View portfolio") +
                              "</a>"
                            : "";
                        creatorProfileCard.innerHTML =
                            '<div class="marketplace-creator-card marketplace-creator-card--clickable" role="button" tabindex="0" data-action="open-creator-profile" data-user-id="' +
                              escapeHtmlClient(authorId) +
                              '" data-vd-tip="View Discord profile">' +
                              '<img class="marketplace-creator-avatar" src="' +
                              escapeHtmlClient(post.author?.avatarUrl || "") +
                              '" alt="' +
                              escapeHtmlClient(authorTag) +
                              '" loading="lazy" />' +
                              '<div class="marketplace-creator-copy">' +
                                '<span class="marketplace-card-profile-label">Profile</span>' +
                                '<div class="marketplace-creator-field u-stack-3"><span>Name</span><strong>' + escapeHtmlClient(authorTag) + "</strong></div>" +
                                '<div class="marketplace-creator-field u-stack-3"><span>Description</span><p>' + escapeHtmlClient(creatorBio) + "</p></div>" +
                                (post.portfolio
                                    ? '<div class="marketplace-creator-field u-stack-3"><span>Portfolio</span><strong>' + escapeHtmlClient(portfolioTitle) + "</strong></div>"
                                    : "") +
                                portfolioLink +
                              "</div>" +
                              '<span class="marketplace-creator-card__hint">View Discord profile</span>' +
                            "</div>";
                        if (related.length) {
                            const items = related
                                .slice(0, 4)
                                .map(
                                    (item) =>
                                        '<button class="profile-recent-row" type="button" data-action="open-post" data-id="' +
                                        escapeHtmlClient(item.id) +
                                        '"><span class="profile-recent-row__copy"><strong>' +
                                        escapeHtmlClient(item.title) +
                                        '</strong><span class="subtle">' +
                                        escapeHtmlClient(item.shortDescription || "") +
                                        "</span></span>" +
                                        '<svg class="profile-recent-row__arrow" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="m9 6 6 6-6 6"/></svg>' +
                                        "</button>"
                                )
                                .join("");
                            recentPosts.innerHTML = '<h5>More from this creator</h5>' + items;
                            recentPosts.style.display = "flex";
                        } else {
                            recentPosts.innerHTML = "";
                            recentPosts.style.display = "none";
                        }
                        profile.style.display = "block";
                        profile.classList.toggle("is-focused", Boolean(options.focusProfile));
                    }
                    if (repostButton) {
                        if (isOwner) {
                            repostButton.style.display = "inline-grid";
                            repostButton.setAttribute("data-id", post.id);
                        } else {
                            repostButton.style.display = "none";
                            repostButton.removeAttribute("data-id");
                        }
                    }
                    if (boostButton) {
                        if (isOwner) {
                            boostButton.style.display = "inline-grid";
                            boostButton.setAttribute("data-id", post.id);
                            boostButton.classList.toggle("is-active", Boolean(post.boost?.active));
                            setIconTip(boostButton, post.boost?.active ? "Boosted" : "Boost listing");
                        } else {
                            boostButton.style.display = "none";
                            boostButton.removeAttribute("data-id");
                        }
                    }
                    if (bookmarkButton) {
                        if (allowBookmarks) {
                            bookmarkButton.style.display = "inline-grid";
                            bookmarkButton.setAttribute("data-id", post.id);
                            bookmarkButton.setAttribute("data-bookmarked", isBookmarked ? "true" : "false");
                            bookmarkButton.setAttribute("aria-pressed", isBookmarked ? "true" : "false");
                            setIconTip(bookmarkButton, isBookmarked ? "Remove bookmark" : "Save to bookmarks");
                            bookmarkButton.classList.toggle("is-bookmarked", isBookmarked);
                        } else {
                            bookmarkButton.style.display = "none";
                        }
                    }
                    if (removeButton) {
                        if (isOwner || canModerateAny) {
                            removeButton.style.display = "inline-grid";
                            removeButton.setAttribute("data-id", post.id);
                        } else {
                            removeButton.style.display = "none";
                            removeButton.removeAttribute("data-id");
                        }
                    }
                    if (editButton) {
                        if (isOwner) {
                            editButton.style.display = "inline-grid";
                            editButton.setAttribute(
                                "href",
                                "/marketplace/create?post=" + encodeURIComponent(post.id)
                            );
                        } else {
                            editButton.style.display = "none";
                            editButton.removeAttribute("href");
                        }
                    }
                    loadCommunity(post.id);

                    if (postModalContent) {
                        postModalContent.scrollTop = 0;
                        postModalContent.style.removeProperty("display");
                        if (post.decoration) {
                            postModalContent.classList.add("decorated");
                            postModalContent.style.setProperty("--decoration-accent", post.decoration.accent);
                            postModalContent.style.setProperty("--decoration-bg", post.decoration.background);
                            syncDecorationLayer(postModalContent, post.decoration);
                        } else {
                            postModalContent.classList.remove("decorated");
                            postModalContent.style.removeProperty("--decoration-accent");
                            postModalContent.style.removeProperty("--decoration-bg");
                            syncDecorationLayer(postModalContent, null);
                        }
                        if (post.premium?.active && post.premium?.color) {
                            postModalContent.style.setProperty("--premium-accent", post.premium.color);
                        } else {
                            postModalContent.style.removeProperty("--premium-accent");
                        }
                    }

                    postModal.classList.add("active");
                    updatePostUrlParam(post.id || null);
                    if (options.focusProfile && profile) {
                        window.requestAnimationFrame(() => {
                            profile.scrollIntoView({ block: "nearest", behavior: "smooth" });
                        });
                    }
                };

                const closeModal = (modal) => {
                    modal?.classList.remove("active");
                    if (modal === postModal) {
                        if (postModalContent) {
                            postModalContent.scrollTop = 0;
                        }
                        updatePostUrlParam(null);
                    }
                };

                const requestedPostId = urlParams.get("post");
                const autoApply = urlParams.get("apply") === "1";
                let openedFromQuery = false;

                const openPostFromQuery = async () => {
                    // The spotlight for ?post= is already server-rendered and
                    // redacted; re-opening it as a modal would loop.
                    if (publicViewer) return;
                    if (!requestedPostId || openedFromQuery) return;
                    const existing = postsById.get(requestedPostId);
                    if (existing) {
                        openedFromQuery = true;
                        if (autoApply) {
                            openApplyModal(existing);
                        } else {
                            openPostModal(existing);
                        }
                        return;
                    }
                    try {
                        const response = await fetch(
                            "/api/marketplace/post?postId=" + encodeURIComponent(requestedPostId)
                        );
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success || !payload?.post) {
                            throw new Error(payload?.error || "Listing not found.");
                        }
                        const post = payload.post;
                        postsById.set(post.id, post);
                        openedFromQuery = true;
                        if (autoApply) {
                            openApplyModal(post);
                        } else {
                            openPostModal(post);
                        }
                    } catch (error) {
                        console.warn("Unable to open shared listing:", error);
                    }
                };

                const openApplyModal = (post) => {
                    if (publicViewer) {
                        // Sign-in prompt at the point of interaction, not before.
                        window.location.assign(
                            "/login/start?redirect=" +
                                encodeURIComponent(
                                    window.location.pathname +
                                        "?post=" +
                                        encodeURIComponent(post?.id || "") +
                                        "&apply=1"
                                )
                        );
                        return;
                    }
                    if (!applyModal || !applyForm || !applyStatus) return;
                    const postInput = applyForm.querySelector("input[name='postId']");
                    const authorInput = applyForm.querySelector("input[name='authorId']");
                    const applicantInput = applyForm.querySelector("input[name='applicant']");
                    if (postInput) postInput.value = post?.id ?? "";
                    if (authorInput) authorInput.value = post?.author?.id ?? "";
                    applyStatus.style.display = "none";
                    const usesLinkedFlow = true;
                    if (applyTitle) {
                        if (usesLinkedFlow) {
                            applyTitle.textContent = post
                                ? "Start protected deal for " + post.title
                                : "Start protected deal";
                        } else if (post?.category === "for-hire") {
                            applyTitle.textContent = post
                                ? "Hire " + post.title
                                : "Start hire request";
                        } else {
                            applyTitle.textContent = post ? "Apply to " + post.title : "Apply to listing";
                        }
                    }
                    if (applySubmitBtn) {
                        applySubmitBtn.textContent = "Open deal room";
                    }
                    if (applicantContactField && applicantProfileField && applicantInput) {
                        if (usesLinkedFlow) {
                            applicantContactField.style.display = "none";
                            applicantProfileField.style.display = "block";
                            applicantInput.required = false;
                            if (applicantDefaultContact) {
                                applicantInput.value = applicantDefaultContact;
                            }
                            updateApplicantProfilePreview();
                        } else {
                            applicantContactField.style.display = "block";
                            applicantProfileField.style.display = "none";
                            applicantInput.required = true;
                        }
                    }
                    if (hiringRoleLabel) {
                        if (post?.category === "hiring") {
                            hiringRoleLabel.textContent = "Role you can fill";
                        } else if (post?.category === "for-hire") {
                            hiringRoleLabel.textContent = "Role to hire";
                        } else {
                            hiringRoleLabel.textContent = "Role requested";
                        }
                    }
                    if (hiringRoleNote) {
                        if (post?.category === "hiring") {
                            hiringRoleNote.textContent = "Select the role you are applying for.";
                            hiringRoleNote.style.display = "block";
                        } else if (post?.category === "for-hire") {
                            hiringRoleNote.textContent =
                                "Select the role you need help with, then open a protected deal room.";
                            hiringRoleNote.style.display = "block";
                        } else {
                            hiringRoleNote.style.display = "none";
                        }
                    }
                    if (hiringRoleSelect) {
                        const roleValue = post?.role || "";
                        if (post?.category === "for-hire") {
                            if (usesLinkedFlow && !sessionUserId) {
                                setHiringRoleOptions([], {
                                    placeholder: "Sign in to continue",
                                    allowSubmitWhenEmpty: true,
                                    emptyText:
                                        "Sign in with Discord to open a protected deal room and load verified role options.",
                                });
                            } else {
                                loadAuthorHireRoles(post);
                            }
                        } else {
                            updateHiringRoleSelect(initialPayload?.filters || {});
                            if (roleValue && hiringRoleSelect.querySelector('option[value="' + roleValue + '"]')) {
                                hiringRoleSelect.value = roleValue;
                            } else {
                                hiringRoleSelect.value = "";
                            }
                            hiringRoleSelect.dispatchEvent(new Event("change", { bubbles: true }));
                        }
                    }
                    if (applicantInput && applicantDefaultContact) {
                        applicantInput.value = applicantDefaultContact;
                    }
                    hydrateApplicantFromSession();
                    applyModal.classList.add("active");
                };

                let searchDebounce = null;

                const handleFilterChange = () => {
                    state.page = 1;
                    if (!state.loading) {
                        persistFilters();
                    }
                    syncBrowseVisibility();
                    fetchPosts();
                };

                destinationSelect?.addEventListener("change", (event) => {
                    state.destination = event.target.value;
                    handleFilterChange();
                });
                roleSelect?.addEventListener("change", (event) => {
                    state.role = event.target.value;
                    handleFilterChange();
                });
                categorySelect?.addEventListener("change", (event) => {
                    state.category = event.target.value;
                    handleFilterChange();
                });
                verificationSelect?.addEventListener("change", (event) => {
                    state.verification = event.target.value;
                    handleFilterChange();
                });
                originSelect?.addEventListener("change", (event) => {
                    state.origin = event.target.value;
                    handleFilterChange();
                });
                // Discipline, budget, and sort previously had no listeners at
                // all. They only worked via URL params. Filtering is instant
                // now, same as every other control.
                familySelect?.addEventListener("change", (event) => {
                    state.family = event.target.value;
                    syncCategoryRail();
                    handleFilterChange();
                });
                priceCurrencySelect?.addEventListener("change", (event) => {
                    state.priceCurrency = event.target.value || "usd";
                    handleFilterChange();
                });
                priceMinInput?.addEventListener("change", (event) => {
                    state.priceMin = event.target.value.trim();
                    handleFilterChange();
                });
                priceMaxInput?.addEventListener("change", (event) => {
                    state.priceMax = event.target.value.trim();
                    handleFilterChange();
                });
                sortSelect?.addEventListener("change", (event) => {
                    state.sort = event.target.value || "relevance";
                    handleFilterChange();
                });
                searchInput?.addEventListener("input", (event) => {
                    const value = event.target.value.trim();
                    clearTimeout(searchDebounce);
                    searchDebounce = setTimeout(() => {
                        state.search = value;
                        state.page = 1;
                        persistFilters();
                        syncBrowseVisibility();
                        // Public viewers have no in-page fetch path, so live
                        // search would mean a full navigation mid-word: focus,
                        // caret and any keystroke in flight are lost. They get
                        // suggestions while typing and the GET form submits on
                        // Enter or the search button.
                        if (!publicViewer) fetchPosts();
                        renderSearchSuggestions(value);
                    }, 250);
                });
                searchInput?.addEventListener("focus", () => {
                    if (searchInput.value.trim().length >= 2) {
                        renderSearchSuggestions(searchInput.value.trim());
                    }
                });
                searchInput?.addEventListener("keydown", (event) => {
                    if (event.key === "Escape") closeSearchSuggestions();
                    if (event.key === "ArrowDown" && suggestionsOpen) {
                        event.preventDefault();
                        setActiveSuggestion(suggestionIndex + 1);
                    }
                    if (event.key === "ArrowUp" && suggestionsOpen) {
                        event.preventDefault();
                        setActiveSuggestion(suggestionIndex - 1);
                    }
                    if (event.key === "Enter") {
                        if (suggestionsOpen && suggestionIndex >= 0 && searchSuggestions) {
                            const activeItem = searchSuggestions.querySelector(
                                ".mh-suggest-item.is-hot"
                            );
                            const href = activeItem?.getAttribute("href");
                            if (href) {
                                event.preventDefault();
                                window.location.href = href;
                                return;
                            }
                        }
                        if (publicViewer) {
                            // Let the real GET form submit: search behaves the
                            // same with and without JavaScript.
                            closeSearchSuggestions();
                            return;
                        }
                        event.preventDefault();
                        state.search = searchInput.value.trim();
                        closeSearchSuggestions();
                        handleFilterChange();
                    }
                });
                document.addEventListener("click", (event) => {
                    if (
                        suggestionsOpen &&
                        event.target instanceof Element &&
                        !event.target.closest(".marketplace-search-combobox")
                    ) {
                        closeSearchSuggestions();
                    }
                });

                clearFiltersBtn?.addEventListener("click", () => {
                    state.destination = "";
                    state.role = "";
                    state.family = "";
                    state.category = "";
                    state.origin = "";
                    state.verification = "";
                    state.search = "";
                    state.priceCurrency = "usd";
                    state.priceMin = "";
                    state.priceMax = "";
                    state.sort = "relevance";
                    state.page = 1;
                    if (destinationSelect) destinationSelect.value = "";
                    if (roleSelect) roleSelect.value = "";
                    if (familySelect) familySelect.value = "";
                    if (categorySelect) categorySelect.value = "";
                    if (originSelect) originSelect.value = "";
                    if (verificationSelect) verificationSelect.value = "";
                    if (searchInput) searchInput.value = "";
                    if (priceCurrencySelect) priceCurrencySelect.value = "usd";
                    if (priceMinInput) priceMinInput.value = "";
                    if (priceMaxInput) priceMaxInput.value = "";
                    if (sortSelect) sortSelect.value = "relevance";
                    if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                        window.VinDevsSelectPanel.refresh();
                    }
                    syncCategoryRail();
                    closeSearchSuggestions();
                    clearSavedFilters();
                    syncBrowseVisibility();
                    fetchPosts();
                });

                prevBtn?.addEventListener("click", () => {
                    if (state.page > 1) {
                        state.page -= 1;
                        fetchPosts();
                    }
                });
                nextBtn?.addEventListener("click", () => {
                    state.page += 1;
                    fetchPosts();
                });

                resultsEl?.addEventListener("click", (event) => {
                    const origin = event.target;
                    const target =
                        origin instanceof Element ? origin.closest("[data-action]") : null;
                    if (!target) return;
                    const postId = target.getAttribute("data-id");
                    if (!postId) return;
                    const post = postsById.get(postId);
                    if (!post) return;
                    const action = target.getAttribute("data-action");
                    if (["open-post", "open-profile", "apply-post", "copy-link"].includes(action || "")) {
                        fetch("/api/marketplace/signals/click", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ postId, action, source: "marketplace-card" }),
                            keepalive: true,
                        }).catch(() => null);
                    }
                    if (action === "open-post") {
                        if (event?.preventDefault) {
                            event.preventDefault();
                        }
                        openPostModal(post);
                    }
                    if (action === "open-profile") {
                        if (event?.preventDefault) {
                            event.preventDefault();
                        }
                        openPostModal(post, { focusProfile: true });
                    }
                    if (action === "apply-post") {
                        if (event?.preventDefault) {
                            event.preventDefault();
                        }
                        window.location.href = protectedHiringUrl(post);
                    }
                    if (action === "bookmark-post") {
                        const currentState = target.getAttribute("data-bookmarked") === "true";
                        toggleBookmark(postId, currentState);
                    }
                    if (action === "repost-post") {
                        repostPost(post);
                    }
                    if (action === "remove-post") {
                        openRemoveModal(post);
                    }
                    if (action === "copy-link") {
                        if (event?.preventDefault) {
                            event.preventDefault();
                        }
                        const shareUrl =
                            window.location.origin +
                            "/marketplace?post=" +
                            encodeURIComponent(postId);
                        copyToClipboard(shareUrl).then((copied) => {
                            if (copied) {
                                flashIconTip(target, "Copied", "Share listing", 1400);
                            } else {
                                showShareDialog(shareUrl);
                            }
                        });
                    }
                });

                // Spotlight copy button (SSR section outside the results grid):
                // same clipboard flow as the card icon, VinDialog fallback.
                document.querySelectorAll("[data-spotlight-copy]").forEach((btn) => {
                    btn.addEventListener("click", () => {
                        const sharePath = btn.getAttribute("data-spotlight-copy") || "";
                        if (!sharePath) return;
                        const shareUrl = window.location.origin + sharePath;
                        copyToClipboard(shareUrl).then((copied) => {
                            if (copied) {
                                flashIconTip(btn, "Copied", "Share listing", 1400);
                            } else {
                                showShareDialog(shareUrl);
                            }
                        });
                    });
                });

                postModalClose?.addEventListener("click", () => closeModal(postModal));
                postModal?.querySelector(".modal-backdrop")?.addEventListener("click", () =>
                    closeModal(postModal),
                );

                applyClose?.addEventListener("click", () => closeModal(applyModal));
                applyCancel?.addEventListener("click", () => closeModal(applyModal));
                applyModal?.querySelector(".modal-backdrop")?.addEventListener("click", () =>
                    closeModal(applyModal),
                );

                if (applyForm && applyStatus) {
                    applyForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        if (!applySubmitButton) return;

                        const postInput = applyForm.querySelector("input[name='postId']");
                        const authorInput = applyForm.querySelector("input[name='authorId']");
                        const applicantInput = applyForm.querySelector("input[name='applicant']");
                        const noteInput = applyForm.querySelector("textarea[name='note']");
                        const hiringRoleInput = hiringRoleSelect;

                        const payload = {
                            postId: postInput ? postInput.value : "",
                            authorId: authorInput ? authorInput.value : "",
                            applicant: applicantInput ? applicantInput.value.trim() : "",
                            note: noteInput ? noteInput.value.trim() : "",
                            hiringRole: hiringRoleInput ? hiringRoleInput.value : "",
                        };
                        const activePost = payload.postId ? postsById.get(payload.postId) : null;
                        const usesLinkedFlow = true;
                        const submitLabel = "Open deal room";

                        // enforce role selection ONLY when roles exist
                        if (usesLinkedFlow && !sessionUserId) {
                            const loginUrl =
                                "/login/start?redirect=" +
                                encodeURIComponent(window.location.href);
                            applyStatus.innerHTML =
                                'Sign in required to open a protected deal room. <a href="' +
                                loginUrl +
                                '">Sign in with Discord</a>';
                            applyStatus.style.color = "#ff9f43";
                            applyStatus.style.display = "block";
                            return;
                        }
                        if (!usesLinkedFlow && !payload.applicant) {
                            applyStatus.textContent = "Your contact information is required.";
                            applyStatus.style.color = "#ff5c5c";
                            applyStatus.style.display = "block";
                            return;
                        }
                        if (!hiringRoleSelect.disabled && !payload.hiringRole) {
                            applyStatus.textContent =
                                activePost?.category === "for-hire"
                                    ? "Please select the role you need help with."
                                    : "Please select the role you are applying for.";
                            applyStatus.style.color = "#ff5c5c";
                            applyStatus.style.display = "block";
                            return;
                        }

                        applySubmitButton.disabled = true;
                        applySubmitButton.textContent = "Creating deal room...";

                        try {
                            const response = await fetch("/api/marketplace/apply", {
                                method: "POST",
                                headers: {
                                    "Content-Type": "application/json",
                                    ...(document.querySelector('meta[name="csrf-token"]')?.content
                                        ? { "x-csrf-token": document.querySelector('meta[name="csrf-token"]').content }
                                        : {}),
                                },
                                body: JSON.stringify(payload),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok) {
                                throw new Error(result?.error ?? "Failed to send request.");
                            }
                            if (result?.mode === "linked_case" && result?.conversationUrl) {
                                applyStatus.innerHTML =
                                    'Deal room ready. Redirecting... <a href="' +
                                    result.conversationUrl +
                                    '">Open now</a>';
                                applyStatus.style.color = "#5fe3c5";
                                applyStatus.style.display = "block";
                                window.setTimeout(() => {
                                    window.location.href = result.conversationUrl;
                                }, 600);
                                return;
                            }
                            applyStatus.textContent =
                                "Deal room created. Watch your DMs for the room link.";
                            applyStatus.style.color = "#5fe3c5";
                            applyStatus.style.display = "block";
                            applyForm.reset();
                            if (applicantInput && applicantDefaultContact) {
                                applicantInput.value = applicantDefaultContact;
                            }
                        } catch (error) {
                            applyStatus.textContent =
                                error.message ?? "Failed to send request.";
                            applyStatus.style.color = "#ff5c5c";
                            applyStatus.style.display = "block";
                        } finally {
                            applySubmitButton.disabled = false;
                            applySubmitButton.textContent = submitLabel;
                        }
                    });
                }

                // Discovery rail paddles
                document.querySelectorAll(".mh-browse .am-shelf").forEach((shelf) => {
                    const rail = shelf.querySelector("[data-rail]");
                    const prev = shelf.querySelector("[data-rail-prev]");
                    const next = shelf.querySelector("[data-rail-next]");
                    if (!rail || !prev || !next) return;
                    const step = () => Math.max(rail.clientWidth * 0.85, 220);
                    const sync = () => {
                        prev.disabled = rail.scrollLeft <= 4;
                        next.disabled = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4;
                    };
                    prev.addEventListener("click", () => rail.scrollBy({ left: -step(), behavior: "smooth" }));
                    next.addEventListener("click", () => rail.scrollBy({ left: step(), behavior: "smooth" }));
                    rail.addEventListener("scroll", sync, { passive: true });
                    sync();
                });

                // Initial render & wiring
                const initialPosts = initialPayload.result?.posts ?? [];
                const initialFiltered = applyVerificationFilter(initialPosts);
                const initialMeta = state.verification
                    ? {
                          ...(initialPayload.result ?? {
                              page: 1,
                              pageSize: 12,
                              total: initialFiltered.length,
                              pageCount: 1,
                              hasNext: false,
                              hasPrevious: false,
                          }),
                          total: initialFiltered.length,
                          page: 1,
                          pageCount: 1,
                          hasNext: false,
                          hasPrevious: false,
                      }
                    : initialPayload.result ?? {
                          page: 1,
                          pageSize: 12,
                          total: 0,
                          pageCount: 1,
                          hasNext: false,
                          hasPrevious: false,
                      };
                // Cards are already server-rendered. Seed the interaction map
                // without destroying and rebuilding the same DOM on startup.
                initialPosts.forEach((post) => postsById.set(post.id, post));
                mountDecorationLayers(resultsEl);
                openPostFromQuery();
                updatePagination(initialMeta);
                updateResultsMeta(initialMeta, state.verification ? initialFiltered.length : undefined);
                updateFilterOptions(initialPayload); // seeds select options (including hiring-role) from Setup
                const savedFilters = loadSavedFilters();
                // Restoring saved filters would immediately navigate a public
                // viewer away from the URL they actually asked for.
                if (!publicViewer && applySavedFilters(savedFilters)) {
                    fetchPosts();
                }
            });
        </script>
    `;

    return res.send(
        renderPage({
            title: segment ? SEGMENT_COPY[segment].eyebrow : "Marketplace",
            body,
            // Keep navActive on /marketplace so data-page stays "marketplace" and
            // all scoped marketplace CSS applies to the segment pages too.
            navActive: "/marketplace",
            sessionUser,
            showStaffNav,
            csrfToken: session ? createCsrfToken(session.id) : undefined,
            experienceFlags: {
                premiumActive: Boolean(premiumState?.active),
                premiumExpiresAt: premiumState?.expiresAt
                    ? new Date(premiumState.expiresAt).toISOString()
                    : null,
            },
            seo: {
                // One canonical per lane: never the raw request URL, whose
                // filter/pagination/post params would each self-canonicalize
                // as a distinct indexable page.
                url: buildAbsoluteUrl(marketplaceBasePath),
                description: segment
                    ? SEGMENT_META_DESCRIPTION[segment]
                    : DEFAULT_META_DESCRIPTION,
                // Filtered, paginated, and spotlight permutations are thin
                // duplicates of the lane page: crawl through, do not index.
                ...(hasActiveFilterParams ||
                requestedPostId ||
                (!segment && selectedAudience)
                    ? { robots: "noindex, follow" }
                    : {}),
                keywords: [
                    "creator marketplace",
                    "verified listings",
                    "servers",
                    "creative network",
                    "marketplace listings",
                    "VinDevs",
                ],
                badge: "Marketplace",
            },
        }),
    );
}
