/**
 * Lexicon text detector.
 *
 * The cheapest and highest-volume layer: walk the compiled term list once and
 * emit one signal per term that matched. Everything clever about obfuscation
 * ("f.u.c.k", "fvck", zalgo, Cyrillic homoglyphs) already happened upstream in
 * normalize.ts and patterns.ts, this file only decides how much a hit is
 * *worth*, which is entirely a question of context.
 *
 * Context is where the false positives live. This is a Roblox-developer
 * services marketplace: "withdraw", "escrow", "deposit", "USDT", "refund" and
 * "chargeback" are what a normal Tuesday looks like in a deal room. So the
 * dampeners below are not politeness, a scam word in a commerce channel is
 * genuinely weaker evidence than the same word in general chat, and quoting a
 * slur to report it is not the same act as saying it.
 */

import type { CompiledLexicon, CompiledTerm } from "../lexicon";
import { matchTerm } from "../patterns";
import type { DetectorSignal } from "../types";
import { clampConfidence, signal, type Detector } from "./context";

/**
 * Base score by term rating, deliberately convex (18 / 32 / 48 / 68 / 88).
 *
 * The curve matters more than the numbers. A linear 20/40/60/80/100 would let
 * two pieces of rating-2 scam vocabulary ("bonus" + "withdraw") add up to a
 * delete, which in a marketplace app is a support ticket every hour. Bending
 * the low end down and the top end up gives two properties we actually want:
 *
 *  - 88 clears scoring.ts's DECISIVE_SCORE (85), so a single rating-5 term, a
 *    slur, an explicit threat idiom, bypasses the family-corroboration gate
 *    and can act alone.
 *  - 18 sits under every category's `log` threshold, so one low-rating commerce
 *    word cannot even open a record by itself; it has to be corroborated by
 *    another detector (unknown domain, promo code, payout screenshot) first.
 *
 * Index 0 is unreachable, lexicon.ts clamps every rating into 1-5 at load.
 */
const RATING_SCORE = [0, 18, 32, 48, 68, 88] as const;

const baseScoreFor = (rating: number): number => {
    const index = Math.min(
        RATING_SCORE.length - 1,
        Math.max(1, Math.round(rating)),
    );
    return RATING_SCORE[index]!;
};

/** Each repeat of the same term past the first adds this much. */
const REPEAT_BONUS = 6;
/**
 * Total repeat bonus is capped hard. Saying a word five times is mild
 * corroboration that it was meant, not proof of anything, and an uncapped
 * bonus would make spamming one mild word outrank one severe one.
 */
const MAX_REPEAT_BONUS = 18;

/**
 * `requiresTarget` terms fired into the void ("kys", "you're trash" with no
 * mention, reply or second person). Still logged, because the same phrase from
 * the same author three times this week is a pattern staff should see, but at
 * roughly a third weight it cannot reach an enforcement rung on its own.
 */
const UNTARGETED_CONFIDENCE = 0.35;

/**
 * "is this a scam?", "some guy dm'd me this". The reporter is not the offender.
 * Applied to every category: pasting a slur to report it is the same shape.
 */
const REPORT_FRAMING_CONFIDENCE = 0.35;

/**
 * Posted in a channel whose entire purpose is quoting other people's scams.
 * Stronger than framing detection because the channel is a hard fact and the
 * framing heuristic is a guess.
 */
const REPORT_CHANNEL_CONFIDENCE = 0.25;

/**
 * Deal rooms and marketplace channels. Applies to `scam` ONLY, commerce
 * context explains why someone said "withdraw", it does not make a slur or a
 * threat acceptable, so hate/sexual/threat keep full weight here.
 */
const COMMERCE_SCAM_CONFIDENCE = 0.4;

/**
 * Ceiling on emitted signals. A message that trips 40 distinct lexicon terms is
 * either a copypasta bomb or an attack on the scorer; past that point extra
 * signals change nothing (family dampening in scoring.ts has already flattened
 * them) and only cost allocation on the gateway hot path.
 *
 * The ceiling is applied SEVERITY-FIRST, not in lexicon file order. Terms are
 * loaded alphabetically by filename (harassment, hate, profanity, scam,
 * selfharm, sexual, threat), so a plain `break` at the limit meant 40 cheap
 * harassment hits crowded out everything later in the alphabet: padding a
 * message with 41 mild insults deleted the child-safety term, the slur and the
 * threat idiom from the verdict entirely, the message was then filed as
 * profanity, and sexual_minor's unconditional escalation never happened. A
 * budget is only safe if the thing it drops is the least important thing.
 */
const MAX_SIGNALS = 40;

/**
 * Terms at or above this rating, plus every child-safety term, whatever its
 * rating, are walked before the budget is consulted and are never dropped.
 * These are the terms that can act on their own (rating 5 clears
 * DECISIVE_SCORE), so losing one is losing the verdict.
 */
const PROTECTED_RATING = 4;

/**
 * Absolute ceiling, protected terms included. The point of the budget is that a
 * message engineered to match hundreds of terms cannot make the scorer allocate
 * without limit; severity-ordering decides WHAT survives, this decides how many.
 * Protected terms are walked highest-rating-first, so what a message this
 * pathological loses is its weakest protected hit, long after the verdict is
 * settled.
 */
const ABSOLUTE_MAX_SIGNALS = 120;

const isProtected = (term: CompiledTerm): boolean =>
    term.category === "sexual_minor" || term.rating >= PROTECTED_RATING;

/**
 * The severity partition, cached per compiled lexicon.
 *
 * Keying the cache on the lexicon object means a reload or a per-guild merge
 * produces a new object and therefore a fresh entry, with no invalidation hook
 * to forget to call.
 */
const orderedTermCache = new WeakMap<CompiledLexicon, CompiledTerm[]>();

const termsBySeverity = (lexicon: CompiledLexicon): CompiledTerm[] => {
    let cached = orderedTermCache.get(lexicon);
    if (!cached) {
        const high: CompiledTerm[] = [];
        const low: CompiledTerm[] = [];
        for (const term of lexicon.terms) {
            (isProtected(term) ? high : low).push(term);
        }
        high.sort((a, b) => b.rating - a.rating);
        cached = [...high, ...low];
        orderedTermCache.set(lexicon, cached);
    }
    return cached;
};

/**
 * Fixed evidence for child-safety hits.
 *
 * NO_CONTENT_CATEGORIES means exactly that: no term, no quote, no excerpt, not
 * in the staff card, not in the audit log, not in a mod DM. Spans are kept
 * because they are integer offsets and cannot reconstruct anything on their own.
 */
const SEXUAL_MINOR_EVIDENCE =
    "Child-safety lexicon match. Content withheld by policy; review the message in Discord.";

/** Every lexicon term contains at least one letter, so a message made purely of
 *  punctuation cannot match one. */
const LETTER_PRESENT = /\p{L}/u;

export const textDetector: Detector = {
    name: "text",
    run: (context) => {
        const results: DetectorSignal[] = [];

        const masked = context.masked;
        if (!masked.length) return results;

        // Checked once here rather than 800-odd times inside the loop, and it
        // short-circuits exactly the input shape that costs the matcher most.
        if (!LETTER_PRESENT.test(masked)) return results;

        const nsfwChannel = context.message.channelNsfw === true;

        // Single pass over the term list. The compiled regexes are shared
        // process-wide and carry the /g flag, but matchTerm resets lastIndex on
        // entry and detector runs are synchronous, so there is no cross-message
        // bleed to defend against here.
        for (const term of termsBySeverity(context.lexicon)) {
            if (results.length >= ABSOLUTE_MAX_SIGNALS) break;
            // Protected terms are all at the head of this list, so reaching a
            // non-protected one with the budget spent means every term left is
            // non-protected too, nothing that could change the verdict is
            // behind this break.
            if (results.length >= MAX_SIGNALS && !isProtected(term)) break;

            const category = term.category;
            const childSafety = category === "sexual_minor";

            // Opt-in NSFW channels are allowed to be NSFW. Checked before the
            // regex so we skip the match cost entirely. Never applies to
            // sexual_minor, no channel flag legitimises that.
            if (nsfwChannel && category === "sexual") continue;

            const match = matchTerm(masked, term.term, term.regex);
            if (!match) continue;

            const spans = context.toSourceSpans(match.spans);

            if (childSafety) {
                // Confidence is pinned at 1 and every dampener above is ignored:
                // "I was only quoting it" and "it's a deal room" are not
                // mitigations for this category, they are for a human to weigh.
                results.push(
                    signal({
                        detector: "text",
                        category,
                        family: term.family,
                        score: baseScoreFor(term.rating),
                        confidence: 1,
                        evidence: SEXUAL_MINOR_EVIDENCE,
                        spans,
                        match: undefined,
                    }),
                );
                continue;
            }

            const repeats = Math.max(0, match.count - 1);
            const score =
                baseScoreFor(term.rating) +
                Math.min(MAX_REPEAT_BONUS, repeats * REPEAT_BONUS);

            let confidence = 1;
            const notes: string[] = [];

            if (term.requiresTarget === true && !context.targetDirected) {
                confidence *= UNTARGETED_CONFIDENCE;
                notes.push("not addressed to anyone");
            }
            if (context.reportFraming) {
                confidence *= REPORT_FRAMING_CONFIDENCE;
                notes.push("message reads as a report, not authorship");
            }
            if (context.reportChannel) {
                confidence *= REPORT_CHANNEL_CONFIDENCE;
                notes.push("posted in a scam-report channel");
            }
            if (context.commerceChannel && category === "scam") {
                confidence *= COMMERCE_SCAM_CONFIDENCE;
                notes.push("commerce channel: trade vocabulary expected");
            }

            // Evidence is staff-facing only. It quotes the term on purpose,
            // moderators need to know what tripped, and is never echoed to the
            // offender, because that is how people learn to evade the filter.
            const occurrences =
                match.count === 1 ? "once" : `${match.count} times`;
            const evidence =
                `Lexicon term "${term.term}" (${category}, rating ${term.rating}) matched ${occurrences}` +
                (notes.length ? `, ${notes.join("; ")}` : "");

            results.push(
                signal({
                    detector: "text",
                    category,
                    family: term.family,
                    score,
                    confidence: clampConfidence(confidence),
                    evidence,
                    spans,
                    match: term.term,
                }),
            );
        }

        return results;
    },
};
