import type { Request, Response } from "express";
import {
    resolveSessionFromRequest,
    type WebSession,
} from "@/services/AuthService/sessionStore";
import { userHasProviderIdentity } from "@/services/AuthService/identities";
import {
    defaultDiscordAvatar,
    resolvePublicCreatorIdentities,
} from "@/services/PublicKnowledgeService";
import type { MarketplacePostView } from "@/services/MarketplaceService/web";
import type { AssetListingView } from "@/services/AssetMarketplaceService";

export const hasDiscordMarketplaceAccess = async (
    session: WebSession | null | undefined
) => {
    if (!session) return false;
    if (session.authProvider === "discord") return true;
    return userHasProviderIdentity(session.user.id, "discord");
};

export const getMarketplaceDiscordLoginUrl = (redirectTo = "/marketplace") =>
    `/login/start?redirect=${encodeURIComponent(redirectTo)}`;

/**
 * Marketplace reads are public (ReAudit Stage B). A wall that still renders is
 * a dead end for a crawler, so every remaining gate page must send this robots
 * directive AND a non-200 status. `marketplaceGateHttpStatus` picks the status.
 */
export const MARKETPLACE_GATE_ROBOTS = "noindex, nofollow, noarchive";

/** 401 for an anonymous visitor, 403 for a signed-in account without Discord. */
export const marketplaceGateHttpStatus = (
    session: WebSession | null | undefined
) => (session ? 403 : 401);

// Body markup only. The robots directive belongs in <head>, so every caller
// passes `seo: { robots: MARKETPLACE_GATE_ROBOTS }` to renderPage instead of
// carrying an inert meta tag down here where crawlers ignore it.
export const renderMarketplaceDiscordGate = (redirectTo = "/marketplace") => `
    <section class="hero">
        <div>
            <div class="subtle">Marketplace</div>
            <h1>Connect Discord to continue</h1>
            <p>General accounts can use Google or GitHub, but marketplace access requires a linked Discord account for trust, reviews, and delivery.</p>
            <div style="margin-top:20px;display:flex;gap:12px;flex-wrap:wrap;">
                <a class="apply-button" href="${getMarketplaceDiscordLoginUrl(redirectTo)}">Connect Discord</a>
                <a class="ghost-button" href="/profile">Back to profile</a>
            </div>
        </div>
    </section>
`;

export const resolveMarketplaceDiscordSession = async (
    req: Request,
    res: Response
) => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({
            success: false,
            error: "Authentication required.",
            loginUrl: getMarketplaceDiscordLoginUrl(req.originalUrl || "/marketplace"),
        });
        return null;
    }

    if (!(await hasDiscordMarketplaceAccess(session))) {
        res.status(403).json({
            success: false,
            error: "Connect Discord before using the marketplace.",
            loginUrl: getMarketplaceDiscordLoginUrl(req.originalUrl || "/marketplace"),
        });
        return null;
    }

    return session;
};

// ---------------------------------------------------------------------------
// Public browsing (ReAudit Stage B, root cause 3)
// ---------------------------------------------------------------------------

/**
 * READ is public, WRITE/INTERACTION is not.
 *
 * `canInteract` is the old `hasDiscordMarketplaceAccess` answer and still gates
 * creating, applying, messaging, licensing, bookmarking, boosting and insights.
 * `isPublic` is its inverse and is the ONLY flag that may drive redaction: a
 * viewer who cannot interact must never receive another member's Discord
 * identity, and has no identity of their own to leak back onto the page.
 */
export type MarketplaceViewer = {
    session: WebSession | null;
    userId: string | null;
    canInteract: boolean;
    isPublic: boolean;
};

export const resolveMarketplaceViewer = async (
    session: WebSession | null | undefined
): Promise<MarketplaceViewer> => {
    const canInteract = await hasDiscordMarketplaceAccess(session);
    return {
        session: session ?? null,
        userId: session?.user?.id ?? null,
        canInteract,
        isPublic: !canInteract,
    };
};

/**
 * JSON guard for interaction endpoints. Identical behaviour to
 * `resolveMarketplaceDiscordSession`, named for what it now means: browse paths
 * no longer call it, only write/interaction paths do.
 */
export const requireMarketplaceInteraction = resolveMarketplaceDiscordSession;

const escapeGateHtml = (value: unknown) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

/**
 * The sign-in prompt shown AT the point of interaction, never before browsing.
 * Deliberately quiet: it states what signing in unlocks and nothing else.
 */
export const renderMarketplaceSignInPrompt = (options: {
    redirectTo: string;
    heading?: string;
    body?: string;
    actionLabel?: string;
    className?: string;
    note?: string;
    secondaryHref?: string;
    secondaryLabel?: string;
}) => {
    const heading = options.heading ?? "Sign in to continue";
    const body =
        options.body ??
        "Browsing is open to everyone. Signing in with Discord is what lets you start a protected deal.";
    const actionLabel = options.actionLabel ?? "Sign in with Discord";
    const secondaryHref = options.secondaryHref ?? "/marketplace/hiring";
    const secondaryLabel = options.secondaryLabel ?? "How protection works";
    return `
        <div class="panel marketplace-signin-prompt${options.className ? ` ${escapeGateHtml(options.className)}` : ""}">
            <div>
                <h3 style="margin:0 0 6px;">${escapeGateHtml(heading)}</h3>
                <p class="subtle" style="margin:0;">${escapeGateHtml(body)}</p>
                ${options.note ? `<p class="subtle" style="margin:8px 0 0;">${escapeGateHtml(options.note)}</p>` : ""}
            </div>
            <div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
                <a class="apply-button" href="${escapeGateHtml(
                    getMarketplaceDiscordLoginUrl(options.redirectTo)
                )}">${escapeGateHtml(actionLabel)}</a>
                <a class="ghost-button" href="${escapeGateHtml(secondaryHref)}">${escapeGateHtml(secondaryLabel)}</a>
            </div>
        </div>
    `;
};

// ---------------------------------------------------------------------------
// Redaction primitives
// ---------------------------------------------------------------------------

const DISCORD_SNOWFLAKE = /^\d{15,21}$/;

export const isDiscordSnowflake = (value: unknown): value is string =>
    typeof value === "string" && DISCORD_SNOWFLAKE.test(value);

/**
 * A Discord CDN URL embeds the snowflake it belongs to, so the URL is itself an
 * identifier. Anything carrying one is replaced with the deterministic default
 * embed avatar (a 0-5 bucket index, not a reversible id).
 */
export const publicSafeAvatarUrl = (
    userId: string,
    url?: string | null
): string => {
    const fallback = defaultDiscordAvatar(userId || "0");
    if (!url) return fallback;
    if (userId && url.includes(userId)) return fallback;
    if (/\/(avatars|banners|icons|guilds|users)\/\d{15,21}\b/.test(url)) {
        return fallback;
    }
    return url;
};

/**
 * A Discord CDN path embeds the snowflake it belongs to, so any URL carrying
 * one is an identifier. `publicSafeAvatarUrl` swaps it for the neutral embed
 * avatar; a field that is not an avatar (a portfolio thumbnail) has no neutral
 * stand-in, so it is dropped instead of substituted.
 */
const publicSafeMediaUrl = (url?: string | null): string | null => {
    if (!url) return null;
    if (/\/(avatars|banners|icons|guilds|users)\/\d{15,21}\b/.test(url)) {
        return null;
    }
    return url;
};

export type PublicIdentity = {
    displayName: string;
    avatarUrl: string;
};

const NEUTRAL_CREATOR_LABEL = "VinDevs creator";

/**
 * `UserIdentitySnapshot.username` is not guaranteed to be a bare username: two
 * of the snapshot writers fall back to `message.author.tag`, so legacy rows
 * hold `name#1234`, and a row could hold the raw snowflake. Either shape is a
 * Discord identifier and must never reach a public viewer. The client repaint
 * has the same check (`asset-market.js` `looksLikeDiscordIdentity`), this is
 * the server-side half, so SSR is never looser than the repaint.
 */
export const isDiscordIdentityShaped = (value: unknown): boolean => {
    if (typeof value !== "string") return false;
    const name = value.trim();
    if (!name) return false;
    return DISCORD_SNOWFLAKE.test(name) || /#\d{1,5}$/.test(name);
};

export const neutralPublicIdentity = (
    userId?: string | null
): PublicIdentity => ({
    displayName: NEUTRAL_CREATOR_LABEL,
    avatarUrl: defaultDiscordAvatar(userId || "0"),
});

/**
 * Batch identity resolution for public viewers. Names come from
 * `resolvePublicCreatorIdentities` (newest `UserIdentitySnapshot`); the neutral
 * fallback is seeded for every id so that helper's own
 * `Creator <last 4 of the snowflake>` default can never reach the page.
 */
export const buildPublicIdentityMap = async (
    userIds: Array<string | null | undefined>
): Promise<Map<string, PublicIdentity>> => {
    const ids = Array.from(
        new Set(userIds.filter((id): id is string => Boolean(id)))
    );
    const identities = new Map<string, PublicIdentity>();
    if (!ids.length) return identities;

    const fallbackNames = new Map<string, string | null | undefined>();
    for (const id of ids) fallbackNames.set(id, NEUTRAL_CREATOR_LABEL);

    const resolved = await resolvePublicCreatorIdentities(
        ids,
        fallbackNames
    ).catch(() => null);

    for (const id of ids) {
        const entry = resolved?.get(id);
        const name = entry?.displayName?.trim() || "";
        identities.set(id, {
            displayName:
                name && !isDiscordIdentityShaped(name)
                    ? name
                    : NEUTRAL_CREATOR_LABEL,
            avatarUrl: publicSafeAvatarUrl(id, entry?.avatarUrl ?? null),
        });
    }
    return identities;
};

export const publicIdentityFor = (
    identities: Map<string, PublicIdentity>,
    userId?: string | null
): PublicIdentity =>
    (userId ? identities.get(userId) : undefined) ??
    neutralPublicIdentity(userId);

/**
 * The single choke point for marketplace listing redaction. Returns a COPY:
 * `queryMarketplacePosts` hands back cached objects, so mutating a post in
 * place would poison the cache for signed-in viewers too.
 *
 * Trust and safety signals (`trust`, `verification`, `flagged`, `premium`,
 * `boost`, `signals`) are deliberately preserved: a logged-out buyer still has
 * to see the badges and the warnings.
 */
export const redactMarketplacePostForPublic = (
    post: MarketplacePostView,
    identities: Map<string, PublicIdentity>
): MarketplacePostView => {
    const identity = publicIdentityFor(identities, post.author?.id ?? null);
    return {
        ...post,
        author: {
            id: "",
            tag: identity.displayName,
            avatarUrl: identity.avatarUrl,
        },
        // Discord routing data is an identifier set of its own.
        messageUrl: null,
        guildId: null,
        sourceGuildId: null,
        deliveries: [],
        // deliveryCount / deliveryLabel are counts only ("3 guilds"), so the
        // reach signal survives while the ids behind it do not.
        bookmarked: false,
        // `post.portfolio` is built field by field and carries no Discord id,
        // but `thumbnailUrl` is an arbitrary absolute URL the creator supplied,
        // so it is scrubbed like any other image field.
        portfolio: post.portfolio
            ? {
                  ...post.portfolio,
                  thumbnailUrl: publicSafeMediaUrl(post.portfolio.thumbnailUrl),
              }
            : post.portfolio,
    };
};

export const redactMarketplacePostsForPublic = (
    posts: MarketplacePostView[],
    identities: Map<string, PublicIdentity>
): MarketplacePostView[] =>
    posts.map((post) => redactMarketplacePostForPublic(post, identities));

/**
 * Asset equivalent. `seller.id` is a Discord snowflake and is also the value
 * behind `?sellerId=`, so it is cleared rather than rewritten: a public caller
 * reaches a seller through their portfolio URL, never through their id.
 *
 * `seller.portfolio` is a nested `PublicPortfolioReference` and carries the
 * SAME snowflake in `discordId`, so clearing `seller.id` alone de-anonymises
 * every seller who has a public portfolio. The rest of that object (`id` is a
 * cuid, `slug`/`url`/`title`/`tagline`/`availability`/`rateCard` are the
 * already-public portfolio page) stays; `thumbnailUrl` is scrubbed because it
 * is an arbitrary absolute URL and can be a Discord CDN path.
 */
export const redactAssetListingForPublic = (
    listing: AssetListingView,
    identities: Map<string, PublicIdentity>
): AssetListingView => {
    const identity = publicIdentityFor(identities, listing.seller?.id ?? null);
    const portfolio = listing.seller?.portfolio ?? null;
    return {
        ...listing,
        seller: {
            ...listing.seller,
            id: "",
            tag: identity.displayName,
            portfolio: portfolio
                ? {
                      ...portfolio,
                      discordId: "",
                      thumbnailUrl: publicSafeMediaUrl(portfolio.thumbnailUrl),
                  }
                : null,
        },
    };
};

export const redactAssetListingsForPublic = (
    listings: AssetListingView[],
    identities: Map<string, PublicIdentity>
): AssetListingView[] =>
    listings.map((listing) => redactAssetListingForPublic(listing, identities));
