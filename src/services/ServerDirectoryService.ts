import Configuration from "@/Configuration";
import { container } from "@sapphire/framework";
import { getAllGuilds } from "@/services/GuildService";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { listRemovedGuildIds } from "@/services/GuildRegistrationService";
import { persistentCacheStore } from "@/services/CacheStore";

export type ServerDirectoryEntry = {
    id: string;
    name: string;
    slug: string;
    isMainServer: boolean;
};

const mainServerSeeds: ServerDirectoryEntry[] = [
    {
        id: Configuration.discordApp.servers.main,
        name: "VinDevs",
        slug: "vindevs",
        isMainServer: true,
    },
];

// A real Discord guild id is a numeric snowflake. When VINDEVS_MAIN_SERVER_ID
// is unset or misconfigured, Configuration falls back to a placeholder ("0",
// "dummy", …). Without this guard the seed loop below can't fetch that fake id
// from Discord, hits its catch branch, and fabricates a phantom
// { id: "<placeholder>", name: "VinDevs" } directory entry, which is why the
// careers switcher renders two identical "VinDevs" rows. Requiring a valid
// snowflake ensures only a genuinely configured main server ever seeds the
// directory; the real VinDevs still arrives via getAllGuilds() registration.
const isValidGuildSnowflake = (id: string): boolean => /^\d{17,20}$/.test(id);

const seeds = mainServerSeeds.filter(
    (seed, index, arr): seed is ServerDirectoryEntry =>
        isValidGuildSnowflake(seed.id) &&
        !isHiddenGuildId(seed.id) &&
        arr.findIndex((candidate) => candidate.id === seed.id) === index
);

const seedIds = seeds.map((seed) => seed.id);

const guildNameCache = new Map<string, ServerDirectoryEntry>();
const SERVER_DIRECTORY_CACHE_NAMESPACE = "server-directory";
const SERVER_DIRECTORY_CACHE_TTL_MS = 30 * 60 * 1000;
const SERVER_DIRECTORY_CACHE_STALE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const hydrateServerDirectoryEntryCache = async () => {
    if (guildNameCache.size) return true;

    const entries = await persistentCacheStore.getEntries<ServerDirectoryEntry>(
        SERVER_DIRECTORY_CACHE_NAMESPACE,
        {
            allowStale: true,
        }
    );
    if (!entries.length) return false;

    guildNameCache.clear();
    for (const entry of entries) {
        guildNameCache.set(entry.key, entry.value);
    }

    return true;
};

const persistServerDirectoryEntryCache = async (guilds: ServerDirectoryEntry[]) => {
    await persistentCacheStore.replaceNamespace(
        SERVER_DIRECTORY_CACHE_NAMESPACE,
        guilds.map((guild) => ({
            key: guild.id,
            value: guild,
            ttlMs: SERVER_DIRECTORY_CACHE_TTL_MS,
            staleTtlMs: SERVER_DIRECTORY_CACHE_STALE_TTL_MS,
            tags: ["server-directory", `server-directory:${guild.id}`],
        }))
    );
};

export const fetchServerDirectory = async (): Promise<ServerDirectoryEntry[]> => {
    await hydrateServerDirectoryEntryCache();
    const removedGuildIds = new Set(await listRemovedGuildIds());
    const registeredGuilds = await getAllGuilds();
    for (const guild of registeredGuilds) {
        if (isHiddenGuildId(guild.id)) continue;
        if (removedGuildIds.has(guild.id)) continue;
        guildNameCache.set(guild.id, {
            id: guild.id,
            name: guild.name,
            slug: guild.slug,
            isMainServer: Boolean(guild.isMainServer),
        });
    }

    for (const id of seedIds) {
        if (removedGuildIds.has(id)) continue;
        const seed = seeds.find((candidate) => candidate.id === id);
        if (guildNameCache.has(id)) continue;
        try {
            const guild =
                container.client.guilds.cache.get(id) ??
                (await container.client.guilds.fetch(id));
            if (guild) {
                guildNameCache.set(id, {
                    id,
                    name: guild.name,
                    slug: guild.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
                    isMainServer: Boolean(seed?.isMainServer ?? id === Configuration.discordApp.servers.main),
                });
            }
        } catch (error) {
            guildNameCache.set(id, {
                id,
                name: seed?.name ?? `Guild ${id}`,
                slug: seed?.slug ?? id,
                isMainServer: Boolean(seed?.isMainServer ?? id === Configuration.discordApp.servers.main),
            });
        }
    }

    const resolvedGuilds = Array.from(guildNameCache.values())
        .filter((guild) => !removedGuildIds.has(guild.id))
        .filter((guild): guild is ServerDirectoryEntry => Boolean(guild))
        // Drop any non-snowflake id from every source, not just this run's
        // seed, but also placeholder phantoms ("dummy"/"0") that a pre-fix run
        // already persisted into the directory cache and that get reloaded by
        // hydrateServerDirectoryEntryCache(). persistServerDirectoryEntryCache
        // below rewrites the filtered list, so a poisoned cache self-heals.
        .filter((guild) => isValidGuildSnowflake(guild.id))
        .filter((guild) => !isHiddenGuildId(guild.id));

    guildNameCache.clear();
    for (const guild of resolvedGuilds) {
        guildNameCache.set(guild.id, guild);
    }

    await persistServerDirectoryEntryCache(resolvedGuilds);
    return resolvedGuilds;
};

export const getConfiguredServerIds = async () =>
    (await fetchServerDirectory()).map((guild) => guild.id);

export const getMainServerSeeds = () => seeds.map((seed) => ({ ...seed }));
