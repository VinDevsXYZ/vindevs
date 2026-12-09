import { Prisma } from "@/utils/prisma";
import { logWarn } from "@/utils/logger";
import { PROMOTION_TIERS } from "@/services/Payments/promotionTiers";

/** Do not re-fetch a healthy game's stats more often than this. */
const ROBLOX_REFRESH_MS = 5 * 60 * 1000;
/**
 * Do not re-fetch a *failing* game more often than this.
 *
 * Failures used to leave `statsFetchedAt` untouched, so a deleted place, a
 * private universe or a Roblox 429 was retried on every single page load,
 * forever, and under rate limiting that is self-reinforcing. Stamping a
 * shorter backoff keeps a transient blip from freezing a live game's numbers
 * for a full refresh window while still capping the retry rate.
 */
const ROBLOX_FAILURE_BACKOFF_MS = 60 * 1000;
/** Roblox is a third party on the render path. It does not get to hang a page. */
const ROBLOX_TIMEOUT_MS = 10_000;
/** Ceiling on concurrent outbound Roblox requests from one render. */
const ROBLOX_MAX_CONCURRENCY = 4;

/**
 * A message that is safe to show the person who typed the input.
 *
 * The checkout route used to decide between 400 and 500 by substring-matching
 * the thrown message, which meant a Stripe error reading "Invalid API Key
 * provided: sk_live_…" was classified as the buyer's fault (it contains
 * "valid") and echoed back to the browser. Errors that are genuinely about user
 * input announce themselves with this type instead.
 */
export class PromotionInputError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "PromotionInputError";
    }
}

const parsePlaceIdFromUrl = (value: string) => {
    try {
        const normalized = value.startsWith("http") ? value : `https://${value}`;
        const url = new URL(normalized);
        const placeParam =
            url.searchParams.get("placeId") ||
            url.searchParams.get("PlaceId") ||
            url.searchParams.get("placeid");
        if (placeParam && /^\d+$/.test(placeParam)) {
            return Number(placeParam);
        }
        const match = url.pathname.match(/\/games\/(\d+)/i);
        if (match && match[1]) {
            return Number(match[1]);
        }
        return null;
    } catch {
        return null;
    }
};

const fetchJson = async <T>(url: string): Promise<T> => {
    const response = await fetch(url, {
        headers: {
            "User-Agent": "VinDevsPromotions/1.0",
        },
        signal: AbortSignal.timeout(ROBLOX_TIMEOUT_MS),
    });
    if (!response.ok) {
        throw new Error(`Roblox request failed (${response.status}).`);
    }
    return (await response.json()) as T;
};

export const resolveUniverseId = async (placeId: number) => {
    const data = await fetchJson<{ universeId?: number }>(
        `https://apis.roblox.com/universes/v1/places/${placeId}/universe`
    );
    return typeof data?.universeId === "number" ? String(data.universeId) : null;
};

export const fetchGameDetails = async (universeId: string) => {
    const data = await fetchJson<{ data?: Array<any> }>(
        `https://games.roblox.com/v1/games?universeIds=${encodeURIComponent(universeId)}`
    );
    const game = Array.isArray(data?.data) ? data.data[0] : null;
    return game ?? null;
};

const fetchGameThumbnail = async (universeId: string) => {
    try {
        const primary = await fetchJson<{ data?: Array<{ imageUrl?: string | null }> }>(
            `https://thumbnails.roblox.com/v1/games/multiget?universeIds=${encodeURIComponent(
                universeId
            )}&size=768x432&format=Png&isCircular=false`
        );
        const primaryItem = Array.isArray(primary?.data) ? primary.data[0] : null;
        if (primaryItem?.imageUrl) {
            return primaryItem.imageUrl;
        }
    } catch {
        // Fall back to icon endpoint below.
    }

    try {
        const fallback = await fetchJson<{ data?: Array<{ imageUrl?: string | null }> }>(
            `https://thumbnails.roblox.com/v1/games/icons?universeIds=${encodeURIComponent(
                universeId
            )}&size=512x512&format=Png&isCircular=false`
        );
        const fallbackItem = Array.isArray(fallback?.data) ? fallback.data[0] : null;
        return fallbackItem?.imageUrl ?? null;
    } catch {
        return null;
    }
};

const mapGamePayload = (game: any) => ({
    gameName: typeof game?.name === "string" ? game.name : null,
    creatorName:
        typeof game?.creator?.name === "string" ? game.creator.name : null,
    creatorId:
        typeof game?.creator?.id === "number" ? String(game.creator.id) : null,
    activePlayers:
        typeof game?.playing === "number" ? Math.max(0, Math.floor(game.playing)) : null,
    visits: typeof game?.visits === "number" ? Math.max(0, Math.floor(game.visits)) : null,
    favorites:
        typeof game?.favoritedCount === "number"
            ? Math.max(0, Math.floor(game.favoritedCount))
            : null,
    maxPlayers:
        typeof game?.maxPlayers === "number" ? Math.max(0, Math.floor(game.maxPlayers)) : null,
    gameCreatedAt: game?.created ? new Date(game.created) : null,
    gameUpdatedAt: game?.updated ? new Date(game.updated) : null,
});

export const preparePromotionFromUrl = async (url: string) => {
    const placeId = parsePlaceIdFromUrl(url);
    if (!placeId || !Number.isFinite(placeId)) {
        throw new PromotionInputError(
            "That does not look like a Roblox game link. Copy the link from the game's page, like https://www.roblox.com/games/1234567890/game-name.",
        );
    }

    const universeId = await resolveUniverseId(placeId).catch(() => {
        throw new PromotionInputError(
            "We could not check that link with Roblox. Either that game no longer exists or Roblox did not respond. Wait a minute and try again."
        );
    });
    if (!universeId) {
        throw new PromotionInputError(
            "We could not find a Roblox game at that link. Check the link and try again."
        );
    }

    const game = await fetchGameDetails(universeId).catch(() => null);
    if (!game) {
        throw new PromotionInputError(
            "Roblox did not return details for that game. Try again in a minute."
        );
    }

    const thumbnailUrl = await fetchGameThumbnail(universeId).catch(() => null);

    return {
        placeId,
        universeId,
        ...mapGamePayload(game),
        thumbnailUrl,
        statsFetchedAt: new Date(),
    };
};

type RefreshablePromotion = {
    id: string;
    universeId?: string | null;
    statsFetchedAt?: Date | null;
};

/**
 * Refresh one promotion's Roblox stats, if it is stale enough to be worth it.
 *
 * Generic over the row so callers keep the full record type: the previous
 * signature returned a union of "the narrow input" and "the updated row", which
 * meant every caller downstream had to treat the promotion as `any`.
 */
export const refreshPromotionStats = async <T extends RefreshablePromotion>(
    promotion: T
): Promise<T> => {
    if (!promotion.universeId) return promotion;
    if (promotion.statsFetchedAt) {
        const age = Date.now() - promotion.statsFetchedAt.getTime();
        if (age < ROBLOX_REFRESH_MS) return promotion;
    }

    // Every exit below stamps `statsFetchedAt`, including the failures. An
    // unstamped failure is retried on every render for the life of the row.
    const markAttempt = async (backoffMs: number) => {
        const stamp = new Date(Date.now() - (ROBLOX_REFRESH_MS - backoffMs));
        await Prisma.gamePromotion
            .update({
                where: { id: promotion.id },
                data: { statsFetchedAt: stamp },
            })
            .catch(() => undefined);
        return { ...promotion, statsFetchedAt: stamp };
    };

    try {
        const game = await fetchGameDetails(promotion.universeId);
        if (!game) {
            logWarn("Roblox returned no game for a promoted universe", {
                promotionId: promotion.id,
                universeId: promotion.universeId,
            });
            return (await markAttempt(ROBLOX_FAILURE_BACKOFF_MS)) as T;
        }
        const thumbnailUrl = await fetchGameThumbnail(promotion.universeId).catch(
            () => null
        );
        const updated = await Prisma.gamePromotion.update({
            where: { id: promotion.id },
            data: {
                ...mapGamePayload(game),
                thumbnailUrl: thumbnailUrl ?? undefined,
                statsFetchedAt: new Date(),
            },
        });
        return updated as unknown as T;
    } catch (error) {
        logWarn("Failed to refresh promoted game stats", {
            promotionId: promotion.id,
            universeId: promotion.universeId,
            error: error instanceof Error ? error.message : String(error),
        });
        return (await markAttempt(ROBLOX_FAILURE_BACKOFF_MS)) as T;
    }
};

/** Run `worker` over `items` with a ceiling on how many are in flight at once. */
const mapWithConcurrency = async <T, R>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<R>
): Promise<R[]> => {
    const results = new Array<R>(items.length);
    let cursor = 0;
    const runners = Array.from(
        { length: Math.min(limit, items.length) },
        async () => {
            while (cursor < items.length) {
                const index = cursor++;
                results[index] = await worker(items[index]!);
            }
        }
    );
    await Promise.all(runners);
    return results;
};

/** Statuses whose Roblox stats nobody is looking at. */
const REFRESHABLE_STATUSES = new Set(["ACTIVE", "PAUSED"]);

/**
 * Load both promotion views in one pass.
 *
 * These used to be two exported functions the page called concurrently. An
 * owner's own ACTIVE promotion appears in both lists, so both copies read the
 * same stale `statsFetchedAt`, both passed the freshness gate, and both fetched
 * and wrote, doubling the outbound calls for exactly the rows most likely to
 * be shown. Refreshing the union once and projecting both views from it removes
 * that by construction.
 */
export const loadPromotionViews = async ({
    ownerId,
    activeLimit = 9,
    ownerLimit = 20,
}: {
    ownerId?: string | null;
    activeLimit?: number;
    ownerLimit?: number;
}) => {
    const [active, owned] = await Promise.all([
        Prisma.gamePromotion.findMany({
            where: {
                status: "ACTIVE",
                OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            },
            orderBy: { activatedAt: "desc" },
            take: activeLimit,
        }),
        ownerId
            ? Prisma.gamePromotion.findMany({
                  where: { ownerId },
                  orderBy: { createdAt: "desc" },
                  take: ownerLimit,
              })
            : Promise.resolve([]),
    ]);

    const union = new Map<string, (typeof active)[number]>();
    for (const promo of [...active, ...owned]) union.set(promo.id, promo);

    const refreshTargets = Array.from(union.values()).filter((promo) =>
        REFRESHABLE_STATUSES.has(String(promo.status))
    );
    const refreshed = await mapWithConcurrency(
        refreshTargets,
        ROBLOX_MAX_CONCURRENCY,
        (promo) => refreshPromotionStats(promo)
    );
    for (const promo of refreshed) union.set(promo.id, promo);

    const project = (rows: typeof active) =>
        rows.map((row) => union.get(row.id) ?? row);

    return {
        active: project(active),
        owned: project(owned),
    };
};

export const resolvePromotionStatusLabel = (status: string | null | undefined) => {
    switch (status) {
        case "ACTIVE":
            return "Active";
        case "PAUSED":
            return "Paused";
        case "CANCELLED":
            return "Cancelled";
        case "EXPIRED":
            return "Expired";
        case "PENDING_PAYMENT":
            return "Pending payment";
        default:
            return status ? status.replace(/_/g, " ") : "Pending";
    }
};

export const getPromotionPriceLabel = () =>
    `${PROMOTION_TIERS.monthly.priceLabel} / month`;

export const resolvePromotionPriceCents = () => PROMOTION_TIERS.monthly.cents;
