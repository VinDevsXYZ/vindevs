import {
    fetchGameDetails,
    resolveUniverseId,
} from "@/services/PromotedGamesService";
import {
    gameImportLimits,
    type ExperienceReading,
    type FailedExperienceReading,
    type GameImport,
    type GameOperationsReading,
    type GamePassReading,
} from "@contracts/game-operations";

const ID = /^[1-9]\d{0,15}$/;
const ROBLOX_DOMAINS = new Set([
    "roblox.com",
    "www.roblox.com",
    "create.roblox.com",
]);
const PUBLIC_API = "https://apis.roblox.com";
const PAGE_SIZE = 50;
const MAX_PASS_PAGES = 4;

function safeId(value: unknown): string | null {
    const text =
        typeof value === "number" || typeof value === "string"
            ? String(value)
            : "";
    return ID.test(text) && Number.isSafeInteger(Number(text)) ? text : null;
}

function asRecord(input: unknown): Record<string, unknown> {
    return input && typeof input === "object" && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : {};
}

export function experienceReference(
    input: unknown,
): { placeId: string } | { universeId: string } | null {
    if (
        typeof input !== "string" ||
        input.length > gameImportLimits.referenceLength
    )
        return null;
    const reference = input.trim();
    const numeric = safeId(reference);
    if (numeric) return { placeId: numeric };
    const universe = reference.match(/^universe:\s*(\d+)$/i);
    if (universe) {
        const id = safeId(universe[1]);
        return id ? { universeId: id } : null;
    }
    try {
        const url = new URL(
            /^(?:www\.|create\.)?roblox\.com\//i.test(reference)
                ? `https://${reference}`
                : reference,
        );
        if (
            url.protocol !== "https:" ||
            !ROBLOX_DOMAINS.has(url.hostname) ||
            url.username ||
            url.password ||
            url.port
        )
            return null;
        const match =
            url.hostname === "create.roblox.com"
                ? url.pathname.match(
                      /^\/dashboard\/creations\/experiences\/(\d+)(?:\/|$)/,
                  )
                : url.pathname.match(/^\/games\/(\d+)(?:\/|$)/);
        const id = safeId(match?.[1]);
        if (!id) return null;
        return url.hostname === "create.roblox.com"
            ? { universeId: id }
            : { placeId: id };
    } catch {
        return null;
    }
}

/**
 * A game is identified by one reference and nothing else. Its passes and their
 * prices are whatever Roblox lists for that game at read time, so the caller
 * never enumerates pass IDs and a pass added after the last read still shows up.
 */
export function parseGameImports(input: unknown): GameImport[] | string {
    if (
        !Array.isArray(input) ||
        input.length === 0 ||
        input.length > gameImportLimits.peers + 1
    ) {
        return "Enter your game and up to three games to compare.";
    }
    const games: GameImport[] = [];
    for (const [index, raw] of input.entries()) {
        const experience =
            typeof raw === "string" ? raw : asRecord(raw).experience;
        const label = index === 0 ? "Your game" : `Comparison game ${index}`;
        if (
            typeof experience !== "string" ||
            !experienceReference(experience)
        ) {
            return `${label}: Enter a Roblox game link, place ID, or Creator Dashboard experience link.`;
        }
        games.push({ experience: experience.trim() });
    }
    return games;
}

async function readRoblox(url: URL) {
    const response = await fetch(url, {
        headers: {
            "User-Agent": "VinDevsGameOps/1.0",
            Accept: "application/json",
        },
        signal: AbortSignal.timeout(10_000),
        redirect: "follow",
    });
    if (!response.ok) throw new Error(`Roblox returned ${response.status}`);
    return asRecord(await response.json());
}

const count = (value: unknown) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0
        ? value
        : null;

const status = (value: unknown) => (typeof value === "boolean" ? value : null);

const name = (value: unknown) =>
    typeof value === "string" ? value.trim().slice(0, 160) || null : null;

/**
 * Reads every pass Roblox lists for the universe. The pass list is the whole
 * point of the read, so a game whose list fails is reported as `unavailable`
 * rather than silently appearing to sell nothing.
 */
async function readCatalog(universeId: string) {
    const found = new Map<string, GamePassReading>();
    let cursor = "";
    let passScope: ExperienceReading["passScope"] = "partial";

    for (let page = 0; page < MAX_PASS_PAGES; page += 1) {
        const url = new URL(
            `/game-passes/v1/universes/${universeId}/game-passes`,
            PUBLIC_API,
        );
        url.searchParams.set("passView", "Full");
        url.searchParams.set("pageSize", String(PAGE_SIZE));
        if (cursor) url.searchParams.set("pageToken", cursor);
        try {
            const reply = await readRoblox(url);
            if (!Array.isArray(reply.gamePasses))
                throw new Error("No game-pass list");
            for (const entry of reply.gamePasses) {
                const pass = asRecord(entry);
                const id = safeId(pass.id);
                if (id)
                    found.set(id, {
                        id,
                        name:
                            name(pass.displayName) ??
                            name(pass.name) ??
                            `Pass ${id}`,
                        price:
                            count(pass.userBasePriceInRobux) ??
                            count(pass.price),
                        onSale: status(pass.isForSale),
                    });
            }
            cursor =
                typeof reply.nextPageToken === "string"
                    ? reply.nextPageToken
                    : "";
            if (!cursor) {
                passScope = "catalog";
                break;
            }
        } catch {
            if (page === 0) passScope = "unavailable";
            break;
        }
    }
    return { passes: [...found.values()], passScope };
}

async function readExperience(
    input: GameImport,
): Promise<ExperienceReading | FailedExperienceReading> {
    const reference = experienceReference(input.experience);
    const base = { reference: input.experience };
    if (!reference)
        return { ...base, error: "That experience reference is invalid." };
    try {
        let universeId: string | null = null;
        if ("universeId" in reference) {
            universeId = reference.universeId;
        } else {
            try {
                universeId = await resolveUniverseId(Number(reference.placeId));
            } catch {
                universeId = null;
            }
            if (!universeId || !safeId(universeId)) {
                universeId = reference.placeId;
            }
        }
        if (!universeId || !safeId(universeId))
            return {
                ...base,
                error: "Roblox could not find that game. Check that the link, place ID, or universe ID is public and try again.",
            };
        const game = asRecord(await fetchGameDetails(universeId));
        const placeId = safeId(game.rootPlaceId);
        const gameName = name(game.name);
        if (
            !placeId ||
            !gameName ||
            safeId(game.id) !== universeId ||
            game.isContentRestricted === true
        ) {
            return {
                ...base,
                error: "Roblox did not return a public experience for that link or ID. Check that the game is public and try again.",
            };
        }
        const { passes, passScope } = await readCatalog(universeId);
        return {
            ...base,
            universeId,
            placeId,
            name: gameName,
            creator: name(asRecord(game.creator).name),
            playing: count(game.playing),
            visits: count(game.visits),
            favorites: count(game.favoritedCount),
            updatedAt:
                typeof game.updated === "string" &&
                Number.isFinite(Date.parse(game.updated))
                    ? game.updated
                    : null,
            passes,
            passScope,
        };
    } catch {
        return {
            ...base,
            error: "Couldn’t reach Roblox for this game. Check the reference or try again shortly.",
        };
    }
}

export async function readGameOperations(
    games: GameImport[],
): Promise<GameOperationsReading> {
    return {
        checkedAt: new Date().toISOString(),
        games: await Promise.all(games.map(readExperience)),
    };
}
