import type { Request, Response } from "express";
import { buildAbsoluteUrl } from "@utils/render";
import { getAllGuilds } from "@/services/GuildService";
import { Prisma } from "@utils/prisma";
import {
    appendVisibleGuildFieldFilters,
    getHiddenGuildIds,
    isHiddenGuildId,
} from "@/services/GuildVisibilityService";
import { buildListingPath } from "@/routes/marketplace/listing/[slug]";

// A sitemap is a machine-readable index, not a dump of the database. Each
// collection is capped, and whatever a cap drops is logged so a truncated
// sitemap can never be mistaken for a complete one.
const MARKETPLACE_LISTING_LIMIT = 2000;
const PORTFOLIO_LIMIT = 2000;

const logDropped = (label: string, total: number, limit: number) => {
    if (total > limit) {
        console.warn(
            `[sitemap] ${label}: ${total - limit} of ${total} entries omitted (cap ${limit}). Raise the cap or split the sitemap.`,
        );
    }
};

/**
 * `<loc>` is XML, not HTML. Slugs and ids come from user-authored titles, so
 * every URL is escaped before it is written into the document.
 */
const escapeXml = (value: string) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");

type UrlEntry = {
    path: string;
    lastMod?: string;
    changefreq?: string;
    priority?: string;
};

const toIsoDate = (value: Date | string | null | undefined) => {
    if (!value) return undefined;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return undefined;
    return date.toISOString().split("T")[0];
};

const formatUrlEntry = (entry: UrlEntry) => {
    const lastmodTag = entry.lastMod
        ? `<lastmod>${escapeXml(entry.lastMod)}</lastmod>`
        : "";
    const changefreq = entry.changefreq ?? "weekly";
    const priority = entry.priority ?? (entry.path === "/" ? "1.0" : "0.7");
    return `
        <url>
            <loc>${escapeXml(buildAbsoluteUrl(entry.path))}</loc>
            ${lastmodTag}
            <changefreq>${escapeXml(changefreq)}</changefreq>
            <priority>${escapeXml(priority)}</priority>
        </url>
    `;
};

// The discovery path: land, browse the marketplace, open a creator. These
// carry a higher priority than the community surfaces.
const DISCOVERY_PATHS = new Set([
    "/marketplace",
    "/portfolios",
    "/guilds",
]);

export async function GET(req: Request, res: Response) {
    const today = new Date().toISOString().split("T")[0];

    const staticPaths = [
        "/",
        // Marketplace reads are public, so every browse surface is indexable.
        // The create/apply/license pages stay out: they are write surfaces and
        // still require a linked Discord account.
        "/marketplace",
        "/marketplace/community",
        "/marketplace/talent",
        "/marketplace/studios",
        "/marketplace/hiring",
        "/marketplace/assets",
        // "/promoted-games" is deliberately absent. Paid placement is paused,
        // the page is intentionally out of signed-out navigation, and it now
        // serves "noindex, follow" while that is true. Re-add it at launch,
        // together with a public entry point that links to it.
        "/portfolios",
        "/skills",
        "/guilds",
        // Guild & Partner Network. The program page, the directory and the
        // application form are public reads. /network/dashboard and
        // /network/applications/* are deliberately absent: both serve
        // "noindex, nofollow" because they are one operator's own state.
        "/network",
        "/network/directory",
        "/network/apply",
        "/join/vindevs",
        "/help",
        "/tickets",
        "/currency",
        // "/middleman" is deliberately absent: robots.txt disallows it and
        // internalSurface stamps it noindex, so submitting it was a straight
        // contradiction between our own two crawler directives.
        "/announcements",
        "/legal/terms",
        "/legal/privacy",
        "/verify",
    ];

    // Mirrors the canonical predicate in `fetchMarketplacePostById`: Approved
    // only, and never a listing whose guild is hidden. Anything looser would
    // publish URLs that the listing route answers with a real 404.
    const hiddenGuildIds = getHiddenGuildIds();
    const listingWhere = appendVisibleGuildFieldFilters(
        { post_status: "Approved" },
        ["guildId", "sourceGuildId"],
    ) as Record<string, unknown>;
    if (hiddenGuildIds.length) {
        const existingAnd = Array.isArray(listingWhere.AND)
            ? (listingWhere.AND as Record<string, unknown>[])
            : listingWhere.AND
              ? [listingWhere.AND as Record<string, unknown>]
              : [];
        listingWhere.AND = [
            ...existingAnd,
            { deliveries: { none: { guildId: { in: hiddenGuildIds } } } },
        ];
    }

    // Every capped collection is fetched WITH a matching `count()`. Comparing
    // `array.length` against the cap can never exceed it (the array was fetched
    // with `take: <cap>`), so a truncation warning built on the array length
    // can never fire, the sitemap would silently start dropping entries.
    const [
        guilds,
        portfolios,
        portfolioTotal,
        publicKnowledgeEntries,
        listings,
        listingTotal,
    ] = await Promise.all([
        getAllGuilds().catch(() => []),
        Prisma.portfolio
            .findMany({
                // `isPublic` was previously ignored here, so approved but
                // private portfolios were advertised to crawlers. This is the
                // same predicate the public directory uses.
                where: { status: "Approved", isPublic: true },
                select: { slug: true, updatedAt: true },
                take: PORTFOLIO_LIMIT,
            })
            .catch(() => []),
        Prisma.portfolio
            .count({ where: { status: "Approved", isPublic: true } })
            .catch(() => 0),
        Prisma.publicKnowledgeEntry
            .findMany({
                where: {
                    status: "PUBLISHED",
                    moderationStatus: "APPROVED",
                },
                select: { publicId: true, updatedAt: true },
            })
            .catch(() => []),
        Prisma.marketplacePost
            .findMany({
                where: listingWhere as any,
                select: {
                    post_id: true,
                    post_title: true,
                    guildId: true,
                    sourceGuildId: true,
                    updatedAt: true,
                },
                // Selection is by creation order, not `updatedAt`: `@updatedAt`
                // force-stamps on every write, so a recency window over it
                // would reshuffle the sitemap on unrelated edits.
                orderBy: { createdAt: "desc" },
                take: MARKETPLACE_LISTING_LIMIT,
            })
            .catch(() => []),
        Prisma.marketplacePost
            .count({ where: listingWhere as any })
            .catch(() => 0),
    ]);

    // Hidden guilds are filtered out for the same reason the listing branch
    // below filters on them: publishing the id to crawlers surfaces a guild that
    // is deliberately not discoverable.
    const guildPaths = guilds
        .filter((guild) => !isHiddenGuildId(guild.id ?? null))
        .map((guild) => ({
            path: `/guilds/${encodeURIComponent(guild.id)}`,
            lastMod: today,
        }));
    const portfolioPaths = portfolios
        .filter((p): p is (typeof portfolios)[number] & { slug: string } =>
            Boolean(p?.slug),
        )
        .map((p) => ({
            path: `/portfolios/${encodeURIComponent(p.slug)}`,
            lastMod: toIsoDate(p.updatedAt) ?? today,
        }));
    const publicKnowledgePaths = publicKnowledgeEntries.map((entry) => ({
        path: `/help/${encodeURIComponent(entry.publicId)}`,
        lastMod: toIsoDate(entry.updatedAt) ?? today,
    }));
    const listingPaths = listings
        // Belt and braces on top of the query filter: a listing attached to a
        // hidden guild must never reach a crawler.
        .filter(
            (post) =>
                !isHiddenGuildId(post.guildId ?? null) &&
                !isHiddenGuildId(post.sourceGuildId ?? null),
        )
        .map((post) => ({
            path: buildListingPath({
                id: post.post_id,
                title: post.post_title,
            }),
            lastMod: toIsoDate(post.updatedAt) ?? today,
            changefreq: "daily",
            priority: "0.6",
        }));

    // Asset detail pages are public and self-canonicalizing, but were absent
    // here even though the asset index was listed, so search engines knew the
    // shelf existed and none of the products on it.
    const assetListings = await Prisma.assetListing
        .findMany({
            where: { status: "APPROVED" },
            select: { id: true, updatedAt: true },
            orderBy: { createdAt: "desc" },
            take: MARKETPLACE_LISTING_LIMIT,
        })
        .catch(() => []);
    const assetPaths = assetListings.map((listing) => ({
        path: `/marketplace/assets/${encodeURIComponent(listing.id)}`,
        lastMod: toIsoDate(listing.updatedAt) ?? today,
        changefreq: "weekly",
        priority: "0.6",
    }));

    logDropped("marketplace listings", listingTotal, MARKETPLACE_LISTING_LIMIT);
    logDropped("portfolios", portfolioTotal, PORTFOLIO_LIMIT);

    const urls = [
        ...staticPaths.map((path) =>
            formatUrlEntry({
                path,
                lastMod: today,
                priority: DISCOVERY_PATHS.has(path)
                    ? "0.9"
                    : path === "/"
                      ? "1.0"
                      : "0.7",
            }),
        ),
        ...listingPaths.map(formatUrlEntry),
        ...assetPaths.map(formatUrlEntry),
        ...guildPaths.map(formatUrlEntry),
        ...portfolioPaths.map(formatUrlEntry),
        ...publicKnowledgePaths.map(formatUrlEntry),
    ].join("");

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`;

    res.header("Content-Type", "application/xml");
    return res.send(xml);
}
