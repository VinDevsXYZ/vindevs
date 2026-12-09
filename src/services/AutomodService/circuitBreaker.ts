/**
 * Runtime safety breakers.
 *
 * The failure this file exists to prevent is not abuse, it is us. A single bad
 * lexicon entry, or a threshold typo that turns `log` into `delete`, can wipe
 * hundreds of legitimate messages in a couple of minutes, and no review catches
 * every such edit before it ships. So the engine puts a ceiling on its OWN
 * action rate per guild, latches when that ceiling is crossed, and stops
 * enforcing until a human re-arms it.
 *
 * The latch is deliberately manual. An auto-reset would let a runaway config
 * oscillate, burn the quota, cool off, burn it again, which is slower but not
 * less destructive, and it hides the incident instead of surfacing it.
 *
 * Everything here is synchronous, in-process and allocation-light: it sits on
 * the hot path, and it has to keep working when the database does not.
 */

/** Windows the two limits are measured over. Named to match the config keys. */
const GUILD_WINDOW_MS = 5 * 60_000;
const AUTHOR_WINDOW_MS = 10 * 60_000;

/**
 * Fallbacks used when a guild's stored limits are missing or nonsense (config
 * arrives as JSON from the datastore, so it can be anything). Failing to a
 * conservative number is right: an unreadable limit must not mean "unlimited".
 */
const DEFAULT_MAX_ACTIONS_PER_5_MIN = 30;
const DEFAULT_MAX_ACTIONS_PER_AUTHOR_PER_10_MIN = 5;

/**
 * Absolute ceilings, applied on top of whatever the guild configured.
 *
 * These bound memory (worst case 1024 numbers per guild) but their real job is
 * to bound a typo: someone setting `maxActionsPer5Min` to 100000 would disable
 * the breaker entirely. Even during a raid the automod itself should not need
 * more than ~1000 actions in five minutes before a human looks at it.
 */
const MAX_GUILD_WINDOW_ENTRIES = 1024;
/** One author drawing 64 automod actions in ten minutes is already pathological. */
const MAX_AUTHOR_WINDOW_ENTRIES = 64;

/** Authors tracked per guild before the map is force-swept and trimmed. */
const MAX_TRACKED_AUTHORS = 4096;
/** Author maps are swept at most this often, so a busy guild does not pay for a
 *  full map walk on every single action. */
const AUTHOR_SWEEP_INTERVAL_MS = 60_000;
/** Guild states with no activity for this long are dropped (unless tripped,
 *  a latch outlives idleness, that is the whole point of it). */
const GUILD_IDLE_MS = 30 * 60_000;
const GUILD_SWEEP_INTERVAL_MS = 5 * 60_000;

export type ActionDenialReason = "guild_rate" | "author_rate";

export type ActionAllowance = {
    readonly allowed: boolean;
    readonly reason?: ActionDenialReason;
};

/** State a staff surface needs to explain the latch without guessing. */
export type TrippedGuildState = {
    guildId: string;
    trippedAt: number;
    /** Actions inside the window at the moment it tripped. */
    actionCount: number;
    /** The limit that was in force then, configs change, incidents do not. */
    limit: number;
    windowMs: number;
};

type GuildBreakerState = {
    /** Enforced-action timestamps, ascending, pruned to GUILD_WINDOW_MS. */
    actions: number[];
    /** Per-author timestamps, ascending, pruned to AUTHOR_WINDOW_MS. */
    authors: Map<string, number[]>;
    lastActionAt: number;
    tripped: TrippedGuildState | null;
    lastAuthorSweepAt: number;
};

const guilds = new Map<string, GuildBreakerState>();
let lastGuildSweepAt = 0;

// Returned by reference rather than freshly built: `checkActionAllowed` runs on
// every enforcement decision, and the results are read-only by contract.
const ALLOWED: ActionAllowance = Object.freeze({ allowed: true });
const DENIED_GUILD: ActionAllowance = Object.freeze({
    allowed: false,
    reason: "guild_rate" as const,
});
const DENIED_AUTHOR: ActionAllowance = Object.freeze({
    allowed: false,
    reason: "author_rate" as const,
});

const clampLimit = (value: unknown, fallback: number, cap: number): number => {
    const parsed = typeof value === "number" ? value : Number.NaN;
    if (!Number.isFinite(parsed) || parsed < 1) return Math.min(fallback, cap);
    return Math.min(Math.floor(parsed), cap);
};

/**
 * Drop expired entries from a window.
 *
 * Timestamps are appended in wall-clock order, so everything expired is a
 * prefix: scan to the first live entry and cut the head in one splice.
 */
const dropExpired = (stamps: number[], cutoff: number) => {
    let drop = 0;
    while (drop < stamps.length && stamps[drop]! <= cutoff) drop += 1;
    if (drop > 0) stamps.splice(0, drop);
};

const trimToCap = (stamps: number[], cap: number) => {
    if (stamps.length > cap) stamps.splice(0, stamps.length - cap);
};

const ensureGuild = (guildId: string): GuildBreakerState => {
    let state = guilds.get(guildId);
    if (!state) {
        state = {
            actions: [],
            authors: new Map(),
            lastActionAt: 0,
            tripped: null,
            lastAuthorSweepAt: 0,
        };
        guilds.set(guildId, state);
    }
    return state;
};

const sweepAuthors = (state: GuildBreakerState, now: number) => {
    if (
        now - state.lastAuthorSweepAt < AUTHOR_SWEEP_INTERVAL_MS &&
        state.authors.size <= MAX_TRACKED_AUTHORS
    ) {
        return;
    }
    state.lastAuthorSweepAt = now;

    const cutoff = now - AUTHOR_WINDOW_MS;
    for (const [authorId, stamps] of state.authors) {
        dropExpired(stamps, cutoff);
        if (!stamps.length) state.authors.delete(authorId);
    }

    // Still over the cap means thousands of authors are genuinely live, a
    // raid. Evict in insertion order (roughly first-seen first). The only cost
    // is per-author accuracy for the oldest entries during a flood, and in that
    // scenario the guild-wide limit is what is actually protecting the server.
    if (state.authors.size > MAX_TRACKED_AUTHORS) {
        for (const authorId of state.authors.keys()) {
            state.authors.delete(authorId);
            if (state.authors.size <= MAX_TRACKED_AUTHORS) break;
        }
    }
};

const sweepGuilds = (now: number) => {
    if (now - lastGuildSweepAt < GUILD_SWEEP_INTERVAL_MS) return;
    lastGuildSweepAt = now;
    for (const [guildId, state] of guilds) {
        if (state.tripped) continue;
        if (now - state.lastActionAt > GUILD_IDLE_MS) guilds.delete(guildId);
    }
};

/**
 * Record that the engine actually enforced something (delete/warn/timeout).
 *
 * Only *enforced* actions count. Shadow-mode decisions and plain logging must
 * not feed the breaker, otherwise a guild baking in shadow mode would trip a
 * latch it can never see the effect of.
 */
export const recordEnforcedAction = (
    guildId: string,
    authorId: string,
    now: number = Date.now(),
): void => {
    const state = ensureGuild(guildId);

    dropExpired(state.actions, now - GUILD_WINDOW_MS);
    state.actions.push(now);
    trimToCap(state.actions, MAX_GUILD_WINDOW_ENTRIES);

    let stamps = state.authors.get(authorId);
    if (!stamps) {
        stamps = [];
        state.authors.set(authorId, stamps);
    }
    dropExpired(stamps, now - AUTHOR_WINDOW_MS);
    stamps.push(now);
    trimToCap(stamps, MAX_AUTHOR_WINDOW_ENTRIES);

    state.lastActionAt = now;

    // Pruning happens on write only: reads stay cheap, and memory can only grow
    // on a path that is already doing Discord API work.
    sweepAuthors(state, now);
    sweepGuilds(now);
};

/**
 * Ask whether one more enforced action is allowed right now.
 *
 * Not side-effect free despite the name: it prunes the windows it reads, and it
 * is the place the guild latch is set, because tripping has to happen at the
 * moment of the decision that would have crossed the line, after the fact is
 * one message too late.
 */
export const checkActionAllowed = (
    guildId: string,
    authorId: string,
    limits: {
        maxActionsPer5Min: number;
        maxActionsPerAuthorPer10Min: number;
    },
    now: number = Date.now(),
): ActionAllowance => {
    const state = guilds.get(guildId);
    // No state means no action has ever been enforced here in this process.
    if (!state) return ALLOWED;
    if (state.tripped) return DENIED_GUILD;

    const guildLimit = clampLimit(
        limits?.maxActionsPer5Min,
        DEFAULT_MAX_ACTIONS_PER_5_MIN,
        MAX_GUILD_WINDOW_ENTRIES,
    );

    dropExpired(state.actions, now - GUILD_WINDOW_MS);
    if (state.actions.length >= guildLimit) {
        state.tripped = {
            guildId,
            trippedAt: now,
            actionCount: state.actions.length,
            limit: guildLimit,
            windowMs: GUILD_WINDOW_MS,
        };
        return DENIED_GUILD;
    }

    // The per-author cap is a different failure: one person being processed
    // repeatedly is normal operation, not a broken config, so it throttles that
    // author without latching the guild.
    const stamps = state.authors.get(authorId);
    if (stamps) {
        const authorLimit = clampLimit(
            limits?.maxActionsPerAuthorPer10Min,
            DEFAULT_MAX_ACTIONS_PER_AUTHOR_PER_10_MIN,
            MAX_AUTHOR_WINDOW_ENTRIES,
        );
        dropExpired(stamps, now - AUTHOR_WINDOW_MS);
        if (stamps.length >= authorLimit) return DENIED_AUTHOR;
    }

    return ALLOWED;
};

export const isTripped = (guildId: string): boolean =>
    guilds.get(guildId)?.tripped != null;

export const getTrippedGuild = (guildId: string): TrippedGuildState | null =>
    guilds.get(guildId)?.tripped ?? null;

export const getTrippedGuilds = (): TrippedGuildState[] => {
    const out: TrippedGuildState[] = [];
    for (const state of guilds.values()) {
        if (state.tripped) out.push(state.tripped);
    }
    return out;
};

/**
 * Clear a latch. Manual only, a human has looked at why it tripped.
 *
 * The action window is cleared with it. Leaving it in place would re-trip the
 * breaker on the very next action, since the timestamps that tripped it are
 * still inside the five-minute window.
 */
export const rearm = (guildId: string): void => {
    const state = guilds.get(guildId);
    if (!state) return;
    state.tripped = null;
    state.actions.length = 0;
    state.authors.clear();
};

// ── AI layer breaker ─────────────────────────────────────────────────────────
// The text/vision layers call out of process. When the provider is down, every
// message pays the full timeout before falling back to the synchronous verdict,
// which turns a provider outage into a gateway backlog. Three consecutive
// failures is enough signal, transient single failures are normal and must not
// disable the layer.

const AI_FAILURE_THRESHOLD = 3;
/** Long enough to ride out a provider incident without hammering it, short
 *  enough that a recovered provider is picked up within one moderation shift. */
const AI_OPEN_MS = 15 * 60_000;

let aiConsecutiveFailures = 0;
let aiOpenedAt = 0;

export const recordAiFailure = (now: number = Date.now()): void => {
    aiConsecutiveFailures += 1;
    if (aiConsecutiveFailures >= AI_FAILURE_THRESHOLD && aiOpenedAt === 0) {
        aiOpenedAt = now;
    }
};

export const recordAiSuccess = (): void => {
    aiConsecutiveFailures = 0;
    aiOpenedAt = 0;
};

/**
 * True while the AI layers should be skipped entirely.
 *
 * The expiry transition is applied lazily here rather than on a timer, and it
 * leaves the failure count one short of the threshold: that is a half-open
 * state, so a provider that is still down re-opens the breaker on the first
 * probe instead of costing another three full timeouts.
 */
export const isAiCircuitOpen = (now: number = Date.now()): boolean => {
    if (aiOpenedAt === 0) return false;
    if (now - aiOpenedAt < AI_OPEN_MS) return true;
    aiOpenedAt = 0;
    aiConsecutiveFailures = AI_FAILURE_THRESHOLD - 1;
    return false;
};

export type AiCircuitState = {
    open: boolean;
    consecutiveFailures: number;
    openedAt: number | null;
    reopensClosedAt: number | null;
};

/** Snapshot for the health endpoint. Does not advance the half-open transition. */
export const getAiCircuitState = (
    now: number = Date.now(),
): AiCircuitState => ({
    open: aiOpenedAt !== 0 && now - aiOpenedAt < AI_OPEN_MS,
    consecutiveFailures: aiConsecutiveFailures,
    openedAt: aiOpenedAt === 0 ? null : aiOpenedAt,
    reopensClosedAt: aiOpenedAt === 0 ? null : aiOpenedAt + AI_OPEN_MS,
});
