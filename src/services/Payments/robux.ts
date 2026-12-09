import Configuration from "@/Configuration";
import {
    getRobuxVinTokenPackById,
    resolveRobuxPackByGamePassId,
} from "@/services/Payments/catalog";

const PLACEHOLDER = {
    GAMEPASS_ID: /\{GAMEPASS_ID\}/g,
    PACK_ID: /\{PACK_ID\}/g,
    ORDER_ID: /\{ORDER_ID\}/g,
    ROBLOX_ID: /\{ROBLOX_ID\}/g,
};

const randomSuffix = () =>
    Math.floor(Math.random() * 1_000_000)
        .toString(36)
        .padStart(4, "0");

const sanitizeGamePassId = (value: string | null | undefined) =>
    String(value ?? "")
        .replace(/[^0-9]/g, "")
        .trim();

const fallbackGamePassBaseUrl = (gamePassId: string) =>
    `https://www.roblox.com/game-pass/${encodeURIComponent(gamePassId)}`;

const ensureGamePassPath = (inputUrl: string, gamePassId: string) => {
    const fallback = fallbackGamePassBaseUrl(gamePassId);
    try {
        const parsed = new URL(inputUrl);
        const sanitizedPath = parsed.pathname.replace(/\/+$/, "");
        const hasPassIdPath = /\/game-pass\/[0-9]+(?:\/|$)/i.test(parsed.pathname);
        if (!hasPassIdPath) {
            if (/\/game-pass$/i.test(sanitizedPath)) {
                parsed.pathname =
                    sanitizedPath + "/" + encodeURIComponent(gamePassId);
            } else if (parsed.hostname.toLowerCase().endsWith("roblox.com")) {
                parsed.pathname =
                    "/game-pass/" + encodeURIComponent(gamePassId);
            }
        }
        return parsed.toString();
    } catch {
        return fallback;
    }
};

const resolveCheckoutBaseUrl = (options: {
    gamePassId: string;
    template: string | null;
}) => {
    const { gamePassId, template } = options;
    const fallback = fallbackGamePassBaseUrl(gamePassId);
    if (!template || !template.trim()) return fallback;
    return ensureGamePassPath(
        template
            .trim()
            .replace(PLACEHOLDER.GAMEPASS_ID, encodeURIComponent(gamePassId)),
        gamePassId
    );
};

export const generateRobuxOrderId = (userId: string, packId: string) =>
    ["rbx", packId, userId.slice(0, 6), Date.now().toString(36), randomSuffix()].join(
        "_"
    );

export const buildRobuxCheckoutUrl = (options: {
    packId: string;
    orderId: string;
    robloxId: string;
}) => {
    const { packId, orderId, robloxId } = options;
    const pack = getRobuxVinTokenPackById(packId);
    if (!pack) {
        throw new Error("Robux pack not found.");
    }
    const gamePassId = sanitizeGamePassId(pack.gamePassId ?? "");
    if (!gamePassId) {
        throw new Error(
            `Robux pack "${pack.id}" is missing a valid gamepass id in ROBLOX_VINTOKEN_GAMEPASS_MAP.`
        );
    }

    const template = Configuration.thirdParty.robuxPayments.checkoutTemplate;
    const baseUrl = resolveCheckoutBaseUrl({ gamePassId, template });

    const withPlaceholders = baseUrl
        .replace(PLACEHOLDER.GAMEPASS_ID, encodeURIComponent(gamePassId))
        .replace(PLACEHOLDER.PACK_ID, encodeURIComponent(pack.id))
        .replace(PLACEHOLDER.ORDER_ID, encodeURIComponent(orderId))
        .replace(PLACEHOLDER.ROBLOX_ID, encodeURIComponent(robloxId));

    const checkout = new URL(ensureGamePassPath(withPlaceholders, gamePassId));
    if (!checkout.searchParams.has("pack")) {
        checkout.searchParams.set("pack", pack.id);
    }
    if (!checkout.searchParams.has("order")) {
        checkout.searchParams.set("order", orderId);
    }
    if (!checkout.searchParams.has("robloxId")) {
        checkout.searchParams.set("robloxId", robloxId);
    }
    if (!checkout.searchParams.has("source")) {
        checkout.searchParams.set("source", "vindevs");
    }

    return {
        pack,
        url: checkout.toString(),
    };
};

export const buildRobuxGamePassCheckoutUrl = (options: {
    gamePassId: string;
    orderId: string;
    robloxId?: string | null;
    source?: string | null;
    packId?: string | null;
    extraQuery?: Record<string, string | number | boolean | null | undefined>;
}) => {
    const gamePassId = sanitizeGamePassId(options.gamePassId);
    if (!gamePassId) {
        throw new Error("A valid numeric gamepass id is required.");
    }

    const template = Configuration.thirdParty.robuxPayments.checkoutTemplate;
    const baseUrl = resolveCheckoutBaseUrl({ gamePassId, template });
    const withPlaceholders = baseUrl
        .replace(PLACEHOLDER.GAMEPASS_ID, encodeURIComponent(gamePassId))
        .replace(
            PLACEHOLDER.PACK_ID,
            encodeURIComponent(options.packId?.trim() || "middleman")
        )
        .replace(PLACEHOLDER.ORDER_ID, encodeURIComponent(options.orderId))
        .replace(
            PLACEHOLDER.ROBLOX_ID,
            encodeURIComponent(options.robloxId?.trim() || "")
        );

    const checkout = new URL(ensureGamePassPath(withPlaceholders, gamePassId));

    if (!checkout.searchParams.has("order")) {
        checkout.searchParams.set("order", options.orderId);
    }
    const robloxId = options.robloxId?.trim();
    if (robloxId && !checkout.searchParams.has("robloxId")) {
        checkout.searchParams.set("robloxId", robloxId);
    }
    if (!checkout.searchParams.has("source")) {
        checkout.searchParams.set("source", options.source?.trim() || "vindevs");
    }

    Object.entries(options.extraQuery ?? {}).forEach(([key, value]) => {
        if (value === null || typeof value === "undefined") return;
        checkout.searchParams.set(key, String(value));
    });

    return checkout.toString();
};

export const resolvePackForRobuxConfirmation = (input: {
    packId?: string | null;
    gamePassId?: string | null;
}) => {
    const packId = input.packId?.trim() ?? "";
    if (packId.length) {
        const fromPack = getRobuxVinTokenPackById(packId);
        if (fromPack) return fromPack;
    }

    const gamePassId = input.gamePassId?.trim() ?? "";
    if (gamePassId.length) {
        const fromGamePass = resolveRobuxPackByGamePassId(gamePassId);
        if (fromGamePass) return fromGamePass;
    }

    return null;
};
