/**
 * Term compilation and allowlist masking.
 *
 * A lexicon entry is a plain word. What actually has to match is every way a
 * determined user will spell that word: `f u c k`, `fuuuck`, `f.u.c.k`,
 * `fvck`, `phuck`. Compiling each term once into a tolerant regex is far
 * cheaper than trying to un-obfuscate arbitrary text, and it keeps the
 * tolerance scoped to words we already care about instead of applying it to the
 * whole message.
 *
 * The counterweight is the allowlist: benign words that *contain* a denied
 * substring get masked out before deny matching runs, so "Scunthorpe" and
 * "assassinate" physically cannot produce a hit.
 */

import type { EvasionLevel } from "./types";

/**
 * Characters routinely substituted for a letter. Applied only inside a known
 * term, never to the message at large.
 */
/**
 * Substitution classes.
 *
 * CRITICAL INVARIANT: no character may appear in both a letter class and
 * SEPARATOR_CLASS. When a character can be read as either "a letter" or "the
 * junk between letters", the compiled pattern gains two ways to consume it, and
 * adjacent quantifiers over that ambiguity backtrack super-linearly, a member
 * posting a few hundred `|` or `!` characters would freeze the process.
 *
 * That is why `i` no longer carries `!`/`|`, `a` no longer carries `^`, `c` no
 * longer carries brackets, and `t` no longer carries `+`. The separator gap
 * already tolerates those characters *between* letters, which is where evaders
 * actually put them.
 */
const LETTER_CLASSES: Record<string, string> = {
    a: "a4@",
    b: "b8",
    c: "c<",
    d: "d",
    e: "e3",
    f: "f",
    g: "g69",
    h: "h#",
    i: "i1",
    j: "j",
    k: "k",
    l: "l1",
    m: "m",
    n: "n",
    o: "o0",
    p: "p",
    q: "q9",
    r: "r",
    s: "s5$",
    t: "t7",
    u: "uv",
    v: "vu",
    w: "w",
    x: "x",
    y: "y",
    z: "z2",
};

/** Junk characters an evader inserts between letters. Must stay disjoint from
 *  every LETTER_CLASSES entry, see the invariant above. */
const SEPARATOR_CLASS = "\\s._\\-*+~'\"`^|/\\\\,:;!()\\[\\]{}";

const escapeLiteral = (value: string) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Unicode-aware word boundaries.
 *
 * `\b` is ASCII-only, so `\bass\b` matches inside "straße" once folded. These
 * lookarounds treat any letter or digit as a word character.
 */
const BOUNDARY_START = "(?<![\\p{L}\\p{N}])";
const BOUNDARY_END = "(?![\\p{L}\\p{N}])";

const buildCharClass = (letter: string) => {
    const chars = LETTER_CLASSES[letter];
    if (!chars) return escapeLiteral(letter);
    return `[${chars}]`;
};

/**
 * Compile one lexicon term into a matching regex.
 *
 * - `strict`: word-boundaried, repetition tolerated, leet substitutions
 *   tolerated. No separators, "f u c k" will NOT match. This is the default
 *   and it is the level that keeps the filter usable.
 * - `loose`: strict plus up to two separator characters between letters.
 * - `aggressive`: loose plus tolerance for one arbitrary junk character per
 *   gap. Reserve for curated high-severity terms; on ordinary words it will
 *   produce false positives.
 *
 * Multi-word terms ("child porn") always allow flexible whitespace between
 * words regardless of level.
 */
export const compileEvasiveTerm = (
    term: string,
    evasion: EvasionLevel = "strict",
): RegExp => {
    const normalized = term.trim().toLowerCase();
    if (!normalized.length) {
        // A pattern that can never match beats throwing on a bad config row.
        return /(?!)/u;
    }

    const separatorCount =
        evasion === "strict" ? 0 : evasion === "loose" ? 2 : 3;
    const junk = evasion === "aggressive" ? "[^\\s]{0,1}" : "";

    // Capture-group counter for the atomic-group emulation below. Numbering is
    // per-RegExp, and every term compiles to its own RegExp, so a simple
    // incrementing counter is correct.
    let group = 0;

    /**
     * JavaScript has no atomic groups or possessive quantifiers, so we emulate
     * one with the standard `(?=(X))\N` idiom: the lookahead matches X, the
     * backreference re-consumes exactly what it captured, and the engine can
     * never revisit that choice.
     *
     * This is what makes matching linear. Without it, adjacent quantifiers
     * negotiate over how to split a run of characters and the engine explores
     * that space exponentially.
     */
    const atomic = (body: string) => {
        group += 1;
        return `(?=(${body}))\\${group}`;
    };

    const gap = () =>
        separatorCount > 0
            ? atomic(`[${SEPARATOR_CLASS}]{0,${separatorCount}}`)
            : "";

    const compileWord = (word: string) => {
        const letters = Array.from(word);
        const pieces: string[] = [];

        for (let index = 0; index < letters.length; index += 1) {
            const cls = buildCharClass(letters[index]!);

            // Consecutive letters sharing a class ("ss" in "ass") are merged
            // into ONE quantified group with a minimum count. Emitting two
            // adjacent atomic `[s5$]+` groups would be unmatchable, the first
            // would greedily eat both letters and the second would find nothing.
            let run = 1;
            while (
                index + run < letters.length &&
                buildCharClass(letters[index + run]!) === cls
            ) {
                run += 1;
            }
            index += run - 1;

            // Repetition is always tolerated ("fuuuck", "sooooo"), which is why
            // the upper bound is open.
            pieces.push(atomic(`${cls}{${run},}`));

            if (index < letters.length - 1) {
                pieces.push(gap());
                if (junk) pieces.push(junk);
            }
        }

        return pieces.join("");
    };

    // Built sequentially rather than with map+join: `atomic` allocates a
    // capture-group NUMBER, so the order of the calls has to match the order of
    // the emitted text, and a joined separator would reuse one group number
    // across several occurrences.
    const words = normalized.split(/\s+/);
    let body = "";
    for (let index = 0; index < words.length; index += 1) {
        if (index > 0) body += atomic(`[${SEPARATOR_CLASS}]{1,3}`);
        body += compileWord(words[index]!);
    }

    return new RegExp(`${BOUNDARY_START}${body}${BOUNDARY_END}`, "gu");
};

export type CompiledPattern = {
    source: string;
    regex: RegExp;
};

const patternCache = new Map<string, RegExp>();

/** Compile with a process-wide cache; terms are compiled once, not per message. */
export const getCompiledTerm = (
    term: string,
    evasion: EvasionLevel = "strict",
): RegExp => {
    const key = `${evasion}:${term}`;
    let cached = patternCache.get(key);
    if (!cached) {
        cached = compileEvasiveTerm(term, evasion);
        patternCache.set(key, cached);
    }
    return cached;
};

export const clearPatternCache = () => patternCache.clear();

/**
 * Filler used when masking allowlisted spans.
 *
 * Must be neither a letter/digit (so word boundaries still resolve at the edges
 * of a masked span) nor a member of SEPARATOR_CLASS (so a `loose` pattern
 * cannot bridge *across* a mask and stitch two halves of an allowlisted word
 * into a hit). U+0001 satisfies both and cannot appear in real content.
 */
const MASK_CHAR = String.fromCharCode(1);

export type MaskResult = {
    /** Same length as the input, with allowlisted spans overwritten. */
    text: string;
    /** Spans that were masked, in normalized coordinates. */
    masked: Array<[number, number]>;
};

/**
 * Overwrite allowlisted spans so deny patterns cannot match inside them.
 *
 * Length is preserved exactly, every downstream span offset stays meaningful.
 * This runs before any deny matching and is the primary Scunthorpe defence;
 * strict word boundaries are the secondary one.
 */
export const maskAllowedSpans = (
    text: string,
    allowPatterns: RegExp[],
): MaskResult => {
    if (!allowPatterns.length || !text.length) {
        return { text, masked: [] };
    }

    // UTF-16 code units, NOT codepoints. `match.index` and the spans handed
    // back are UTF-16 offsets, so the buffer written into has to use the same
    // index space. `Array.from` splits by codepoint, which shifts every write
    // one slot right per preceding astral character, enough to drag the mask
    // for an allowlisted "kill script" onto "i will kill" (unmasking a real
    // threat) or off "chink in the armor" (inventing a slur).
    const chars = text.split("");
    const masked: Array<[number, number]> = [];

    for (const pattern of allowPatterns) {
        pattern.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(text)) !== null) {
            const start = match.index;
            const end = start + match[0].length;
            if (end === start) {
                pattern.lastIndex += 1;
                continue;
            }
            for (let i = start; i < end; i += 1) chars[i] = MASK_CHAR;
            masked.push([start, end]);
        }
    }

    return { text: chars.join(""), masked };
};

export type TermMatch = {
    term: string;
    /** Spans in normalized coordinates. */
    spans: Array<[number, number]>;
    count: number;
};

/** Run one compiled term against masked text and collect its spans. */
export const matchTerm = (
    maskedText: string,
    term: string,
    regex: RegExp,
    maxMatches = 8,
): TermMatch | null => {
    regex.lastIndex = 0;
    const spans: Array<[number, number]> = [];
    let match: RegExpExecArray | null;
    let count = 0;

    while ((match = regex.exec(maskedText)) !== null) {
        if (match[0].length === 0) {
            regex.lastIndex += 1;
            continue;
        }
        count += 1;
        if (spans.length < maxMatches) {
            spans.push([match.index, match.index + match[0].length]);
        }
        if (count >= 64) break; // pathological input guard
    }

    return count > 0 ? { term, spans, count } : null;
};

/**
 * Damerau-Levenshtein distance, capped for early exit.
 *
 * Used for brand-lookalike domain detection (`r0blox`, `discrod`,
 * `steamcommunlty`). Capped because we only ever ask "is this within 2?".
 */
export const boundedEditDistance = (
    a: string,
    b: string,
    cap = 3,
): number => {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > cap) return cap + 1;

    const rows = a.length + 1;
    const cols = b.length + 1;
    let prevPrev: number[] = [];
    let prev: number[] = new Array(cols);
    let curr: number[] = new Array(cols);

    for (let j = 0; j < cols; j += 1) prev[j] = j;

    for (let i = 1; i < rows; i += 1) {
        curr[0] = i;
        let rowMin = curr[0]!;
        for (let j = 1; j < cols; j += 1) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let value = Math.min(
                prev[j]! + 1,
                curr[j - 1]! + 1,
                prev[j - 1]! + cost,
            );
            if (
                i > 1 &&
                j > 1 &&
                a[i - 1] === b[j - 2] &&
                a[i - 2] === b[j - 1]
            ) {
                value = Math.min(value, prevPrev[j - 2]! + 1);
            }
            curr[j] = value;
            if (value < rowMin) rowMin = value;
        }
        if (rowMin > cap) return cap + 1;
        prevPrev = prev;
        prev = curr;
        curr = new Array(cols);
    }

    return prev[cols - 1]!;
};
