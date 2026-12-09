import ms from "ms";

export const DISCORD_TIMEOUT_MAX_MS = ms("28d");
export const DEFAULT_MODERATION_MIN_MS = 60 * 1000;

const WEEK_RE = /^(\d+(?:\.\d+)?)\s*w(?:eek)?s?$/i;
const MONTH_RE = /^(\d+(?:\.\d+)?)\s*mo(?:nth)?s?$/i;

export type ModerationDuration = {
    label: string;
    durationMs: number | null;
    endTimestamp: string | null;
    permanent: boolean;
    capped: boolean;
};

export const formatDuration = (durationMs: number | null, permanent = false) => {
    if (permanent) return "Permanent";
    if (!durationMs) return "Not scheduled";
    return ms(durationMs, { long: true });
};

export const parseModerationDuration = (
    value: string | null | undefined,
    options: {
        now?: number;
        allowPermanent?: boolean;
        minMs?: number;
        maxMs?: number;
        capAtMax?: boolean;
        defaultMs?: number;
    } = {}
): ModerationDuration => {
    const now = options.now ?? Date.now();
    const minMs = options.minMs ?? DEFAULT_MODERATION_MIN_MS;
    const raw = value?.trim();

    if (!raw) {
        if (!options.defaultMs) {
            throw new Error("Provide a duration such as 30m, 12h, 7d, or perm.");
        }
        return {
            label: formatDuration(options.defaultMs),
            durationMs: options.defaultMs,
            endTimestamp: String(now + options.defaultMs),
            permanent: false,
            capped: false,
        };
    }

    const lowered = raw.toLowerCase();
    if (["perm", "permanent", "forever", "indefinite"].includes(lowered)) {
        if (!options.allowPermanent) {
            throw new Error("This action requires a specific duration.");
        }
        return {
            label: "Permanent",
            durationMs: null,
            endTimestamp: null,
            permanent: true,
            capped: false,
        };
    }

    let durationMs: number | undefined;
    const weekMatch = raw.match(WEEK_RE);
    const monthMatch = raw.match(MONTH_RE);
    if (weekMatch) {
        durationMs = Number(weekMatch[1]) * 7 * 24 * 60 * 60 * 1000;
    } else if (monthMatch) {
        durationMs = Number(monthMatch[1]) * 30 * 24 * 60 * 60 * 1000;
    } else {
        const parsed = ms(raw as ms.StringValue);
        durationMs = typeof parsed === "number" ? parsed : undefined;
    }

    if (!durationMs || !Number.isFinite(durationMs)) {
        throw new Error("Invalid duration. Use formats like 30m, 6h, 2d, 2w, 1mo, or perm.");
    }
    if (durationMs < minMs) {
        throw new Error(`Duration must be at least ${formatDuration(minMs)}.`);
    }

    let capped = false;
    if (options.maxMs && durationMs > options.maxMs) {
        if (!options.capAtMax) {
            throw new Error(`Duration cannot exceed ${formatDuration(options.maxMs)}.`);
        }
        durationMs = options.maxMs;
        capped = true;
    }

    return {
        label: capped ? `${formatDuration(durationMs)} (capped)` : formatDuration(durationMs),
        durationMs,
        endTimestamp: String(now + durationMs),
        permanent: false,
        capped,
    };
};

