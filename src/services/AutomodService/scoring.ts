/**
 * Signal aggregation and the action ladder.
 *
 * Detectors emit independent signals; this is the only place that decides what
 * a pile of signals *means*. Two rules do most of the work:
 *
 *  1. Repeats within one family are dampened, so a single word said five times
 *     cannot climb the ladder on its own.
 *  2. Categories that are cheap to imitate accidentally, scam above all, in a
 *     marketplace app where "escrow", "withdraw" and "USDT" are daily
 *     vocabulary, require corroboration from independent signal families.
 */

import {
    ALWAYS_REMOVE_CATEGORIES,
    NEVER_PUNISH_CATEGORIES,
    actionRank,
    maxAction,
    type AutomodAction,
    type AutomodCategory,
    type CategoryScore,
    type CategorySettings,
    type DetectorSignal,
    type GuildAutomodConfig,
} from "./types";

/** Each additional signal from the same family counts for 60% of the last. */
const FAMILY_DAMPENING = 0.6;

/**
 * Categories no configuration may switch off.
 *
 * Child safety (`sexual_minor`) and crisis content (`self_harm`) are product
 * guarantees, not preferences: the first must always be removed and escalated,
 * the second must always reach a human. The set is DERIVED from the hard-coded
 * rule lists so a category can never be locked in one place and forgotten in
 * another, and it is exported so the config API rejects the same writes the
 * scorer refuses to honour.
 */
export const AUTOMOD_LOCKED_CATEGORIES: readonly AutomodCategory[] = Array.from(
    new Set<AutomodCategory>([
        ...ALWAYS_REMOVE_CATEGORIES,
        ...NEVER_PUNISH_CATEGORIES,
    ]),
);

export const isLockedAutomodCategory = (category: AutomodCategory): boolean =>
    AUTOMOD_LOCKED_CATEGORIES.includes(category);

/**
 * Minimum number of distinct signal families before a category can act.
 *
 * `scam` and `phishing` are combinatorial by design: one gambling word, or one
 * unknown domain, is not a scam. Four families (impersonation + promo + payout
 * proof + unknown domain) is the shape of a real celebrity-casino campaign.
 */
const MIN_FAMILIES: Partial<Record<AutomodCategory, number>> = {
    scam: 2,
    phishing: 2,
    threat: 2,
    impersonation: 2,
    raid: 2,
};

/**
 * A single signal at or above this rating bypasses the family requirement.
 * Reserved for unambiguous markers (slurs, explicit threat idioms, a domain on
 * the blocklist) where corroboration is not needed.
 */
const DECISIVE_SCORE = 85;

export const DEFAULT_THRESHOLDS: Record<
    AutomodCategory,
    Partial<Record<Exclude<AutomodAction, "none">, number>>
> = {
    profanity: { log: 20, flag: 45, delete: 70, warn: 85 },
    harassment: { log: 25, flag: 45, delete: 65, warn: 75, timeout: 88 },
    hate: { log: 20, flag: 35, delete: 55, warn: 65, timeout: 80, escalate: 92 },
    threat: {
        log: 20,
        flag: 35,
        delete: 55,
        warn: 70,
        timeout: 82,
        escalate: 90,
    },
    sexual: { log: 25, flag: 45, delete: 65, warn: 80, timeout: 90 },
    sexual_minor: { log: 1, flag: 1, delete: 1, escalate: 1 },
    self_harm: { log: 15, flag: 25, escalate: 40 },
    scam: {
        log: 30,
        flag: 45,
        delete: 70,
        warn: 78,
        timeout: 88,
        escalate: 95,
    },
    phishing: {
        log: 25,
        flag: 40,
        delete: 60,
        warn: 72,
        timeout: 85,
        escalate: 93,
    },
    spam: { log: 35, flag: 55, delete: 70, warn: 80, timeout: 90 },
    raid: { log: 35, flag: 50, delete: 65, warn: 75, timeout: 85 },
    advertising: { log: 30, flag: 50, delete: 70, warn: 85 },
    impersonation: { log: 25, flag: 40, delete: 65, warn: 80, timeout: 90 },
    nsfw_media: { log: 25, flag: 40, delete: 60, warn: 78, timeout: 88 },
};

export const DEFAULT_TIMEOUT_LADDER_MS = [
    10 * 60_000,
    60 * 60_000,
    12 * 60 * 60_000,
    24 * 60 * 60_000,
    7 * 24 * 60 * 60_000,
];

/**
 * Aggregate raw signals into per-category scores.
 *
 * Signals are sorted strongest-first within each family so dampening always
 * discounts the *weaker* repeats, never the strongest hit.
 */
export const aggregateSignals = (
    signals: DetectorSignal[],
): CategoryScore[] => {
    const byCategory = new Map<AutomodCategory, DetectorSignal[]>();
    for (const signal of signals) {
        const list = byCategory.get(signal.category);
        if (list) list.push(signal);
        else byCategory.set(signal.category, [signal]);
    }

    const results: CategoryScore[] = [];

    for (const [category, categorySignals] of byCategory) {
        const familyCounts = new Map<string, number>();
        const ordered = [...categorySignals].sort(
            (a, b) => b.score * b.confidence - a.score * a.confidence,
        );

        let total = 0;
        let peakConfidence = 0;

        for (const signal of ordered) {
            const seen = familyCounts.get(signal.family) ?? 0;
            familyCounts.set(signal.family, seen + 1);
            const weight = Math.pow(FAMILY_DAMPENING, seen);
            total += signal.score * signal.confidence * weight;
            if (signal.confidence > peakConfidence) {
                peakConfidence = signal.confidence;
            }
        }

        results.push({
            category,
            score: Math.min(100, Math.round(total)),
            families: familyCounts.size,
            confidence: peakConfidence,
            signals: ordered,
        });
    }

    return results.sort((a, b) => b.score - a.score);
};

/** True when a category has enough independent corroboration to act on. */
export const meetsFamilyGate = (entry: CategoryScore): boolean => {
    const required = MIN_FAMILIES[entry.category] ?? 1;
    if (entry.families >= required) return true;
    return entry.signals.some(
        (signal) => signal.score * signal.confidence >= DECISIVE_SCORE,
    );
};

/**
 * The category settings the scorer is allowed to see.
 *
 * Locked categories are handed back with `enabled` FORCED to true. That is what
 * makes the disable check below structurally unable to switch child safety or
 * self-harm off: the flag never reaches this function as `false`, so the fix
 * does not depend on where in `resolveAction` the check happens to sit. A
 * comment saying "keep this check last" would have been one refactor away from
 * being wrong again.
 */
const effectiveSettings = (
    config: GuildAutomodConfig,
    category: AutomodCategory,
): Partial<CategorySettings> => {
    const stored = config.categories?.[category];
    if (isLockedAutomodCategory(category)) {
        return { ...(stored ?? {}), enabled: true };
    }
    return stored ?? {};
};

const thresholdsFor = (
    config: GuildAutomodConfig,
    category: AutomodCategory,
) => ({
    ...DEFAULT_THRESHOLDS[category],
    ...(config.categories?.[category]?.thresholds ?? {}),
});

const LADDER: Array<Exclude<AutomodAction, "none">> = [
    "log",
    "flag",
    "delete",
    "warn",
    "timeout",
    "escalate",
];

/**
 * Translate a category score into a ladder rung.
 *
 * Returns "none" when the category is disabled, gated out, or below the log
 * threshold. Hard-coded category rules are applied here rather than in config
 * so no configuration mistake can reach them.
 */
export const resolveAction = (
    entry: CategoryScore,
    config: GuildAutomodConfig,
    options: { priorOffences?: number } = {},
): AutomodAction => {
    // Read through `effectiveSettings`, which cannot report a locked category as
    // disabled, see the comment there.
    const settings = effectiveSettings(config, entry.category);
    if (settings.enabled === false) return "none";
    if (!meetsFamilyGate(entry)) {
        // Uncorroborated, but still worth a record when it scored at all.
        return entry.score > 0 ? "log" : "none";
    }

    if (ALWAYS_REMOVE_CATEGORIES.includes(entry.category)) {
        return "escalate";
    }

    const thresholds = thresholdsFor(config, entry.category);
    let action: AutomodAction = "none";
    for (const rung of LADDER) {
        const threshold = thresholds[rung];
        if (typeof threshold === "number" && entry.score >= threshold) {
            action = rung;
        }
    }

    // Repeat offenders climb one rung per prior decision in the same category.
    // The cap keeps the BUMP from inventing an escalation on its own, so a human
    // still makes the terminal call, but it may never pull a decision back down:
    // a decision that already resolved to `escalate` on score alone must stay
    // there, or the worse offender would get the lighter outcome (and, because
    // only `escalate` posts to the moderation channel, less human review than a
    // first-timer).
    const priors = options.priorOffences ?? 0;
    const currentRank = actionRank(action);
    if (priors > 0 && currentRank >= actionRank("delete")) {
        const bumped = Math.max(
            currentRank,
            Math.min(currentRank + priors, actionRank("timeout")),
        );
        action = LADDER[bumped - 1] ?? action;
    }

    if (NEVER_PUNISH_CATEGORIES.includes(entry.category)) {
        // Crisis content gets attention, never punishment.
        return actionRank(action) >= actionRank("flag") ? "escalate" : "log";
    }

    return action;
};

/** Pick the timeout duration for an offender's Nth offence. */
export const resolveTimeoutMs = (
    config: GuildAutomodConfig,
    category: AutomodCategory,
    priorOffences: number,
): number => {
    const ladder =
        config.categories?.[category]?.timeoutLadderMs?.length
            ? config.categories[category]!.timeoutLadderMs
            : DEFAULT_TIMEOUT_LADDER_MS;
    const index = Math.min(Math.max(priorOffences, 0), ladder.length - 1);
    return ladder[index] ?? DEFAULT_TIMEOUT_LADDER_MS[0]!;
};

export type LadderOutcome = {
    category: AutomodCategory | null;
    score: number;
    confidence: number;
    /** What the guild's current mode actually permits. */
    action: AutomodAction;
    /** What would happen under full enforcement. */
    plannedAction: AutomodAction;
    shadow: boolean;
};

/**
 * Is this guild, right now, allowed to enforce this category?
 *
 * Extracted so every surface that can apply a punishment asks the same question
 * of the same config. `resolveLadder` asks it at detection time; the review-card
 * Confirm button asks it again at click time, because a card can outlive the
 * settings that produced it by up to the 90-day retention window.
 */
export const isCategoryEnforced = (
    config: GuildAutomodConfig,
    category: AutomodCategory,
    now: number = Date.now(),
): boolean => {
    if (config.mode !== "enforce") return false;
    // Bake-in window: the guild opted into enforcement but asked for it to start
    // later, so until then it is still shadowing.
    if (
        config.enforceAfter &&
        Number.isFinite(Date.parse(config.enforceAfter)) &&
        Date.parse(config.enforceAfter) > now
    ) {
        return false;
    }
    if (
        config.enforceCategories?.length &&
        !config.enforceCategories.includes(category)
    ) {
        return false;
    }
    return effectiveSettings(config, category).enabled !== false;
};

/**
 * Collapse per-category actions into one outcome, then apply guild mode.
 *
 * Shadow mode is not a separate code path, every layer runs identically and
 * only the final action is clamped. That is what makes shadow data a valid
 * predictor of what enforcement would have done.
 */
export const resolveLadder = (
    categories: CategoryScore[],
    config: GuildAutomodConfig,
    options: {
        priorOffencesByCategory?: Partial<Record<AutomodCategory, number>>;
        now?: number;
    } = {},
): LadderOutcome => {
    let best: CategoryScore | null = null;
    let planned: AutomodAction = "none";

    for (const entry of categories) {
        const priors = options.priorOffencesByCategory?.[entry.category] ?? 0;
        const action = resolveAction(entry, config, {
            priorOffences: priors,
        });
        if (action === "none") continue;
        if (
            !best ||
            actionRank(action) > actionRank(planned) ||
            (actionRank(action) === actionRank(planned) &&
                entry.score > best.score)
        ) {
            best = entry;
        }
        planned = maxAction(planned, action);
    }

    if (!best || planned === "none") {
        return {
            category: null,
            score: categories[0]?.score ?? 0,
            confidence: 0,
            action: "none",
            plannedAction: "none",
            shadow: config.mode !== "enforce",
        };
    }

    const now = options.now ?? Date.now();
    const enforcing = isCategoryEnforced(config, best.category, now);

    // Shadow still records and still shows staff a card; it just never touches
    // the message or the member.
    const action: AutomodAction = enforcing
        ? planned
        : actionRank(planned) >= actionRank("flag")
          ? "flag"
          : "log";

    return {
        category: best.category,
        score: best.score,
        confidence: best.confidence,
        action,
        plannedAction: planned,
        shadow: !enforcing,
    };
};
