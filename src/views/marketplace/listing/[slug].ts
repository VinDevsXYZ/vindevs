// View model for /marketplace/listing/:slug — the public face of one listing.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE CREATOR IS REDACTED FOR EVERY VIEWER, signed in or not. This page is
// indexable, so it is the one marketplace surface a crawler can read in full:
// no Discord snowflake, no tag, no CDN avatar, no message deep link, no
// contact details. `redactMarketplacePostForPublic` returns a copy, so the
// shared listing cache is never mutated.
//
// `portfolioUrl` is the side-channel that redaction alone does not close. An
// EXTERNAL portfolio link is a creator-supplied arbitrary URL — frequently a
// Discord invite — that survives redaction and hands an anonymous visitor a
// way off the platform before any protected request exists. Internal VinDevs
// portfolios render for everyone; external links only for signed-in viewers,
// who could already reach the creator through a hire request anyway.
//
// ONE DURABLE ADDRESS PER LISTING. A stale title slug is a 301, not a second
// indexable copy of the same listing.
//
// The id is never trimmed: legacy marketplace ids can carry spaces, and
// trimming one turns a real listing into a 404.

import {
    buildPublicIdentityMap,
    redactMarketplacePostForPublic,
    resolveMarketplaceViewer,
} from "@/services/AuthService/marketplaceAccess";
import {
    fetchMarketplacePostById,
    type MarketplacePostView,
} from "@/services/MarketplaceService/web";
import { MIDDLEMAN_HOLD_DAYS } from "@/services/MiddlemanService/policy";
import { buildAbsoluteUrl } from "@/utils/html";
import type { ViewLoader, ViewResult } from "../../_types";

export const NOT_FOUND_ROBOTS = "noindex, follow";

/**
 * The id is the durable half of the URL and the title is the readable half.
 * Marketplace ids are opaque and legacy rows can carry spaces or hyphens, so
 * the two halves are joined by a DOUBLE hyphen: `slugifyTitle` collapses every
 * run of non-alphanumerics to a single `-`, which means the title half can
 * never contain `--` and the FIRST `--` is always the separator.
 */
const SLUG_SEPARATOR = "--";
const MAX_TITLE_SLUG_LENGTH = 72;

const slugifyTitle = (value: string | null | undefined) =>
    String(value ?? "")
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, MAX_TITLE_SLUG_LENGTH)
        .replace(/-+$/g, "");

/** Logical (un-encoded) slug for a listing. Never trims or rewrites the id. */
export const buildListingSlug = (listing: {
    id: string;
    title?: string | null;
}) => {
    const titleSlug = slugifyTitle(listing.title);
    return titleSlug ? `${titleSlug}${SLUG_SEPARATOR}${listing.id}` : listing.id;
};

/** Canonical path. Ids may contain spaces, so the segment is always encoded. */
export const buildListingPath = (listing: {
    id: string;
    title?: string | null;
}) => `/marketplace/listing/${encodeURIComponent(buildListingSlug(listing))}`;

/**
 * Recover the listing id from a requested slug. Express has already decoded the
 * path segment, so the id half comes back exactly as it is stored.
 */
const listingIdCandidates = (slug: string) => {
    const separatorAt = slug.indexOf(SLUG_SEPARATOR);
    if (separatorAt > 0) {
        const tail = slug.slice(separatorAt + SLUG_SEPARATOR.length);
        // The whole slug is kept as a fallback for the rare id that itself
        // contains `--` and was published without a title half.
        return tail ? [tail, slug] : [slug];
    }
    return [slug];
};

/** A single positive USD figure, or null. Ranges and free text never become a price. */
const parseOfferPriceUsd = (value: string | null | undefined) => {
    const raw = String(value ?? "")
        .replace(/[$,\s]/g, "")
        .trim();
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const buildListingDescription = (post: MarketplacePostView) => {
    const source =
        post.shortDescription?.trim() ||
        post.description?.trim() ||
        post.headline?.trim() ||
        "";
    const flattened = source.replace(/\s+/g, " ").trim();
    if (!flattened) {
        return `${post.title} on the VinDevs marketplace.`;
    }
    return flattened.length > 220
        ? `${flattened.slice(0, 217).trimEnd()}...`
        : flattened;
};

export type MetaFact = { label: string; value: string; detail?: string };

/** Zero-value and placeholder facts are dropped, never rendered as "0". */
const buildMetaFacts = (post: MarketplacePostView): MetaFact[] => {
    const facts: MetaFact[] = [];
    const roleLabel = post.roleLabel ?? post.role;
    const categoryLabel = post.categoryLabel ?? post.intentLabel;
    if (roleLabel) {
        facts.push({
            label: "Skill",
            value: roleLabel,
            detail: categoryLabel ?? undefined,
        });
    } else if (categoryLabel) {
        facts.push({ label: "Category", value: categoryLabel });
    }
    if (post.paymentSummary) {
        facts.push({ label: "Budget", value: post.paymentSummary });
    }
    // Availability and response expectation are part of the public listing
    // contract when the creator has provided them. Turnaround and revision
    // terms have no data source yet, so they are omitted rather than faked.
    const availability = post.portfolio?.availability?.trim();
    if (availability) {
        facts.push({ label: "Availability", value: availability });
    }
    if (post.trust?.responseTimeLabel) {
        facts.push({
            label: "Response time",
            value: `Typically ${post.trust.responseTimeLabel}`,
        });
    }
    if (post.audienceLabel) {
        facts.push({ label: "Listed in", value: post.audienceLabel });
    }
    if (post.deliveryCount > 0) {
        facts.push({
            label: "Shared to",
            value: `${post.deliveryCount.toLocaleString("en-US")} server${post.deliveryCount === 1 ? "" : "s"}`,
        });
    }
    if (post.postedLabel) {
        facts.push({ label: "Posted", value: post.postedLabel });
    }
    return facts;
};

/** Trust signals only where the underlying value is real. */
const buildTrustSignals = (post: MarketplacePostView) => {
    const signals: string[] = [];
    if (post.category === "for-hire" && post.verification === "verified") {
        signals.push("Skill verified by VinDevs review");
    }
    if (post.trust?.identityLinked) {
        signals.push("Creator identity linked");
    }
    if (post.trust?.robloxVerified) {
        signals.push("Roblox account verified");
    }
    if (post.trust?.responseTimeLabel) {
        signals.push(`Usually replies in ${post.trust.responseTimeLabel}`);
    }
    if (post.signals?.deals && post.signals.deals > 0) {
        signals.push(
            post.signals.deals === 1
                ? "1 protected deal started from this listing"
                : `${post.signals.deals.toLocaleString("en-US")} protected deals started from this listing`,
        );
    }
    if (post.portfolio) {
        signals.push("Published portfolio attached");
    }
    return signals;
};

export type MarketplaceListingViewData = {
    /** Redacted for every viewer. Never the raw post. */
    listing: MarketplacePostView;
    canonicalPath: string;
    canonicalUrl: string;
    description: string;
    metaFacts: MetaFact[];
    trustSignals: string[];
    /** A real single price, or null for a range or free text. */
    offerPriceUsd: number | null;
    creatorName: string;
    /** null when the link is external and the viewer is anonymous. */
    portfolioUrl: string | null;
    /** The viewer's id, for the analytics the route emits. Null when public. */
    viewerUserId: string | null;
    /** Whether this viewer may act on the listing at all (hire, message). */
    canInteract: boolean;
    /**
     * Whether URLs in the seller's description may become links. False for
     * anonymous viewers: a free-text description is the last unguarded contact
     * channel on this indexable page, so for them URLs stay as plain text.
     */
    linkifyDescription: boolean;
    holdDays: number;
};

export const load: ViewLoader<MarketplaceListingViewData> = async (
    ctx,
): Promise<ViewResult<MarketplaceListingViewData>> => {
    const viewer = await resolveMarketplaceViewer(ctx.session);

    const notFound: ViewResult<MarketplaceListingViewData> = {
        kind: "error",
        status: 404,
        code: "listing_not_found",
        message:
            "The link may have expired, or the listing was withdrawn or is awaiting review.",
        shell: {
            title: "Listing not found",
            description:
                "This marketplace listing is no longer available. Browse the open listings instead.",
            navActive: "/marketplace",
            sessionUser: ctx.sessionUser,
            showStaffNav: ctx.showStaffNav,
            seo: {
                url: buildAbsoluteUrl("/marketplace"),
                robots: NOT_FOUND_ROBOTS,
            },
        },
    };

    // Never `.trim()` an id: legacy marketplace ids can carry spaces.
    const rawSlug = typeof ctx.params.slug === "string" ? ctx.params.slug : "";
    if (!rawSlug) return notFound;

    let post: MarketplacePostView | null = null;
    for (const candidate of listingIdCandidates(rawSlug)) {
        // `fetchMarketplacePostById` is the canonical predicate: Approved only,
        // hidden guilds excluded. Anything it does not return is a real 404.
        post = await fetchMarketplacePostById(candidate).catch(() => null);
        if (post) break;
    }
    if (!post) return notFound;

    const canonicalSlug = buildListingSlug(post);
    if (rawSlug !== canonicalSlug) {
        return { kind: "redirect", status: 301, location: buildListingPath(post) };
    }

    const identities = await buildPublicIdentityMap([post.author?.id]).catch(
        () => new Map(),
    );
    const listing = redactMarketplacePostForPublic(post, identities);

    const canonicalPath = buildListingPath(listing);
    const description = buildListingDescription(listing);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: listing.title,
                description,
                navActive: "/marketplace",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: buildAbsoluteUrl(canonicalPath),
                    title: `${listing.title} - VinDevs Marketplace`,
                    description,
                    type: "article",
                    badge: "Marketplace",
                    // A listing held for safety review must not be indexed
                    // while the review is open.
                    robots: listing.flagged ? NOT_FOUND_ROBOTS : "index, follow",
                    ...(listing.thumbnailUrl
                        ? {
                              image: {
                                  url: listing.thumbnailUrl,
                                  alt: listing.title,
                              },
                          }
                        : {}),
                },
            },
            data: {
                listing,
                canonicalPath,
                canonicalUrl: buildAbsoluteUrl(canonicalPath),
                description,
                metaFacts: buildMetaFacts(listing),
                trustSignals: buildTrustSignals(listing),
                offerPriceUsd: parseOfferPriceUsd(listing.payment?.usd),
                creatorName: listing.author?.tag || "VinDevs creator",
                portfolioUrl:
                    listing.portfolio?.external && !viewer.userId
                        ? null
                        : (listing.portfolio?.url ?? null),
                viewerUserId: viewer.userId ?? null,
                canInteract: viewer.canInteract,
                linkifyDescription: Boolean(viewer.userId),
                holdDays: MIDDLEMAN_HOLD_DAYS,
            },
        },
    };
};

export default load;
