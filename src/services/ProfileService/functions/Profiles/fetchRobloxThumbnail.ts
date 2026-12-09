import { persistentCacheStore } from "@/services/CacheStore";

const ROBLOX_THUMBNAIL_CACHE_NAMESPACE = "roblox-thumbnails";
const ROBLOX_THUMBNAIL_CACHE_TTL_MS = 10 * 60 * 1000;
const ROBLOX_THUMBNAIL_CACHE_STALE_TTL_MS = 24 * 60 * 60 * 1000;

export const fetchRobloxThumbnail = async (
    robloxId: string | null | undefined
) => {
    if (!robloxId) return null;

    return persistentCacheStore.getOrLoad<string | null>(
        ROBLOX_THUMBNAIL_CACHE_NAMESPACE,
        String(robloxId),
        async () => {
            try {
                const { default: noblox } = await import("noblox.js");
                const { getPlayerThumbnail } = noblox;
                const thumbnailHeadshot = await getPlayerThumbnail(
                    Number(robloxId),
                    420,
                    "png",
                    true,
                    "body"
                );
                return thumbnailHeadshot?.[0]?.imageUrl ?? null;
            } catch {
                return null;
            }
        },
        {
            ttlMs: ROBLOX_THUMBNAIL_CACHE_TTL_MS,
            staleTtlMs: ROBLOX_THUMBNAIL_CACHE_STALE_TTL_MS,
            tags: ["roblox-thumbnail", `roblox-thumbnail:${robloxId}`],
            persistNull: true,
            useStaleIfLoaderReturnsNull: true,
        }
    );
};
