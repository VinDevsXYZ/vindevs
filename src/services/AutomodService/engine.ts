/**
 * Layer orchestration.
 *
 * The contract that keeps this safe to run on every message in every guild:
 *
 *  - Layers 0-4 (gates, normalize, deterministic detectors, heuristics,
 *    decision) are synchronous and must finish inside the gateway callback.
 *  - The AI layers are detached and may only ever *raise* a decision to a
 *    review card. They never gate the synchronous verdict and never punish.
 *  - Nothing in here throws. A detector that blows up costs us its signals and
 *    an ops log line, not the message pipeline.
 */

import { performance } from "node:perf_hooks";
import { getFlaggedUserIds } from "@/community/safety";
import { getAutomodConfig } from "./config";
import { getGuildLexicon } from "./lexicon";
import { maskAllowedSpans } from "./patterns";
import { mapSpanToSource, normalizeForMatching } from "./normalize";
import { aggregateSignals, resolveLadder } from "./scoring";
import { textDetector } from "./detectors/text";
import { threatDetector } from "./detectors/threat";
import { linksDetector } from "./detectors/links";
import { scamDetector } from "./detectors/scam";
import { spamDetector } from "./detectors/spam";
import { mediaDetector } from "./detectors/media";
import type { Detector, DetectorContext } from "./detectors/context";
import {
    type AutomodCategory,
    type AutomodMessageInput,
    type AutomodVerdict,
    type DetectorSignal,
    type GuildAutomodConfig,
} from "./types";

/**
 * Detector order is presentation only — every detector runs and their signals
 * are pooled. It is kept cheapest-first so a future short-circuit has an
 * obvious place to go.
 */
const DETECTORS: Detector[] = [
    textDetector,
    threatDetector,
    spamDetector,
    mediaDetector,
    linksDetector,
    scamDetector,
];

/** Phrases that frame a message as *reporting* abuse rather than committing it.
 *  The scam-report channel is, by construction, full of quoted scams. */
const REPORT_FRAMING = new RegExp(
    [
        "is this a scam",
        "is this legit",
        "scam\\?",
        "someone (just )?(sent|dm'?d|messaged) me",
        "got this (in )?(my )?dms?",
        "beware of",
        "watch out for",
        "reporting (this|him|her|them)",
        "look at what",
        "can (someone|anyone) (check|verify)",
        "pretty sure (this|he|she|they) (is|are) a scam",
    ].join("|"),
    "u",
);

/**
 * A report frame is only believable when the message actually carries someone
 * ELSE'S content.
 *
 * The framing test above reads the message being judged, so on its own it hands
 * every author a self-service discount: prefixing "is this a scam?" to your own
 * casino campaign, or "watch out for him," to your own "kys", cut every
 * category's confidence to a third (a quarter inside the scam detector) and
 * dropped both below the log threshold. The words cost nothing to type and the
 * defence they bought was total.
 *
 * What a real report has that a disguised offence does not is an *artefact of
 * someone else's message*: the screenshot of the DM, a Discord quote block or
 * code fence around the pasted text, or a jump link to the offending message.
 * Those are all things the reporter had to obtain. A bare inline URL is
 * deliberately NOT enough — a scammer's own message always contains its own
 * link, which is exactly how the celebrity-casino campaign would have bought
 * itself the discount.
 *
 * Reporters who paste a scam raw with no quote and no screenshot lose the
 * discount and land on a staff card. That is the safe direction of failure, and
 * a guild that wants the channel-wide version already has `reportChannelIds`,
 * which is a hard fact rather than a guess.
 */
const QUOTED_CONTENT = /(?:^|\n)\s*>\s*\S|```/;
const MESSAGE_LINK =
    /https?:\/\/(?:[\w-]+\.)?discord(?:app)?\.com\/channels\/[\d@a-z]+\/\d+\/\d+/i;

const carriesForeignContent = (message: AutomodMessageInput): boolean =>
    message.attachments.length > 0 ||
    QUOTED_CONTENT.test(message.content) ||
    MESSAGE_LINK.test(message.content);

/** Second-person address — the cheap half of target-directedness. */
const SECOND_PERSON = /(?<![\p{L}\p{N}])(you|your|you're|youre|u|ur|yall|y'all)(?![\p{L}\p{N}])/u;

/** Rolling latency samples for the health endpoint. Bounded ring buffer. */
const LATENCY_SAMPLES = new Float64Array(512);
let latencyCursor = 0;
let latencyCount = 0;

const recordLatency = (ms: number) => {
    LATENCY_SAMPLES[latencyCursor] = ms;
    latencyCursor = (latencyCursor + 1) % LATENCY_SAMPLES.length;
    if (latencyCount < LATENCY_SAMPLES.length) latencyCount += 1;
};

export const getLatencyStats = () => {
    if (!latencyCount) return { count: 0, p50: 0, p95: 0, p99: 0, max: 0 };
    const values = Array.from(LATENCY_SAMPLES.slice(0, latencyCount)).sort(
        (a, b) => a - b,
    );
    const at = (q: number) =>
        values[Math.min(values.length - 1, Math.floor(q * values.length))] ?? 0;
    return {
        count: latencyCount,
        p50: at(0.5),
        p95: at(0.95),
        p99: at(0.99),
        max: values[values.length - 1] ?? 0,
    };
};

/**
 * Cached membership test against the imported scamlog ledger.
 *
 * The corpus is third-party and long stale, so this is only ever a score
 * modifier (see detectors/scam.ts) — it must never trigger an action alone.
 */
let flaggedIds: Set<string> | null = null;
let flaggedIdsLoadedAt = 0;
const FLAGGED_IDS_TTL_MS = 30 * 60_000;

export const isPriorFlaggedUser = async (userId: string): Promise<boolean> => {
    const now = Date.now();
    if (!flaggedIds || now - flaggedIdsLoadedAt > FLAGGED_IDS_TTL_MS) {
        try {
            const ids = await getFlaggedUserIds();
            flaggedIds = new Set(ids);
            flaggedIdsLoadedAt = now;
        } catch {
            flaggedIds = flaggedIds ?? new Set();
            flaggedIdsLoadedAt = now;
        }
    }
    return flaggedIds.has(userId);
};

export const buildDetectorContext = (
    message: AutomodMessageInput,
    config: GuildAutomodConfig,
    lexicon: Awaited<ReturnType<typeof getGuildLexicon>>,
    now = Date.now(),
): DetectorContext => {
    const normalized = normalizeForMatching(message.content ?? "");
    const { text: masked } = maskAllowedSpans(
        normalized.text,
        lexicon.allowPatterns,
    );

    const commerceChannel = message.channelChain.some((id) =>
        config.commerceChannelIds.includes(id),
    );
    const reportChannel = message.channelChain.some((id) =>
        config.reportChannelIds.includes(id),
    );

    const targetDirected =
        message.mentionedUserIds.length > 0 ||
        message.isReply ||
        SECOND_PERSON.test(masked);

    REPORT_FRAMING.lastIndex = 0;
    const reportFraming =
        REPORT_FRAMING.test(masked) && carriesForeignContent(message);

    const toSourceSpan = (start: number, end: number) =>
        mapSpanToSource(normalized, start, end);

    return {
        message,
        config,
        lexicon,
        normalized,
        masked,
        commerceChannel,
        reportChannel,
        targetDirected,
        reportFraming,
        toSourceSpan,
        toSourceSpans: (spans) =>
            spans
                .map(([start, end]) => toSourceSpan(start, end))
                .filter((span): span is [number, number] => span !== null),
        now,
    };
};

/**
 * Collapse "the same words, seen twice" into one signal family.
 *
 * THE PROBLEM. scoring.ts protects `scam`, `phishing`, `threat`, `raid` and
 * `impersonation` with a two-distinct-families corroboration gate, and that gate
 * is the entire false-positive defence for those categories. But a lexicon row
 * and a detector regex routinely spell the *same phrase*: `free robux` is a
 * scam.json term AND the scam detector's "Free-goods offer" shape; `first 10
 * people` is a term AND "Scarcity bait"; `turned $10 into` is a term AND the
 * before/after money claim; `i have your ip` is a term AND the doxxing
 * construction. One phrase then produced two signals in two differently-named
 * families and satisfied the gate on its own — so a member warning "don't click
 * those free robux links" was deleted, and "ill find you a good gfx artist"
 * escalated as a threat.
 *
 * THE FIX. Two signals that cover the same characters are one piece of
 * evidence, whatever produced them. After every detector has run — the only
 * place where the lexicon's output and the shape detectors' output are both
 * visible — any non-lexicon signal whose spans overlap a lexicon signal of the
 * same category adopts that lexicon signal's family. Corroboration then has to
 * come from a *different part of the message*, which is what "independent
 * family" was always supposed to mean, and family dampening (0.6 per repeat)
 * discounts the duplicate instead of stacking it.
 *
 * Chosen over the alternatives — hand-editing overlapping terms out of the
 * lexicons one at a time, or teaching each detector to suppress itself —
 * because those fix today's collisions only: staff add lexicon rows without a
 * deploy, so the next collision would ship silently. This is also strictly
 * merging: it can only ever lower a family count, never raise one, so it cannot
 * manufacture a corroborated case.
 *
 * Signals with no spans (author reputation, the image-post envelope) are left
 * alone — with nothing to compare, there is no evidence of duplication.
 */
const LEXICON_DETECTOR = "text";

/**
 * The links detector is exempt from the rewrite.
 *
 * Its families are load-bearing outside scoring: `recordDomainHits` in index.ts
 * selects link signals by a `links:` family prefix to keep the domain
 * reputation counters warm. Renaming a link signal's family would silently stop
 * a scam domain from ever accumulating hits — a much worse failure than the
 * double-counting this pass exists to stop, and link evidence is priced low
 * enough (an unreviewed domain is 8 points) that it was never the thing pushing
 * a case over a line on its own.
 */
const FAMILY_STABLE_DETECTORS = new Set(["links"]);

const spanOverlap = (
    a: Array<[number, number]>,
    b: Array<[number, number]>,
): number => {
    let total = 0;
    for (const [aStart, aEnd] of a) {
        for (const [bStart, bEnd] of b) {
            const width = Math.min(aEnd, bEnd) - Math.max(aStart, bStart);
            if (width > 0) total += width;
        }
    }
    return total;
};

const spanLength = (spans: Array<[number, number]>): number =>
    spans.reduce((total, [start, end]) => total + Math.max(0, end - start), 0);

/**
 * How much of the shorter signal has to be covered before two signals count as
 * describing the same words.
 *
 * "Any overlap at all" is too greedy: adjacent clauses share a token and are
 * still two pieces of evidence. "pay me or ill leak your source files" is the
 * case that set this number — the coercion shape ("or ill leak") and the
 * lexicon idiom ("leak your source") share exactly the word "leak", 36% of the
 * shorter span, and they really are the demand and the consequence. Genuine
 * duplicates are not marginal: every collision this pass exists to fix — "free
 * robux", "use code SUMMER", "first 10 people", "turned $10 into", "i have your
 * ip" — covers 100% of the shorter side, because it is literally the same
 * phrase read twice.
 */
const MIN_DUPLICATE_OVERLAP = 0.6;

export const coalesceDuplicateEvidence = (
    signals: DetectorSignal[],
): DetectorSignal[] => {
    const anchors = signals.filter(
        (entry) =>
            entry.detector === LEXICON_DETECTOR && (entry.spans?.length ?? 0) > 0,
    );
    if (!anchors.length) return signals;

    const rewritten = signals.map((entry) => {
        if (entry.detector === LEXICON_DETECTOR) return entry;
        if (FAMILY_STABLE_DETECTORS.has(entry.detector)) return entry;
        const spans = entry.spans;
        if (!spans?.length) return entry;

        const width = spanLength(spans);
        let best: DetectorSignal | null = null;
        let bestOverlap = 0;
        for (const anchor of anchors) {
            if (anchor.category !== entry.category) continue;
            // Already the same family: dampening is doing its job.
            if (anchor.family === entry.family) return entry;
            const overlap = spanOverlap(spans, anchor.spans!);
            const shorter = Math.min(width, spanLength(anchor.spans!));
            if (
                overlap > bestOverlap &&
                shorter > 0 &&
                overlap >= shorter * MIN_DUPLICATE_OVERLAP
            ) {
                bestOverlap = overlap;
                best = anchor;
            }
        }
        if (!best) return entry;

        return {
            ...entry,
            family: best.family,
            evidence: `${entry.evidence} — same span as lexicon term "${best.match ?? best.family}"; counted as one family`,
        };
    });

    /**
     * Carry the rewrite over to spanless signals that were filed under a family
     * which has now been absorbed whole.
     *
     * The scam detector's author-reputation modifier is deliberately filed under
     * the family of the evidence it modifies, but it has no spans of its own, so
     * without this it would be left holding a family name that no longer exists
     * anywhere else in the message — and a family nobody else is in is exactly
     * the second family the corroboration gate counts. Only applied when EVERY
     * signal of that family moved, and all to the same place; a partially
     * absorbed family is genuinely still there.
     */
    const survivors = new Map<string, Set<string>>();
    for (let i = 0; i < signals.length; i += 1) {
        const before = signals[i]!;
        const after = rewritten[i]!;
        if ((before.spans?.length ?? 0) === 0) continue;
        const key = `${before.category} ${before.family}`;
        const set = survivors.get(key) ?? new Set<string>();
        set.add(after.family);
        survivors.set(key, set);
    }

    return rewritten.map((entry, index) => {
        const before = signals[index]!;
        if ((before.spans?.length ?? 0) > 0) return entry;
        if (
            entry.detector === LEXICON_DETECTOR ||
            FAMILY_STABLE_DETECTORS.has(entry.detector)
        ) {
            return entry;
        }
        const targets = survivors.get(`${entry.category} ${entry.family}`);
        if (!targets || targets.size !== 1) return entry;
        const [target] = Array.from(targets);
        if (!target || target === entry.family) return entry;
        return { ...entry, family: target };
    });
};

const runDetector = async (
    detector: Detector,
    context: DetectorContext,
): Promise<DetectorSignal[]> => {
    try {
        const result = await detector.run(context);
        return Array.isArray(result) ? result : [];
    } catch (error) {
        // A broken detector must cost its own signals and nothing else.
        console.error(`Automod detector "${detector.name}" failed:`, error);
        return [];
    }
};

export type EvaluateOptions = {
    /** Prior non-dismissed decisions per category, for repeat escalation. */
    priorOffencesByCategory?: Partial<Record<AutomodCategory, number>>;
    now?: number;
    /** Restrict to a subset of detectors — used by the staff test bench. */
    only?: string[];
};

/**
 * Run the synchronous layers and produce a verdict.
 *
 * Pure with respect to Discord and the database: everything it needs arrives in
 * `input`. That is what lets the staff test bench replay a message exactly as
 * the gateway saw it.
 */
export const evaluateInput = async (
    input: AutomodMessageInput,
    config: GuildAutomodConfig,
    options: EvaluateOptions = {},
): Promise<AutomodVerdict> => {
    const started = performance.now();
    const now = options.now ?? Date.now();

    const lexicon = await getGuildLexicon(input.guildId, config);
    const context = buildDetectorContext(input, config, lexicon, now);

    const active = options.only?.length
        ? DETECTORS.filter((detector) => options.only!.includes(detector.name))
        : DETECTORS;

    const raw: DetectorSignal[] = [];
    for (const detector of active) {
        raw.push(...(await runDetector(detector, context)));
    }

    // One phrase is one piece of evidence even when two layers describe it.
    const signals = coalesceDuplicateEvidence(raw);

    const categories = aggregateSignals(signals);
    const outcome = resolveLadder(categories, config, {
        priorOffencesByCategory: options.priorOffencesByCategory,
        now,
    });

    const latencyMs = performance.now() - started;
    recordLatency(latencyMs);

    return {
        category: outcome.category,
        score: outcome.score,
        confidence: outcome.confidence,
        action: outcome.action,
        plannedAction: outcome.plannedAction,
        shadow: outcome.shadow,
        categories,
        signals,
        latencyMs,
    };
};

/** An empty verdict, used for every skip path so callers have one shape. */
export const skippedVerdict = (
    reason: AutomodVerdict["skipped"],
): AutomodVerdict => ({
    category: null,
    score: 0,
    confidence: 0,
    action: "none",
    plannedAction: "none",
    shadow: true,
    categories: [],
    signals: [],
    latencyMs: 0,
    skipped: reason,
});

export { getAutomodConfig };
