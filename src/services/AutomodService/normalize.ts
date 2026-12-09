/**
 * Evasion normalization.
 *
 * One pass turns hostile input into something ASCII patterns can match, while
 * keeping an index back to the original string so staff cards can highlight the
 * *real* text the user posted rather than our mangled version.
 *
 * Deliberately NOT done here: leetspeak substitution. Globally rewriting 1->i
 * and 0->o destroys "$100", "level 1", "Roblox R$0" and every version number in
 * a developer community. Digit tolerance belongs in the compiled term patterns
 * (see patterns.ts), where it applies only inside a known word.
 */

import {
    INVISIBLE_PATTERN,
    foldConfusable,
    foldRegionalIndicator,
    isRegionalIndicator,
} from "./confusables";
import type { NormalizedText } from "./types";

/** Messages longer than this keep their head and tail and drop the middle,
 *  wall-of-text padding is itself an evasion technique. */
const HEAD_CHARS = 3000;
const TAIL_CHARS = 1000;
const MAX_SCAN_CHARS = HEAD_CHARS + TAIL_CHARS;

/** Regional indicators only fold to letters in runs this long or longer;
 *  shorter runs are flags. */
const REGIONAL_RUN_THRESHOLD = 3;

/** Longest run of one character kept in the normalized text. Three is enough
 *  for every compiled term (their quantifiers are open-ended) while collapsing
 *  the long uniform runs that make regex matching expensive. */
const MAX_CHAR_RUN = 3;

const COMBINING_MARKS = /\p{M}+/gu;

/**
 * Normalize `input` and return the folded text alongside an index map.
 *
 * `offsets[i]` is the offset in `input` of the character that produced
 * `text[i]`. When one source character expands to several output characters
 * (ß -> ss) every output index points at the same source offset, which is what
 * span highlighting wants.
 */
export const normalizeForMatching = (input: string): NormalizedText => {
    const truncated = input.length > MAX_SCAN_CHARS;
    const source = truncated
        ? input.slice(0, HEAD_CHARS) + " " + input.slice(-TAIL_CHARS)
        : input;
    // Offsets past the elision point are shifted; recording the boundary lets us
    // map the tail back onto real positions in the original string.
    const tailShift = truncated ? input.length - TAIL_CHARS - HEAD_CHARS - 1 : 0;
    const tailStart = truncated ? HEAD_CHARS + 1 : Number.POSITIVE_INFINITY;

    const out: string[] = [];
    const offsets: number[] = [];

    let pendingSpace = false;
    let sawNonSpace = false;

    /**
     * Runs of one character are capped on the way in.
     *
     * Compiled terms tolerate repetition with an open-ended quantifier, so
     * "fuuuuuuuck" still matches after being clipped to "fuuuck", but a
     * message that is four thousand identical characters never reaches the
     * matcher at all. That matters: long uniform runs are the shape that makes
     * a regex engine work hardest, and this is attacker-controlled input on the
     * gateway path.
     */
    let runChar = "";
    let runLength = 0;

    const push = (value: string, sourceIndex: number) => {
        for (const char of value) {
            if (char === runChar) {
                runLength += 1;
                if (runLength > MAX_CHAR_RUN) continue;
            } else {
                runChar = char;
                runLength = 1;
            }
            out.push(char);
            // ONE ENTRY PER UTF-16 CODE UNIT, not per codepoint. `text` is a
            // UTF-16 string and every consumer indexes it with regex match
            // offsets, which are UTF-16 offsets. A character that survives
            // folding as an astral codepoint (an emoji, say) occupies two units
            // of `text`, so it has to contribute two offset entries, otherwise
            // offsets[] and text[] drift apart and every span after the first
            // emoji maps back onto the wrong source characters.
            for (let unit = 0; unit < char.length; unit += 1) {
                offsets.push(sourceIndex);
            }
        }
    };

    // Iterate by codepoint so surrogate pairs (math alphanumerics, enclosed
    // letters, regional indicators) are handled as single characters.
    const chars = Array.from(source);
    // Precompute the source offset of every codepoint.
    const charOffsets = new Int32Array(chars.length);
    {
        let cursor = 0;
        for (let i = 0; i < chars.length; i += 1) {
            const mapped = cursor >= tailStart ? cursor + tailShift : cursor;
            charOffsets[i] = mapped;
            cursor += chars[i]!.length;
        }
    }

    for (let i = 0; i < chars.length; i += 1) {
        const char = chars[i]!;
        const sourceIndex = charOffsets[i]!;
        const cp = char.codePointAt(0)!;

        // 1. Invisibles vanish entirely, they are pure evasion payload.
        INVISIBLE_PATTERN.lastIndex = 0;
        if (INVISIBLE_PATTERN.test(char)) continue;

        // 2. Whitespace collapses to a single space, emitted lazily so we never
        //    produce leading or trailing padding.
        if (/\s/u.test(char)) {
            if (sawNonSpace) pendingSpace = true;
            continue;
        }

        // 3. Regional indicators only become letters in runs of 3+.
        if (isRegionalIndicator(cp)) {
            let run = 1;
            while (
                i + run < chars.length &&
                isRegionalIndicator(chars[i + run]!.codePointAt(0)!)
            ) {
                run += 1;
            }
            if (run >= REGIONAL_RUN_THRESHOLD) {
                for (let k = 0; k < run; k += 1) {
                    if (pendingSpace) {
                        push(" ", charOffsets[i + k]!);
                        pendingSpace = false;
                    }
                    push(
                        foldRegionalIndicator(
                            chars[i + k]!.codePointAt(0)!,
                        ),
                        charOffsets[i + k]!,
                    );
                    sawNonSpace = true;
                }
            }
            i += run - 1;
            continue;
        }

        // 4. NFKD + mark stripping handles accents, zalgo, and most
        //    compatibility forms; the confusable table covers the scripts
        //    Unicode does not consider equivalent (Cyrillic, Greek).
        //    Case folding happens BEFORE the confusable lookup, not after: the
        //    confusable tables are keyed on lowercase codepoints only, so
        //    folding first would leave uppercase Cyrillic/Greek homoglyphs
        //    ("К", "О", "Е") untouched and no ASCII pattern could ever match
        //    them. Lowercasing may change length (İ -> i + combining dot); that
        //    is fine, every unit produced by one source character maps back to
        //    the same source offset.
        //    (Mark stripping stays BEFORE the lowercase: the one character
        //    whose lowercase would reintroduce a mark, İ U+0130, decomposes to
        //    I + U+0307 under NFKD and is already handled here. A second mark
        //    strip would cost a regex pass per character on the gateway path
        //    for nothing.)
        const decomposed = char
            .normalize("NFKD")
            .replace(COMBINING_MARKS, "")
            .toLowerCase();
        if (!decomposed.length) continue;

        let folded = "";
        for (const piece of decomposed) {
            folded += foldConfusable(piece) ?? piece;
        }
        // Second pass: a fold result is ASCII by construction, but a codepoint
        // that folded to nothing still has to be lowercased.
        folded = folded.toLowerCase();
        if (!folded.length) continue;

        if (pendingSpace) {
            push(" ", sourceIndex);
            pendingSpace = false;
        }
        push(folded, sourceIndex);
        sawNonSpace = true;
    }

    return {
        text: out.join(""),
        offsets: Int32Array.from(offsets),
        truncated,
    };
};

/**
 * Map a span in normalized space back to a span in the original string.
 * Returns null when the span is empty or out of range.
 */
export const mapSpanToSource = (
    normalized: NormalizedText,
    start: number,
    end: number,
): [number, number] | null => {
    if (end <= start) return null;
    if (start < 0 || start >= normalized.offsets.length) return null;
    const from = normalized.offsets[start]!;
    const lastIndex = Math.min(end, normalized.offsets.length) - 1;
    const to = normalized.offsets[lastIndex]! + 1;
    return to > from ? [from, to] : null;
};

/**
 * Collapse runs of the same character ("heyyyyy" -> "heyy").
 *
 * Used as a cheap second matching pass for terms whose compiled pattern already
 * allows repetition; kept separate so the primary text keeps real offsets.
 */
export const collapseRepeats = (text: string, maxRun = 2): string => {
    let result = "";
    let runChar = "";
    let runLength = 0;
    for (const char of text) {
        if (char === runChar) {
            runLength += 1;
            if (runLength > maxRun) continue;
        } else {
            runChar = char;
            runLength = 1;
        }
        result += char;
    }
    return result;
};

/** Fraction of A-Z characters that are uppercase in the ORIGINAL text. */
export const uppercaseRatio = (input: string): number => {
    let letters = 0;
    let upper = 0;
    for (const char of input) {
        if (char >= "a" && char <= "z") letters += 1;
        else if (char >= "A" && char <= "Z") {
            letters += 1;
            upper += 1;
        }
    }
    return letters === 0 ? 0 : upper / letters;
};

const EMOJI_PATTERN =
    /(\p{Extended_Pictographic}|\p{Emoji_Presentation})/gu;

export const countEmoji = (input: string): number => {
    EMOJI_PATTERN.lastIndex = 0;
    let count = 0;
    while (EMOJI_PATTERN.exec(input) !== null) count += 1;
    return count;
};
