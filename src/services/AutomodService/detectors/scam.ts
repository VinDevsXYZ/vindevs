/**
 * Structural scam detection.
 *
 * The lexicon already carries the *vocabulary* of a scam, celebrity names,
 * casino brands, payout verbs, urgency, and the text detector turns those into
 * "scam:celebrity" / "scam:brand" / "scam:gambling" / "scam:payout" signals.
 * The links detector covers domains. This module carries the *shapes* a
 * wordlist cannot express: a literal promo-code token, a before/after money
 * claim, a crypto rail paired with a payout verb, a bare wallet address, a
 * day-old account name-dropping a celebrity, and the silhouette of an
 * image-only campaign post.
 *
 * The canonical campaign this was written against: a MrBeast profile
 * screenshot, a "foldwin.com" casino page with a BONUS promo-code box, a USDT
 * withdrawal form and a fake "Withdrawal Success!" popup, four screenshots and
 * eight words of text.
 *
 * Nothing here is allowed to convict on its own, and that is deliberate. This
 * is an escrow marketplace: "withdraw", "deposit", "USDT", "refund",
 * "chargeback" and "$40 per hour" are what paying customers type all day. The
 * 2-distinct-families gate in scoring.ts is the safety net, so every family
 * below is named distinctly, they exist to corroborate each other and the
 * lexicon's families, not to pile up inside one family where dampening would
 * eat them.
 */

import type { CompiledLexicon, CompiledTerm } from "../lexicon";
import { uppercaseRatio } from "../normalize";
import { matchTerm } from "../patterns";
import type {
    AuthorContext,
    AutomodAttachment,
    AutomodCategory,
    DetectorSignal,
} from "../types";
import { clampConfidence, signal, type Detector, type DetectorContext } from "./context";

const DETECTOR_NAME = "scam";

/* ------------------------------------------------------------------------ *
 * Scores. Sized relative to the scam ladder in scoring.ts (log 30 / flag 45 /
 * delete 70): a single family should land at "worth a card", and it should take
 * two independent families to reach removal.
 * ------------------------------------------------------------------------ */

const SCORE_PROMO_CODE = 40;
const SCORE_MULTIPLIER = 45;
const SCORE_CRYPTO_RAIL = 35;
const SCORE_WALLET = 40;
const SCORE_FRESH_IMPERSONATOR = 45;
const SCORE_GIVEAWAY = 50;
const SCORE_CREDENTIAL = 70;
const SCORE_IMAGE_POST = 35;
const SCORE_PRIOR_FLAGGED = 25;
const SCORE_PER_PRIOR_DECISION = 15;
const MAX_PRIOR_DECISION_SCORE = 30;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * "Low trust" for impersonation. Two weeks is roughly the window in which a
 * throwaway account created for one campaign still exists, a real developer
 * who joined to hire someone is usually older than that, and if they are not,
 * this signal still only *corroborates*.
 */
const IMPERSONATOR_ACCOUNT_AGE_MS = 14 * DAY_MS;
const IMPERSONATOR_TENURE_MS = 48 * HOUR_MS;

/**
 * The image-post shape uses a tighter window than impersonation because the
 * evidence is so much thinner, no words at all, just structure. A week-old
 * account that posts four screenshots and nothing else is the campaign
 * silhouette; a month-old one is just quiet.
 */
const IMAGE_POST_ACCOUNT_AGE_MS = 7 * DAY_MS;
const IMAGE_POST_TENURE_MS = 24 * HOUR_MS;

const IMAGE_POST_MIN_ATTACHMENTS = 1;
const IMAGE_POST_MAX_ATTACHMENTS = 4;
/** Above this, the post is a message with pictures, not a picture campaign. */
const IMAGE_POST_MAX_TEXT_CHARS = 40;

/**
 * Deal rooms and marketplace channels. "I'll withdraw the USDT once you release
 * escrow" is the single most ordinary sentence in this product, and the same
 * sentence in #general from a two-day-old account is a payout scam. That
 * asymmetry is the entire point of these two constants.
 */
const COMMERCE_CRYPTO_CONFIDENCE = 0.25;
const COMMERCE_WALLET_CONFIDENCE = 0.3;

/**
 * The channel where people report scams is, by construction, full of quoted
 * scams, screenshots, pasted casino links, "is this legit?". Everything is
 * still recorded so staff get the card; nothing is weighted enough to act.
 */
const REPORT_CONFIDENCE_MULTIPLIER = 0.25;

/** Enough spans to highlight the evidence on a staff card, not a whole essay. */
const MAX_SPANS_PER_PATTERN = 4;

const DIGIT_PATTERN = /\d/;

/**
 * Run one module-level /g/ regex and collect its matches.
 *
 * The `lastIndex = 0` is load-bearing: these regexes are compiled once at module
 * load and shared across every message in every guild, and a /g/ regex carries
 * `lastIndex` between calls. Forgetting the reset makes the detector silently
 * skip matches on alternating messages, a bug that looks like flakiness rather
 * than like a bug.
 */
const execAll = (regex: RegExp, text: string): RegExpExecArray[] => {
    regex.lastIndex = 0;
    const found: RegExpExecArray[] = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
        if (match[0].length === 0) {
            regex.lastIndex += 1;
            continue;
        }
        found.push(match);
        if (found.length >= MAX_SPANS_PER_PATTERN) break;
    }
    return found;
};

type PatternRule = {
    regex: RegExp;
    /** Staff-facing description of what the shape means. */
    label: string;
    confidence: number;
    /** Confidence to use instead inside a deal room / marketplace channel. */
    commerceConfidence?: number;
    /** Second-stage test on a raw match. Used where the shape alone is
     *  ambiguous and only the captured value decides whether it is a signal. */
    accept?: (match: RegExpExecArray) => boolean;
};

const confidenceFor = (rule: PatternRule, commerce: boolean): number =>
    commerce && rule.commerceConfidence !== undefined
        ? rule.commerceConfidence
        : rule.confidence;

const spansOf = (matches: RegExpExecArray[]): Array<[number, number]> =>
    matches.map(
        (match) =>
            [match.index, match.index + match[0].length] as [number, number],
    );

type EmitInput = Omit<DetectorSignal, "detector" | "score" | "confidence"> & {
    score: number;
    confidence?: number;
};

const emit = (input: EmitInput): DetectorSignal =>
    signal({ ...input, detector: DETECTOR_NAME });

/**
 * All text patterns below run against `context.masked`, which is
 * whitespace-collapsed. That is why they use `\s?` rather than `\s*`: a single
 * optional space is all the input can contain, and it keeps every pattern
 * linear, adjacent `\s*` groups are the classic backtracking trap and this
 * code runs on every message in every guild.
 */

/* ------------------------------------------------------------------------ *
 * 1. Promo code shape
 * ------------------------------------------------------------------------ */

/**
 * A literal alphanumeric code token is far stronger evidence than the word
 * "bonus" alone. Casino campaigns hand out "BONUS CODE: MRB250"; nobody in a
 * commerce channel types that.
 *
 * The `\b` on BOTH sides of the trigger group is not decoration, and the
 * trailing one is the one that matters. A leading `\b` alone does nothing for
 * "refunded", because `ref` genuinely is at a word start there, the pattern
 * then skips its optional separators and captures "unded" as the code. Refund
 * is daily vocabulary in an escrow product, so that would have been the most
 * expensive false positive this file could ship. Requiring the trigger to end
 * on a boundary too forces "ref"/"referral" to be their own words.
 *
 * The trailing `(?![a-z0-9])` stops a 12-character prefix of a 30-character
 * hash from being read as a promo code.
 */
const PROMO_CODE_PATTERNS: PatternRule[] = [
    {
        regex: /\b(?:use|promo|bonus|referral|ref)\b\s?(?:code)?\s?[:=-]?\s?["'`]?([a-z0-9]{4,12})(?![a-z0-9])/g,
        label: "Promo/bonus code token",
        confidence: 0.85,
    },
    {
        // An explicit `code: VALUE` assignment carries its own punctuation, so
        // it needs no vocabulary hedging and rates slightly higher.
        regex: /\bcode\s?[:=]\s?["'`]?([a-z0-9]{4,12})(?![a-z0-9])/g,
        label: "Explicit code assignment",
        confidence: 0.9,
    },
];

/**
 * The patterns above are shape matchers, and a shape matcher needs a vocabulary
 * veto or "use escrow", "use stripe" and "promo pricing" all read as codes.
 * These are the words that actually follow the trigger verbs in this product.
 */
const PROMO_CODE_STOPWORDS = new Set([
    "about",
    "account",
    "again",
    "asset",
    "assets",
    "below",
    "bonus",
    "cards",
    "chargeback",
    "check",
    "claim",
    "click",
    "codes",
    "crypto",
    "deposit",
    "discord",
    "escrow",
    "figma",
    "from",
    "funds",
    "github",
    "here",
    "http",
    "https",
    "instead",
    "invoice",
    "later",
    "link",
    "money",
    "order",
    "payment",
    "payments",
    "paypal",
    "please",
    "price",
    "refund",
    "refunds",
    "roblox",
    "robux",
    "stripe",
    "thanks",
    "that",
    "them",
    "there",
    "these",
    "this",
    "those",
    "today",
    "usdt",
    "using",
    "wallet",
    "when",
    "with",
    "your",
]);

/**
 * Real promo codes are shouted ("MRBEAST50") or carry digits. A token that is
 * neither is indistinguishable from ordinary speech, so it is only accepted
 * when the match itself said the word "code" or used an explicit `:`/`=`.
 *
 * That distinction is what separates "use code foldwin" (kept, discounted) from
 * "use webpack instead" (dropped). A stopword list cannot enumerate every noun
 * a developer puts after "use", and in this product a false positive on
 * ordinary tooling talk costs more than missing an all-lowercase promo code,
 * which the lexicon's brand family would catch anyway.
 */
const SHOUTED_CODE_RATIO = 0.6;
const WEAK_CODE_CONFIDENCE = 0.6;
const EXPLICIT_CODE_MARKER = /code|[:=]/;

const promoCodeSignals = (context: DetectorContext): DetectorSignal[] => {
    const signals: DetectorSignal[] = [];

    for (const rule of PROMO_CODE_PATTERNS) {
        const spans: Array<[number, number]> = [];
        const tokens: string[] = [];
        let strong = false;

        for (const match of execAll(rule.regex, context.masked)) {
            const token = match[1];
            if (!token || PROMO_CODE_STOPWORDS.has(token)) continue;

            // The capture always sits at the tail of the match, so the last
            // occurrence is the right one even when the token repeats earlier.
            const start = match.index + match[0].lastIndexOf(token);
            const tokenSpan: [number, number] = [start, start + token.length];

            const source = context.toSourceSpan(tokenSpan[0], tokenSpan[1]);
            const codeShaped =
                DIGIT_PATTERN.test(token) ||
                (source !== null &&
                    uppercaseRatio(
                        context.message.content.slice(source[0], source[1]),
                    ) >= SHOUTED_CODE_RATIO);

            // `match[0]` minus the token is the trigger and its punctuation.
            const declared = EXPLICIT_CODE_MARKER.test(
                match[0].slice(0, match[0].lastIndexOf(token)),
            );
            if (!codeShaped && !declared) continue;

            // The span covers the TRIGGER as well as the token ("use code
            // SUMMER", not just "SUMMER"). Two reasons: the trigger is half the
            // evidence a moderator needs to read the card, and the engine's
            // duplicate-evidence pass compares spans, "use code" is itself a
            // scam.json term, and reporting only the token hid the fact that
            // this shape and that lexicon row are describing the same words.
            spans.push([match.index, match.index + match[0].length]);
            tokens.push(token);
            if (codeShaped) strong = true;
        }

        if (!spans.length) continue;

        signals.push(
            emit({
                category: "scam",
                family: "scam:promocode",
                score: SCORE_PROMO_CODE,
                confidence:
                    rule.confidence * (strong ? 1 : WEAK_CODE_CONFIDENCE),
                evidence: `${rule.label}: ${tokens.join(", ")}`,
                spans: context.toSourceSpans(spans),
                match: tokens[0],
            }),
        );
    }

    return signals;
};

/* ------------------------------------------------------------------------ *
 * 2. Money multiplication
 * ------------------------------------------------------------------------ */

const MULTIPLIER_PATTERNS: PatternRule[] = [
    {
        regex: /\b(?:turned|made|flipped)\s?\$?\d[\d,.]*\s?(?:k|usd|dollars)?\s?(?:in)?to\s?\$?\d/g,
        label: "Before/after money claim",
        confidence: 1,
    },
    {
        // "100x". Two-to-four digits keeps "1920x1080" and "2x" out, but "10x"
        // is also ordinary developer speak ("10x faster", "10x the traffic"),
        // so this one leans hard on corroboration instead of carrying a case.
        regex: /\b\d{2,4}x\b/g,
        label: "Multiplier claim",
        confidence: 0.45,
    },
    {
        regex: /\bfree\s?\$\s?\d/g,
        label: "Free-money offer",
        confidence: 1,
    },
    {
        // "$40 per hour" is a freelance rate quote, the single most ordinary
        // sentence in this marketplace, while "$800 a day" is a scam pitch.
        // The shape is identical, so only the AMOUNT separates them: anything a
        // developer could plausibly be charging is rejected outright by
        // `accept` rather than merely dampened, because two weak signals still
        // add up to a flag and quoting your rate must never do that.
        // Accepts every way the claim is written: "$900/day", "$900 a day",
        // "$900 per day", "$900 in a day". Requiring "per"/"in" alone missed
        // the most common phrasing outright.
        regex: /\$(\d[\d,.]*)\s*(?:\/|per|an?|in\s+an?|each)\s*(day|hour|week|month)\b/g,
        label: "Income-per-period claim",
        confidence: 0.6,
        commerceConfidence: 0.15,
        accept: (match) => {
            const amount = Number.parseFloat(
                (match[1] ?? "").replace(/,/g, ""),
            );
            if (!Number.isFinite(amount)) return false;
            const period = (match[2] ?? "").toLowerCase();
            // Freelance rates top out well below these; a claim above them is
            // an earnings pitch, not a price.
            const floor =
                period === "hour"
                    ? 250
                    : period === "day"
                      ? 500
                      : period === "week"
                        ? 2000
                        : 6000;
            return amount >= floor;
        },
    },
];

const moneyMultiplicationSignals = (
    context: DetectorContext,
): DetectorSignal[] => {
    const signals: DetectorSignal[] = [];

    for (const rule of MULTIPLIER_PATTERNS) {
        const matches = execAll(rule.regex, context.masked).filter(
            (match) => rule.accept?.(match) ?? true,
        );
        if (!matches.length) continue;

        signals.push(
            emit({
                category: "scam",
                family: "scam:multiplier",
                score: SCORE_MULTIPLIER,
                confidence: confidenceFor(rule, context.commerceChannel),
                evidence: `${rule.label}: "${matches[0]![0]}"`,
                spans: context.toSourceSpans(spansOf(matches)),
                match: matches[0]![0],
            }),
        );
    }

    return signals;
};

/* ------------------------------------------------------------------------ *
 * 3. Crypto payout rail
 * ------------------------------------------------------------------------ */

/**
 * Networks and assets a payout scam names. Every one is word-boundaried:
 * unboundaried `eth` matches "method" and "ethernet", and `btc` matches inside
 * base64 blobs and asset ids.
 */
const CRYPTO_ASSET_PATTERN =
    /\b(?:usdt|tether|trc-?20|erc-?20|bep-?20|btc|eth|ltc|bnb)\b/g;

const PAYOUT_VERB_PATTERN =
    /\b(?:withdraw(?:al|als|ing|n|s)?|cash\s?out|cashout|pay\s?out|payout|deposit(?:s|ed|ing)?)\b/g;

const cryptoRailSignal = (context: DetectorContext): DetectorSignal | null => {
    const assets = execAll(CRYPTO_ASSET_PATTERN, context.masked);
    if (!assets.length) return null;
    const verbs = execAll(PAYOUT_VERB_PATTERN, context.masked);
    if (!verbs.length) return null;

    return emit({
        category: "scam",
        family: "scam:cryptorail",
        score: SCORE_CRYPTO_RAIL,
        // In a deal room this is a customer describing how they want to be
        // paid. Same words, opposite meaning, dampen, never suppress, so the
        // card still exists if something else corroborates.
        confidence: context.commerceChannel ? COMMERCE_CRYPTO_CONFIDENCE : 1,
        evidence: `Crypto payout rail: "${assets[0]![0]}" with "${verbs[0]![0]}"`,
        spans: context.toSourceSpans([
            ...spansOf(assets),
            ...spansOf(verbs),
        ]),
        match: assets[0]![0],
    });
};

/* ------------------------------------------------------------------------ *
 * 4. Wallet address
 * ------------------------------------------------------------------------ */

/**
 * These run against the RAW message content, not `context.masked`.
 *
 * Every address format here is case-sensitive in a way normalization destroys:
 * base58 deliberately omits `0`, `O`, `I` and `l` to kill transcription errors,
 * and an EIP-55 `0x` address carries its checksum in the letter casing.
 * Normalized text is lowercased and NFKD-folded, so matching there would both
 * miss real addresses and manufacture fake ones. The upside is that raw offsets
 * are already original-content coordinates, so these spans are reported
 * directly and must NOT go through `toSourceSpans`.
 */
const WALLET_PATTERNS: PatternRule[] = [
    {
        regex: /\b0x[a-fA-F0-9]{40}\b/g,
        label: "EVM wallet address",
        confidence: 1,
    },
    {
        regex: /\b(?:bc1[a-z0-9]{25,59}|[13][1-9A-HJ-NP-Za-km-z]{25,34})\b/g,
        label: "Bitcoin wallet address",
        confidence: 1,
    },
    {
        regex: /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g,
        label: "TRON wallet address",
        confidence: 1,
    },
];

const walletSignals = (context: DetectorContext): DetectorSignal[] => {
    const signals: DetectorSignal[] = [];

    for (const rule of WALLET_PATTERNS) {
        const matches = execAll(rule.regex, context.message.content);
        if (!matches.length) continue;

        signals.push(
            emit({
                category: "scam",
                family: "scam:wallet",
                score: SCORE_WALLET,
                // Posting a payout address in a deal room is the job. Posting
                // one unprompted in a public channel is how funds leave.
                confidence: context.commerceChannel
                    ? COMMERCE_WALLET_CONFIDENCE
                    : rule.confidence,
                evidence: `${rule.label} posted in chat`,
                spans: spansOf(matches),
                match: matches[0]![0],
            }),
        );
    }

    return signals;
};

/* ------------------------------------------------------------------------ *
 * 5. Impersonation by profile
 * ------------------------------------------------------------------------ */

/**
 * Celebrity and brand names live in the lexicon, not here, they rot fast
 * (today's MrBeast is next quarter's someone else) and staff must be able to
 * add one without a deploy. This detector only supplies the *second half* of
 * the inference: who is saying it.
 */
const IMPERSONATION_FAMILIES = new Set(["scam:celebrity", "scam:brand"]);

/**
 * Filtering a few hundred compiled terms on every message would be pure waste.
 * Keying the cache on the lexicon object means a global reload or a per-guild
 * merge produces a new object and therefore a fresh entry, with no invalidation
 * hook to forget to call.
 */
const impersonationTermCache = new WeakMap<CompiledLexicon, CompiledTerm[]>();

const impersonationTerms = (lexicon: CompiledLexicon): CompiledTerm[] => {
    let cached = impersonationTermCache.get(lexicon);
    if (!cached) {
        cached = lexicon.terms.filter((term) =>
            IMPERSONATION_FAMILIES.has(term.family),
        );
        impersonationTermCache.set(lexicon, cached);
    }
    return cached;
};

/** `guildTenureMs === null` means "unknown", which is never treated as fresh,
 *  guessing low trust from missing data punishes the wrong people. */
const isFreshAccount = (
    author: AuthorContext,
    accountAgeMs: number,
    tenureMs: number,
): boolean =>
    author.accountAgeMs < accountAgeMs ||
    (author.guildTenureMs !== null && author.guildTenureMs < tenureMs);

const MAX_IMPERSONATION_TERMS_REPORTED = 3;

const freshImpersonatorSignal = (
    context: DetectorContext,
): DetectorSignal | null => {
    if (
        !isFreshAccount(
            context.message.author,
            IMPERSONATOR_ACCOUNT_AGE_MS,
            IMPERSONATOR_TENURE_MS,
        )
    ) {
        return null;
    }

    const spans: Array<[number, number]> = [];
    const hits: string[] = [];

    for (const term of impersonationTerms(context.lexicon)) {
        const match = matchTerm(context.masked, term.term, term.regex, 2);
        if (!match) continue;
        hits.push(term.term);
        spans.push(...match.spans);
        if (hits.length >= MAX_IMPERSONATION_TERMS_REPORTED) break;
    }

    if (!hits.length) return null;

    // One conclusion, one signal: "a brand-new account is name-dropping". Three
    // celebrity names in one message is the same claim said louder, and emitting
    // three signals would just get dampened into noise.
    return emit({
        category: "scam",
        family: "scam:freshimpersonator",
        score: SCORE_FRESH_IMPERSONATOR,
        evidence: `New account invoking ${hits.join(", ")}`,
        spans: context.toSourceSpans(spans),
        match: hits[0],
    });
};

/* ------------------------------------------------------------------------ *
 * 6. Giveaway bait
 * ------------------------------------------------------------------------ */

const GIVEAWAY_PATTERNS: PatternRule[] = [
    {
        regex: /\b(?:free|giving\s?away)\s?(?:nitro|robux|gift\s?cards?|steam\s?(?:keys?|gifts?))\b/g,
        label: "Free-goods offer",
        confidence: 1,
    },
    {
        regex: /\b(?:nitro|robux)\s?(?:giveaway|drop)\b/g,
        label: "Giveaway/drop framing",
        confidence: 1,
    },
    {
        regex: /\bfirst\s?\d{1,3}\s?(?:people|users|who)\b/g,
        label: "Scarcity bait",
        // Scarcity framing is also how a legitimate community event is
        // announced ("first 20 people get a role"), so it corroborates rather
        // than convicts.
        confidence: 0.7,
    },
];

/**
 * ONE conclusion, ONE signal, the same rule freshImpersonatorSignal follows.
 *
 * "free robux giveaway" trips the free-goods rule AND the giveaway-framing rule,
 * and "free robux" is also a scam.json term. Emitting a signal per rule meant
 * one three-word phrase arrived as three pieces of evidence, and once the engine
 * folded the duplicate into the lexicon's family the remaining rule was still
 * standing there as an "independent" second family, enough, on its own, to
 * clear the corroboration gate and delete a member warning people about the
 * scam. Two spellings of one offer is one offer.
 */
const giveawaySignals = (context: DetectorContext): DetectorSignal[] => {
    const spans: Array<[number, number]> = [];
    const labels: string[] = [];
    let confidence = 0;
    let first: string | undefined;

    for (const rule of GIVEAWAY_PATTERNS) {
        const matches = execAll(rule.regex, context.masked);
        if (!matches.length) continue;

        spans.push(...spansOf(matches));
        labels.push(`${rule.label}: "${matches[0]![0]}"`);
        // The strongest rule that fired sets the weight; the weaker ones are
        // restating it, not adding to it.
        confidence = Math.max(
            confidence,
            confidenceFor(rule, context.commerceChannel),
        );
        first ??= matches[0]![0];
    }

    if (!labels.length) return [];

    return [
        emit({
            category: "scam",
            family: "scam:giveaway",
            score: SCORE_GIVEAWAY,
            confidence,
            evidence: labels.join("; "),
            spans: context.toSourceSpans(spans),
            match: first,
        }),
    ];
};

/* ------------------------------------------------------------------------ *
 * 7. Account-credential bait  (category: phishing)
 * ------------------------------------------------------------------------ */

const CREDENTIAL_PATTERNS: PatternRule[] = [
    {
        regex: /\b(?:login|log\s?in|sign\s?in|verify)\s?(?:with|via|using)?\s?(?:your)?\s?(?:roblox|discord|steam|account)\b/g,
        label: "Third-party sign-in prompt",
        // This product runs its own Roblox verification gate, so "verify your
        // roblox account" is something members legitimately say to each other
        // every day. It corroborates a phishing case; it must not open one.
        confidence: 0.6,
    },
    {
        regex: /\benter\s?your\s?(?:password|2fa|code|credentials)\b/g,
        label: "Credential entry prompt",
        confidence: 1,
    },
    {
        regex: /\bconnect\s?your\s?wallet\b/g,
        label: "Wallet-connect prompt",
        confidence: 1,
    },
];

const credentialSignals = (context: DetectorContext): DetectorSignal[] => {
    const signals: DetectorSignal[] = [];

    for (const rule of CREDENTIAL_PATTERNS) {
        const matches = execAll(rule.regex, context.masked);
        if (!matches.length) continue;

        signals.push(
            emit({
                category: "phishing",
                family: "scam:credential",
                score: SCORE_CREDENTIAL,
                confidence: confidenceFor(rule, context.commerceChannel),
                evidence: `${rule.label}: "${matches[0]![0]}"`,
                spans: context.toSourceSpans(spansOf(matches)),
                match: matches[0]![0],
            }),
        );
    }

    return signals;
};

/* ------------------------------------------------------------------------ *
 * 8. Image-only campaign shape
 * ------------------------------------------------------------------------ */

const IMAGE_EXTENSION_PATTERN = /\.(?:png|jpe?g|gif|webp|bmp|heic|avif)$/i;

const isImageAttachment = (attachment: AutomodAttachment): boolean =>
    (attachment.contentType?.startsWith("image/") ?? false) ||
    IMAGE_EXTENSION_PATTERN.test(attachment.name ?? "");

/**
 * Be honest about what this is: it is NOT image analysis. The bot cannot see
 * pixels, and the owner's scam arrived as four screenshots with almost no text,
 * which means the text detector and the links detector both saw nothing at all.
 * What is measurable is the *envelope*, how many images, how little text, how
 * new the account, and that envelope is a structural proxy for "this account's
 * entire message is content we cannot read".
 *
 * It is a weak signal on purpose, and it is the one most likely to be wrong: a
 * new member posting their portfolio has the identical shape. It is priced so
 * that it can never act alone, only tip a case that already has words, a link
 * or a wallet behind it, or hand a vision pass something to look at.
 */
const imageCampaignSignal = (
    context: DetectorContext,
): DetectorSignal | null => {
    const { message } = context;

    // NSFW channels are already governed by nsfw_media rules, and gating on the
    // one media flag the input carries is all this layer can do. There is no
    // "media channel" flag on AutomodMessageInput, showcase / portfolio /
    // art channels have to be exempted through config.exemptChannelIds.
    if (message.channelNsfw) return null;

    const count = message.attachments.length;
    if (count < IMAGE_POST_MIN_ATTACHMENTS || count > IMAGE_POST_MAX_ATTACHMENTS) {
        return null;
    }
    if (!message.attachments.every(isImageAttachment)) return null;
    if (message.content.trim().length >= IMAGE_POST_MAX_TEXT_CHARS) return null;

    const lowTrust =
        message.author.priorFlagged ||
        isFreshAccount(
            message.author,
            IMAGE_POST_ACCOUNT_AGE_MS,
            IMAGE_POST_TENURE_MS,
        );
    if (!lowTrust) return null;

    return emit({
        category: "scam",
        family: "scam:imagepost",
        score: SCORE_IMAGE_POST,
        // Sharing screenshots of work in progress is the norm in a deal room,
        // so the same envelope means much less there.
        confidence: context.commerceChannel ? COMMERCE_WALLET_CONFIDENCE : 1,
        evidence: `New account posted ${count} image${count === 1 ? "" : "s"} with almost no text`,
    });
};

/* ------------------------------------------------------------------------ *
 * 9. Author prior
 * ------------------------------------------------------------------------ */

/**
 * Author reputation, a modifier, never a verdict.
 *
 * `priorFlagged` comes from an imported third-party scamlog ledger. It is not
 * our data, it was collected under someone else's evidentiary standard, and the
 * corpus is 17+ months stale: an account can sit in it for something that was
 * disputed and settled a year ago, or for sharing a channel with someone who
 * was. Reputation of that provenance may only ever push an already-evidenced
 * case over a line.
 *
 * That is enforced structurally rather than by comment: the signal is emitted
 * only when this detector already found something in the message *content*, and
 * it is filed under whichever category that evidence belongs to, so it can never
 * open a fresh single-family case of its own. (Consequence for the integrator:
 * this modifier does not reach cases built purely from text/links signals. If
 * that is wanted, it belongs after aggregation, where the whole signal set is
 * visible, not inside a pure detector that can only see its own output.)
 *
 * `scam:imagepost` deliberately does not count as corroboration. It is itself
 * only a proxy for "this account's message is content we cannot read", and two
 * proxies for absent evidence do not add up to evidence: pairing them would let
 * a new member's first portfolio post plus a stale ledger hit reach `flag`.
 *
 * It is also filed under the FAMILY of the evidence it modifies, not a family
 * of its own. A distinct family is what scoring.ts counts for the two-family
 * corroboration gate, so emitting `scam:authorprior` separately meant ledger
 * membership was itself corroboration: a normal "free robux giveaway" line that
 * correctly resolved to `log` on one family became a second family, cleared the
 * gate and escalated, a removal decided by a stale third-party list. Sharing
 * the family means the prior can only ever add dampened weight to a case the
 * message already made, which is what the contract above says it does.
 */
const NON_CORROBORATING_FAMILIES = new Set(["scam:imagepost"]);

const authorPriorSignal = (
    context: DetectorContext,
    existing: DetectorSignal[],
): DetectorSignal | null => {
    const corroborating = existing.filter(
        (entry) => !NON_CORROBORATING_FAMILIES.has(entry.family),
    );
    if (!corroborating.length) return null;

    const { author } = context.message;
    const priorDecisionScore = Math.min(
        Math.max(author.priorDecisions, 0) * SCORE_PER_PRIOR_DECISION,
        MAX_PRIOR_DECISION_SCORE,
    );
    const raw =
        (author.priorFlagged ? SCORE_PRIOR_FLAGGED : 0) + priorDecisionScore;
    if (raw <= 0) return null;

    // A modifier that outweighs what it modifies is not a modifier, it is a
    // verdict wearing corroboration as a disguise. Concretely: a ledger-flagged
    // member typing "I'll withdraw the USDT once you release escrow" in a deal
    // room produces a cryptorail signal correctly dampened to ~9 points, and a
    // flat 55 here would drag that over the flag line on the strength of a
    // stale third-party list alone. Capping the prior at the weight of the
    // evidence it is attached to means reputation can at most double a case,
    // never manufacture one.
    // Attach to the case that already exists rather than starting a second one.
    const category: AutomodCategory = existing.some(
        (entry) => entry.category === "scam",
    )
        ? "scam"
        : existing[0]!.category;

    // The anchor is the strongest corroborating signal IN that category: it
    // supplies both the cap below and the family above, and both only mean
    // anything relative to the case being modified.
    const anchored = corroborating.filter(
        (entry) => entry.category === category,
    );
    if (!anchored.length) return null;
    const anchor = anchored.reduce((best, entry) =>
        entry.score * entry.confidence > best.score * best.confidence
            ? entry
            : best,
    );

    const strongestCorroboration = anchor.score * anchor.confidence;
    const score = Math.min(raw, strongestCorroboration);
    if (score <= 0) return null;

    const reasons: string[] = [];
    if (author.priorFlagged) reasons.push("in the imported scamlog ledger");
    if (priorDecisionScore > 0) {
        reasons.push(`${author.priorDecisions} prior automod decision(s)`);
    }

    return emit({
        category,
        // Shares the anchor's family on purpose, see the block comment above.
        family: anchor.family,
        score,
        evidence: `Author history: ${reasons.join("; ")} (weight capped by, and counted with, "${anchor.family}")`,
    });
};

/* ------------------------------------------------------------------------ */

export const scamDetector: Detector = {
    name: DETECTOR_NAME,
    run: (context) => {
        const signals: DetectorSignal[] = [];

        signals.push(...promoCodeSignals(context));
        signals.push(...moneyMultiplicationSignals(context));

        const rail = cryptoRailSignal(context);
        if (rail) signals.push(rail);

        signals.push(...walletSignals(context));

        const impersonator = freshImpersonatorSignal(context);
        if (impersonator) signals.push(impersonator);

        signals.push(...giveawaySignals(context));
        signals.push(...credentialSignals(context));

        const imagePost = imageCampaignSignal(context);
        if (imagePost) signals.push(imagePost);

        // Must stay last: it reads what everything above produced.
        const prior = authorPriorSignal(context, signals);
        if (prior) signals.push(prior);

        if (!context.reportFraming && !context.reportChannel) return signals;

        // Someone showing staff a scam is not running one. The evidence is kept
        // in full so the card still reads correctly; only its weight collapses.
        return signals.map((entry) => ({
            ...entry,
            confidence: clampConfidence(
                entry.confidence * REPORT_CONFIDENCE_MULTIPLIER,
            ),
        }));
    },
};
