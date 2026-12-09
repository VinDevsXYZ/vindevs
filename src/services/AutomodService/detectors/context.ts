/**
 * The context every detector receives.
 *
 * Built once per message by the engine so no detector re-normalizes, re-masks,
 * or re-derives the same facts. Detectors are pure functions of this context:
 * they emit signals and never take action, never touch Discord, and never
 * write to the database. That separation is what makes the staff test bench
 * able to replay a message exactly.
 */

import type { CompiledLexicon } from "../lexicon";
import type {
    AutomodMessageInput,
    DetectorSignal,
    GuildAutomodConfig,
    NormalizedText,
} from "../types";

export type DetectorContext = {
    message: AutomodMessageInput;
    config: GuildAutomodConfig;
    lexicon: CompiledLexicon;
    /** Folded text plus the index map back to the original content. */
    normalized: NormalizedText;
    /** `normalized.text` with allowlisted spans overwritten. Deny matching
     *  MUST run against this, never against `normalized.text`. */
    masked: string;
    /** Channel is a deal room / marketplace surface: commerce vocabulary is
     *  expected here and gets dampened. */
    commerceChannel: boolean;
    /** Channel is where users report scams: quoting a scam is expected. */
    reportChannel: boolean;
    /** The message addresses someone, a mention, a reply, or second person.
     *  Harassment and threat signals are heavily discounted without it. */
    targetDirected: boolean;
    /** True when the message reads as a report of someone else's behaviour
     *  ("is this a scam?", "someone dm'd me this"). */
    reportFraming: boolean;
    /** Convert a span in normalized coordinates to original-content coordinates. */
    toSourceSpan: (start: number, end: number) => [number, number] | null;
    /** Convert several at once, dropping any that cannot be mapped. */
    toSourceSpans: (
        spans: Array<[number, number]>,
    ) => Array<[number, number]>;
    /** Wall-clock used for every time comparison, so replays are deterministic. */
    now: number;
};

export type Detector = {
    name: string;
    run: (
        context: DetectorContext,
    ) => DetectorSignal[] | Promise<DetectorSignal[]>;
};

/** Clamp helper shared by detectors so scores stay in the documented range. */
export const clampScore = (value: number) =>
    Math.min(100, Math.max(0, Math.round(value)));

/** Clamp helper for confidences. */
export const clampConfidence = (value: number) =>
    Math.min(1, Math.max(0, value));

/**
 * Build a signal with the boilerplate filled in.
 *
 * `evidence` is staff-facing text; it is never sent to the offender, because
 * telling someone exactly which token tripped the filter is how they learn to
 * evade it.
 */
export const signal = (
    input: Omit<DetectorSignal, "score" | "confidence"> & {
        score: number;
        confidence?: number;
    },
): DetectorSignal => ({
    ...input,
    score: clampScore(input.score),
    confidence: clampConfidence(input.confidence ?? 1),
});
