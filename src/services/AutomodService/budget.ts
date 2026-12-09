/**
 * Per-guild spend caps for the AI layers.
 *
 * The synchronous detectors are free; the text and vision layers are not, and
 * they are reached from a path with no natural back-pressure, one spammer, or
 * one image-heavy channel, can spend a month of budget in an evening. These
 * buckets are a cost ceiling, not a rate limiter, which is why a plain fixed
 * hourly window is enough: the seam between two windows can burst to roughly
 * 2× the hourly figure, and that is an acceptable trade for holding no
 * per-call bookkeeping on the hot path.
 *
 * Exhausting a budget is never an error. The engine simply falls back to the
 * synchronous verdict it already computed.
 */

const HOUR_MS = 3_600_000;

/**
 * Windows older than two hours are dropped on write. Two rather than one so the
 * immediately previous window survives long enough to be read by the health
 * endpoint right after an hour rolls over.
 */
const WINDOW_RETENTION_HOURS = 2;

/**
 * Hard process-wide kill switch, read once at load.
 *
 * Deliberately not hot-reloadable: this is the lever someone pulls at 3am when
 * a provider bill or a prompt-injection incident means "stop calling out, now",
 * and it should take a restart to undo rather than a config write from the same
 * dashboard that may be the problem.
 */
const rawAiDisabled = (process.env.AUTOMOD_AI_DISABLED ?? "")
    .trim()
    .toLowerCase();
export const aiDisabledByEnv: boolean =
    rawAiDisabled === "1" || rawAiDisabled === "true";

type BudgetWindow = {
    /** Epoch hour index this window covers. */
    hour: number;
    textConsumed: number;
    visionConsumed: number;
    /** Budget seen on the most recent consume attempt, so the health endpoint
     *  can report `remaining` without being handed the guild config again. */
    textLimit: number | null;
    visionLimit: number | null;
};

const windows = new Map<string, BudgetWindow>();
let lastPrunedHour = -1;

const epochHour = (now: number) => Math.floor(now / HOUR_MS);

/** Runs at most once per hour: the map is keyed by guild, so a full walk is
 *  cheap, but there is no reason to pay for it on every message. */
const pruneWindows = (hour: number) => {
    if (hour === lastPrunedHour) return;
    lastPrunedHour = hour;
    for (const [guildId, window] of windows) {
        if (hour - window.hour >= WINDOW_RETENTION_HOURS) {
            windows.delete(guildId);
        }
    }
};

const currentWindow = (guildId: string, hour: number): BudgetWindow => {
    let window = windows.get(guildId);
    if (!window || window.hour !== hour) {
        window = {
            hour,
            textConsumed: 0,
            visionConsumed: 0,
            textLimit: null,
            visionLimit: null,
        };
        windows.set(guildId, window);
    }
    return window;
};

/**
 * A budget that is absent, zero or negative means "do not call". Fail-closed is
 * correct for spend: a config that failed to load must not authorise unlimited
 * calls, and a guild that wants the layer will have set a number.
 */
const normalizeBudget = (value: unknown): number => {
    const parsed = typeof value === "number" ? value : Number.NaN;
    if (!Number.isFinite(parsed) || parsed < 1) return 0;
    return Math.floor(parsed);
};

const consume = (
    guildId: string,
    hourlyBudget: number,
    now: number,
    layer: "text" | "vision",
): boolean => {
    if (aiDisabledByEnv) return false;
    const budget = normalizeBudget(hourlyBudget);
    if (budget === 0) return false;

    const hour = epochHour(now);
    pruneWindows(hour);
    const window = currentWindow(guildId, hour);

    if (layer === "text") {
        window.textLimit = budget;
        if (window.textConsumed >= budget) return false;
        window.textConsumed += 1;
        return true;
    }

    window.visionLimit = budget;
    if (window.visionConsumed >= budget) return false;
    window.visionConsumed += 1;
    return true;
};

/** Claim one text-layer call. Returns false when the layer must be skipped. */
export const tryConsumeAiText = (
    guildId: string,
    hourlyBudget: number,
    now: number = Date.now(),
): boolean => consume(guildId, hourlyBudget, now, "text");

/** Claim one vision-layer call. Vision is charged per message, not per image,
 *  batching several attachments into one request stays a single unit. */
export const tryConsumeAiVision = (
    guildId: string,
    hourlyBudget: number,
    now: number = Date.now(),
): boolean => consume(guildId, hourlyBudget, now, "vision");

export type AiBudgetUsage = {
    consumed: number;
    /** Null until the layer has been asked at least once this hour, the budget
     *  lives in the guild config, and this module is only told it on consume. */
    limit: number | null;
    remaining: number | null;
};

export type AiBudgetState = {
    guildId: string;
    disabledByEnv: boolean;
    hourStartedAt: number;
    text: AiBudgetUsage;
    vision: AiBudgetUsage;
};

const usage = (consumed: number, limit: number | null): AiBudgetUsage => ({
    consumed,
    limit,
    remaining: limit === null ? null : Math.max(0, limit - consumed),
});

/** Read-only snapshot for the health endpoint; never creates a window. */
export const getBudgetState = (
    guildId: string,
    now: number = Date.now(),
): AiBudgetState => {
    const hour = epochHour(now);
    const window = windows.get(guildId);
    const live = window && window.hour === hour ? window : null;
    return {
        guildId,
        disabledByEnv: aiDisabledByEnv,
        hourStartedAt: hour * HOUR_MS,
        text: usage(live?.textConsumed ?? 0, live?.textLimit ?? null),
        vision: usage(live?.visionConsumed ?? 0, live?.visionLimit ?? null),
    };
};
