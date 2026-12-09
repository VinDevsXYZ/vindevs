/**
 * Confusable / homoglyph folding.
 *
 * Attackers reach for lookalike codepoints long before they reach for anything
 * clever: `ѕсаm` (Cyrillic), `ｓｃａｍ` (fullwidth), `𝐬𝐜𝐚𝐦` (math bold),
 * `ⓢⓒⓐⓜ` (enclosed). Folding these to ASCII once, up front, means every
 * downstream pattern only has to know about ASCII.
 *
 * Ranges are handled arithmetically where the block is contiguous; only the
 * genuinely irregular scripts get a lookup table. The result is ASCII-biased on
 * purpose, this is a matching aid, not a general Unicode normaliser, and the
 * original string is always preserved for display.
 */

/** Irregular single-codepoint mappings (Cyrillic, Greek, Armenian, symbols). */
const CONFUSABLE_MAP: Record<string, string> = {
    // Cyrillic
    а: "a",
    в: "b",
    с: "c",
    ԁ: "d",
    е: "e",
    ғ: "f",
    һ: "h",
    і: "i",
    ј: "j",
    к: "k",
    ӏ: "l",
    м: "m",
    н: "h",
    о: "o",
    р: "p",
    ԛ: "q",
    ѕ: "s",
    т: "t",
    у: "y",
    х: "x",
    ѡ: "w",
    з: "3",
    ч: "4",
    б: "6",
    // Greek
    α: "a",
    β: "b",
    ε: "e",
    ι: "i",
    κ: "k",
    ο: "o",
    ρ: "p",
    τ: "t",
    υ: "u",
    ν: "v",
    χ: "x",
    γ: "y",
    ζ: "z",
    σ: "o",
    μ: "u",
    η: "n",
    θ: "o",
    // Latin extended lookalikes not resolved by NFKD
    ı: "i",
    ł: "l",
    ø: "o",
    œ: "oe",
    æ: "ae",
    ß: "ss",
    ð: "d",
    þ: "p",
    ħ: "h",
    ŧ: "t",
    đ: "d",
    // Symbol lookalikes
    "‚": ",",
    "․": ".",
    "。": ".",
    "﹒": ".",
    "＠": "@",
    "／": "/",
    "：": ":",
    "０": "0",
    "８": "8",
    "❶": "1",
    "①": "1",
    "⓵": "1",
};

/** Contiguous blocks that map onto ASCII by a fixed offset. */
type BlockRule = {
    start: number;
    end: number;
    /** Codepoint the block's first character corresponds to. */
    base: number;
};

const BLOCK_RULES: BlockRule[] = [
    // Fullwidth ASCII: ！..～  ->  !..~
    { start: 0xff01, end: 0xff5e, base: 0x21 },
    // Enclosed alphanumerics ⓐ..ⓩ and Ⓐ..Ⓩ
    { start: 0x24d0, end: 0x24e9, base: 0x61 },
    { start: 0x24b6, end: 0x24cf, base: 0x61 },
    // Squared / negative-circled latin 🅐..🅩, 🅰..🆉
    { start: 0x1f150, end: 0x1f169, base: 0x61 },
    { start: 0x1f170, end: 0x1f189, base: 0x61 },
    { start: 0x1f130, end: 0x1f149, base: 0x61 },
    // Parenthesised latin ⒜..⒵
    { start: 0x249c, end: 0x24b5, base: 0x61 },
];

/**
 * Mathematical alphanumeric symbols (U+1D400–U+1D7FF).
 *
 * The block is a sequence of 52-character alphabets (A-Z then a-z), with a few
 * holes where characters were unified into the BMP. Handling it arithmetically
 * covers bold, italic, script, fraktur, double-struck, sans, monospace, every
 * "fancy font" a Discord nickname generator produces, without a 1000-entry
 * table.
 */
const MATH_ALPHANUM_START = 0x1d400;
const MATH_ALPHANUM_END = 0x1d7cb;
const MATH_DIGIT_START = 0x1d7ce;
const MATH_DIGIT_END = 0x1d7ff;

const foldMathAlphanumeric = (cp: number): string | null => {
    if (cp >= MATH_DIGIT_START && cp <= MATH_DIGIT_END) {
        return String.fromCharCode(0x30 + ((cp - MATH_DIGIT_START) % 10));
    }
    if (cp < MATH_ALPHANUM_START || cp > MATH_ALPHANUM_END) return null;

    const index = (cp - MATH_ALPHANUM_START) % 52;
    // 0-25 => A-Z, 26-51 => a-z. Everything folds to lowercase downstream, so
    // emitting lowercase directly is fine and saves a pass.
    return String.fromCharCode(0x61 + (index % 26));
};

/** Small-caps and modifier letters used to spell words without ASCII. */
const SMALL_CAPS_MAP: Record<string, string> = {
    ᴀ: "a",
    ʙ: "b",
    ᴄ: "c",
    ᴅ: "d",
    ᴇ: "e",
    ꜰ: "f",
    ɢ: "g",
    ʜ: "h",
    ɪ: "i",
    ᴊ: "j",
    ᴋ: "k",
    ʟ: "l",
    ᴍ: "m",
    ɴ: "n",
    ᴏ: "o",
    ᴘ: "p",
    ǫ: "q",
    ʀ: "r",
    ꜱ: "s",
    ᴛ: "t",
    ᴜ: "u",
    ᴠ: "v",
    ᴡ: "w",
    ʏ: "y",
    ᴢ: "z",
};

/** Regional-indicator letters (🇦 = U+1F1E6). Only folded in runs of 3+, since
 *  1-2 in a row are almost always a flag emoji. */
const REGIONAL_START = 0x1f1e6;
const REGIONAL_END = 0x1f1ff;

export const isRegionalIndicator = (cp: number) =>
    cp >= REGIONAL_START && cp <= REGIONAL_END;

export const foldRegionalIndicator = (cp: number) =>
    String.fromCharCode(0x61 + (cp - REGIONAL_START));

/**
 * Fold one codepoint to its ASCII lookalike, or return null to keep it.
 *
 * Regional indicators are deliberately NOT handled here, they need run-length
 * context, which only the normalizer has.
 */
export const foldConfusable = (char: string): string | null => {
    const direct = CONFUSABLE_MAP[char] ?? SMALL_CAPS_MAP[char];
    if (direct !== undefined) return direct;

    const cp = char.codePointAt(0);
    if (cp === undefined) return null;
    if (cp < 0x80) return null; // already ASCII

    const math = foldMathAlphanumeric(cp);
    if (math !== null) return math;

    for (const rule of BLOCK_RULES) {
        if (cp >= rule.start && cp <= rule.end) {
            const folded = rule.base + (cp - rule.start);
            if (folded >= 0x20 && folded <= 0x7e) {
                return String.fromCodePoint(folded);
            }
        }
    }

    return null;
};

/**
 * Invisible / directional characters stripped before anything else runs.
 *
 * Written as escapes on purpose: these are literally unreadable in source, and
 * a stray copy-paste of a real zero-width character into this file would be
 * invisible to review.
 */
export const INVISIBLE_PATTERN =
    /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u206A-\u206F\uFEFF\u00AD\u180E\u3164\uFFA0]|\u115F|\u1160|\u17B4|\u17B5/gu;
