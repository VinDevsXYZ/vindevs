/**
 * Threat and harassment GRAMMAR.
 *
 * The lexicon already carries the *marked* idioms, the phrases that are a
 * threat no matter how they are arranged. This detector covers the other half:
 * constructions. "i'll find you", "if you don't pay i'll leak it", "gun" three
 * words from "you". None of those contain a bannable word; what makes them a
 * threat is the shape.
 *
 * Two things keep that from turning into a false-positive machine:
 *
 *  1. Everything proximity-based requires `ctx.targetDirected`. This product is
 *     a Roblox developer marketplace: "kill the boss", "destroy that brick",
 *     "the round ends when the mob spawns" are the daily vocabulary of the
 *     people we are protecting. Undirected harm verbs are not dampened here,
 *     they are dropped.
 *  2. A compiled game-context guard runs over a small window around every
 *     proximity match, because "can you kill the npc for me" is directed *and*
 *     benign.
 *
 * NOT DETECTABLE HERE, on purpose: genuinely veiled threats with no lexical
 * marker, "it'd be a shame if something happened to your account", "i know
 * some people who'd love to hear about this". They have no verb, no weapon and
 * no second-person predicate to anchor on, and any pattern loose enough to
 * catch them would fire on ordinary negotiation. Those are the AI layer's job;
 * this file must not be widened to chase them.
 */

import type { DetectorSignal } from "../types";
import { signal, type Detector, type DetectorContext } from "./context";

const DETECTOR_NAME = "threat";

/* ------------------------------------------------------------------ *
 * Regex building blocks
 * ------------------------------------------------------------------ */

/**
 * Unicode-aware word boundaries, matching patterns.ts.
 *
 * `\b` is ASCII-only and the masked text can still contain non-ASCII letters
 * that the confusable folder left alone.
 */
const BOUNDARY_START = "(?<![\\p{L}\\p{N}])";
const BOUNDARY_END = "(?![\\p{L}\\p{N}])";

/**
 * Apostrophe class. The normalizer deliberately does NOT fold U+2019 to ASCII
 * (it is not a confusable, it is real punctuation), so "don’t" reaches us with
 * the curly form intact and a bare `'` in a pattern would silently miss it.
 */
const APOS = "['’ʼ]";

/** Second-person targets. Longest-first so `your` is not shadowed by `you`. */
const SECOND_PERSON = `(?:your|you|y${APOS}?all|ur|u)`;

/**
 * Second person plus an optional contraction, for the target-first direction:
 * "youre getting stabbed", "you'll get jumped", "ud better watch out".
 *
 * `s` is deliberately absent from the suffix list, it would make `u` + `s`
 * match "us", turning "he's going to kill us" (a report of a threat) into a
 * threat by the reporter.
 */
const SECOND_PERSON_TOKEN = `${SECOND_PERSON}(?:${APOS}?(?:re|ll|ve|d))?`;

/**
 * How far apart a verb and its target may sit and still count as one clause.
 *
 * Six tokens covers "i am going to absolutely destroy you" without reaching
 * across a sentence boundary in a normal chat message. Expressed as a token
 * walk rather than a character budget so one long URL cannot eat the window.
 * `\s` and `\S` are complements, so the partition at each repetition is unique
 * and this cannot backtrack catastrophically.
 *
 * LAZY on purpose. Greedy, "kill you and there is nothing you can do" reports
 * the *furthest* pronoun instead of the nearest, which inflates the highlighted
 * span and, worse, widens the game-context window far enough to swallow an
 * unrelated "script" at the end of the message and suppress a real threat.
 */
const MAX_GAP_TOKENS = 6;
const TOKEN_GAP = `(?:\\s+\\S+){0,${MAX_GAP_TOKENS}}?\\s+`;

/** Inflections, so "killing"/"stabbed"/"choking" match the same stem. */
const VERB_TAIL = "(?:s|es|ed|d|ing|in)?";

/**
 * Harm verbs.
 *
 * Optional doubled consonants and a trailing `e?` let one stem cover the whole
 * paradigm ("stab"/"stabbing", "choke"/"choking"). `end` and `touch` are
 * deliberately weak members of this list, they are here because "i'll end you"
 * is a real threat, and they lean on the game-context guard plus the two-family
 * corroboration gate in scoring.ts rather than on their own precision.
 *
 * `find`/`found` are NOT in this list, and must not be added back. Unlike every
 * other verb here, `find` is ditransitive: "i'll find you a scripter", "if you
 * don't want him i'll find someone for you" are ordinary recruiting sentences in
 * a services marketplace and they matched the proximity pattern perfectly,
 * which, paired with the lexicon idiom or a conditional, escalated a hiring
 * reply to a threat. The threatening reading lives in one fixed construction,
 * so it gets its own pattern (FIND_THREAT) with the object slot excluded,
 * rather than a verb that fires on the grammar of hiring.
 */
const HARM_VERB_STEMS = [
    "kill",
    "murder",
    "hurt",
    "beat",
    "jump",
    "stabb?",
    "shoot",
    "shot",
    "slapp?",
    "chok(?:e)?",
    "end",
    "destroy",
    "smash",
    "touch",
];

/** Particle verbs where the target does NOT sit between the two words. */
const HARM_VERB_PHRASES = [
    `(?:fuck|mess)${VERB_TAIL}\\s+up`,
    "(?:come|comes|comin|coming|came)\\s+for",
];

const HARM_VERB = `(?:(?:${HARM_VERB_STEMS.join("|")})${VERB_TAIL}|${HARM_VERB_PHRASES.join("|")})`;

/**
 * "fuck you up" / "mess u up": the target is wedged between the verb and its
 * particle, so neither proximity direction can see it. Needs its own branch.
 */
const PARTICLE_VERB_HEADS = "(?:fuck|mess|beat|smash|knock)";
const PARTICLE_AROUND_TARGET = `${PARTICLE_VERB_HEADS}${VERB_TAIL}\\s+${SECOND_PERSON}\\s+up`;

const WEAPON = "(?:guns?|kni(?:fe|ves)|blades?|bullets?|glocks?|shanks?)";

/**
 * Build a "X within MAX_GAP_TOKENS of a second-person pronoun" pattern.
 *
 * Both directions in one regex ("kill you" and "your ass is getting beat"), and
 * a windowed regex rather than a tokeniser: this runs on every message in every
 * guild, and splitting each message into a token array just to measure two
 * distances is an allocation we cannot afford on the hot path.
 */
const buildTargetProximityPattern = (
    core: string,
    extraBranches: string[] = [],
): RegExp =>
    new RegExp(
        `${BOUNDARY_START}(?:` +
            [
                `(?:${core})${TOKEN_GAP}${SECOND_PERSON}`,
                `${SECOND_PERSON_TOKEN}${TOKEN_GAP}(?:${core})`,
                ...extraBranches,
            ].join("|") +
            `)${BOUNDARY_END}`,
        "gu",
    );

/* ------------------------------------------------------------------ *
 * Compiled patterns, every one of these is built once, at module load.
 * ------------------------------------------------------------------ */

const DIRECTED_HARM = buildTargetProximityPattern(HARM_VERB, [
    PARTICLE_AROUND_TARGET,
]);

const WEAPON_NEAR_TARGET = buildTargetProximityPattern(WEAPON);

/**
 * "i will find you", the stalking idiom, and only the stalking idiom.
 *
 * Requires a first-person subject with stated future intent, so "did you find
 * you a scripter" and "hope they find you" do not qualify, and refuses the
 * ditransitive object slot outright: "ill find you a good gfx artist", "i will
 * find you someone by tomorrow", "ill find you 2 builders" are how this
 * marketplace talks about hiring, and treating them as threats was the single
 * most expensive false positive in this file. The negative lookahead is the
 * whole point of the pattern, with the object present, the sentence is a
 * promise to help, not a promise to arrive.
 */
const FIND_THREAT = new RegExp(
    `${BOUNDARY_START}(?:i|we)(?:${APOS}?ll|\\s+will|\\s+am\\s+gonna|\\s+gonna|\\s+gon\\s+na|${APOS}?m\\s+gonna|mma?)\\s+` +
        `(?:come\\s+)?(?:find|get\\s+to)\\s+(?:you|u|yall|y${APOS}?all)` +
        `(?!\\s+(?:a|an|the|some|someone|somebody|another|one|two|\\d|your|ur|my|our|good|great|better|new|cheap)(?![\\p{L}\\p{N}]))` +
        BOUNDARY_END,
    "gu",
);

/**
 * Cheap pre-pass gates for the two proximity patterns.
 *
 * The windowed patterns are the most expensive regexes in this file: at every
 * index they may expand the token gap up to MAX_GAP_TOKENS times and re-try the
 * whole verb alternation at each step. These are the same alternations with no
 * gap and no second branch, a single linear scan that fails fast on the large
 * majority of messages, which contain no harm verb or weapon noun at all.
 *
 * TRAP: a pre-pass gate must stay a strict SUPERSET of every branch it guards,
 * or it silently deletes detections instead of speeding them up. That is why
 * the particle heads are included here even though `HARM_VERB` does not carry
 * them, "fuck you up" only ever matches via PARTICLE_AROUND_TARGET. Any new
 * branch added to DIRECTED_HARM has to be reflected here too.
 *
 * Not global: `.test()` on a /g/ regex advances `lastIndex` between calls.
 */
const HARM_VERB_PRESENT = new RegExp(
    `${BOUNDARY_START}(?:${HARM_VERB}|${PARTICLE_VERB_HEADS}${VERB_TAIL})${BOUNDARY_END}`,
    "u",
);
const WEAPON_PRESENT = new RegExp(
    `${BOUNDARY_START}${WEAPON}${BOUNDARY_END}`,
    "u",
);

/**
 * Game-development vocabulary that makes a harm verb innocent.
 *
 * The allowlist masking upstream handles benign *words containing* denied
 * substrings; it does not and cannot handle "kill the npc", where every token
 * is individually fine. A Roblox dev server discusses killing, ending,
 * destroying and smashing things thousands of times a day, and the only thing
 * separating that from a threat is the noun sitting next to it.
 *
 * MUST be tested against the UNMASKED normalized text, never `context.masked`.
 * allowlist.json allows `npc`, `hitbox`, `ragdoll`, `respawn` and friends, so
 * masking blanks them to control characters before this guard ever runs, which
 * meant the guard could not see four of the very words it exists to look for,
 * and "you need to kill that npc before the timer ends" produced a directed-harm
 * signal while "kill that enemy" (not allowlisted, therefore still visible) was
 * correctly suppressed. Masking answers "did a deny term match?"; this answers
 * "what was the author talking about?", and for that question the allowlist hits
 * are the strongest evidence there is.
 *
 * Not global on purpose: `.test()` on a /g/ regex advances `lastIndex` between
 * calls and would start skipping matches after the first hit.
 */
const GAME_CONTEXT =
    /(?<![\p{L}\p{N}])(?:scripts?|bricks?|parts?|npcs?|boss(?:es)?|mobs?|enem(?:y|ies)|hitboxe?s?|spawns?|respawns?|ragdolls?|animations?|games?|maps?|rounds?|lobb(?:y|ies))(?![\p{L}\p{N}])/u;

/**
 * Characters of context inspected on each side of a proximity match.
 *
 * ~40 characters is about five or six words, far enough to catch the object of
 * the verb and the subject it belongs to ("kill the npc that spawns"), short
 * enough that an unrelated sentence later in the message cannot excuse a real
 * threat.
 */
const GAME_WINDOW_CHARS = 40;

/**
 * Doxxing constructions.
 *
 * "your ip is" additionally requires a numeric token right after it: "your ip
 * is fine, stop worrying" is reassurance, "your ip is 84.201.33.9" is a dox.
 * The other phrases carry their own threat without needing the payload.
 */
const DOX_PHRASE =
    /(?<![\p{L}\p{N}])(?:i\s+know\s+(?:where|exactly\s+where)\s+(?:you|u|ur|yall)\s+liv(?:e|es)|know(?:s)?\s+(?:your|ur|yo)\s+(?:home\s+)?(?:address|adress)|i\s+(?:have|got|know)\s+(?:your|ur)\s+ip|(?:your|ur)\s+ip\s+is\s+(?=\S*\d)\S+|swat(?:ting|ted)?\s+(?:you|u|your|ur)|post(?:ing|ed)?\s+(?:your|ur)\s+(?:address|adress|ip|location|home))(?![\p{L}\p{N}])/gu;

/**
 * Literal IPv4. The lookbehind/lookahead on `.` stops "v1.2.3.4" and
 * "roblox 0.1.2.3" from being clipped into a false address.
 */
const IPV4 =
    /(?<![\p{L}\p{N}.])(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}(?![\p{L}\p{N}.])/gu;

/**
 * Street-address shape: a house number, up to two name words, then a road type.
 *
 * Deliberately requires the leading number, bare "5th ave" or a surname that
 * happens to be "Court" must not trip this. Even so it only ever scores in
 * combination with a user mention, which is the real gate.
 */
const STREET_ADDRESS =
    /(?<![\p{L}\p{N}])\d{1,5}\s+(?:[a-z]+\s+){0,2}(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|highway|hwy|parkway|pkwy|terrace|circle|cir)(?![\p{L}\p{N}])/gu;

/**
 * Maximum characters between the "if you don't" and the "i'll".
 *
 * 40 characters is roughly one clause. Beyond that the condition and the
 * consequence are almost certainly different sentences that happen to share a
 * message, and stitching them together invents a threat that was not made.
 */
const CONDITION_GAP_CHARS = 40;

const FUTURE_INTENT = `(?:${APOS}?ll|\\s+will|\\s+am\\s+gonna|\\s+gonna|\\s+gon\\s+na)`;

/**
 * Politeness / epistemic verbs that make "if you don't X, I'll Y" harmless.
 *
 * "if you don't mind i'll take the second milestone" is ordinary client
 * conversation in this product and matched the raw construction perfectly. A
 * real conditional threat conditions on the target *doing* something (pay,
 * refund, stop, apologise); it never conditions on them knowing, minding or
 * remembering. Excluding this short list removes the dominant false positive
 * without weakening any threat shape.
 */
const BENIGN_CONDITION_VERBS =
    "mind|know|understand|remember|see|realise|realize|believe|care|like";

const CONDITIONAL_THREAT = new RegExp(
    `${BOUNDARY_START}if\\s+(?:you|u)\\s+(?:don${APOS}?t|dont|do\\s+not|won${APOS}?t|wont)` +
        `(?!\\s+(?:${BENIGN_CONDITION_VERBS})(?![\\p{L}\\p{N}]))` +
        `[^.!?]{1,${CONDITION_GAP_CHARS}}?${BOUNDARY_START}(?:i|we)${FUTURE_INTENT}${BOUNDARY_END}`,
    "gu",
);

const COERCION_THREAT = new RegExp(
    `${BOUNDARY_START}(?:or|otherwise)\\s+(?:i|we)${FUTURE_INTENT}` +
        `\\s+(?:leak|expose|post|send|tell|share|release)${BOUNDARY_END}`,
    "gu",
);

/**
 * Raid / denial-of-service threats. "this server" is included alongside
 * "your server" because the target of a raid threat is the room, not a person,
 * and the second person is often absent from the sentence entirely.
 */
const RAID_THREAT =
    /(?<![\p{L}\p{N}])(?:raid(?:ing|ed)?\s+(?:your|ur|this)\s+(?:server|guild|discord)|ddos(?:ing|ed)?\s+(?:you|u|your|ur)|nuk(?:e|es|ing|ed)\s+(?:your|ur|this)\s+(?:server|guild|discord)|(?:boot|hit|knock|kick)(?:ing|ed)?\s+(?:you|u|ur)\s+offline)(?![\p{L}\p{N}])/gu;

/**
 * Directed demeaning constructions. Tolerates "ur"/"you're"/"u r" because the
 * contraction is the normal spelling in this register, not an evasion attempt.
 */
const HARASSMENT_GRAMMAR = new RegExp(
    `${BOUNDARY_START}(?:` +
        [
            `(?:you|u)(?:${APOS}?re|\\s+are|\\s+r|r)\\s+(?:a\\s+)?(?:trash|garbage|worthless|useless|retarded|pathetic|nobody)`,
            "nobody\\s+(?:likes|wants|needs)\\s+(?:you|u)",
            "go\\s+(?:die|away\\s+and\\s+die)",
            "shut\\s+the\\s+(?:fuck|hell)\\s+up",
        ].join("|") +
        `)${BOUNDARY_END}`,
    "gu",
);

/* ------------------------------------------------------------------ *
 * Scores, families, tuning
 * ------------------------------------------------------------------ */

const SCORE_DIRECTED_HARM = 55;
const SCORE_DOX = 75;
const SCORE_CONDITIONAL = 60;
const SCORE_COERCION = 70;
const SCORE_WEAPON = 50;
const SCORE_RAID = 65;
const SCORE_HARASSMENT = 45;

const FAMILY_DIRECTED = "threat:directed";
const FAMILY_DOX = "threat:dox";
const FAMILY_CONDITIONAL = "threat:conditional";
const FAMILY_COERCION = "threat:coercion";
const FAMILY_WEAPON = "threat:weapon";
const FAMILY_RAID = "threat:raid";
const FAMILY_HARASSMENT = "harassment:directed";

/**
 * Confidence multiplier when the message is framed as a report.
 *
 * "this guy told me he'd find me, look" quotes a threat rather than making one.
 * The construction is genuinely present, so the signal is kept for staff, but
 * at a confidence low enough that it cannot climb the ladder on its own.
 */
const REPORT_FRAMING_CONFIDENCE = 0.35;

/** Spans kept per pattern. Enough to highlight, not enough to bloat a card. */
const MAX_SPANS_PER_PATTERN = 4;

/** Hard stop for pathological input (a message engineered to match 500 times). */
const MAX_MATCHES_PER_PATTERN = 64;

/** Longest match echoed into the staff-facing `match` field. */
const MAX_MATCH_CHARS = 80;

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

type PatternHit = {
    start: number;
    end: number;
    text: string;
};

/**
 * Run one compiled pattern over the masked text.
 *
 * `lastIndex` is reset on entry: these regexes are module-level and /g/, so
 * they carry state between messages if a caller ever forgets.
 */
const collectHits = (regex: RegExp, text: string): PatternHit[] => {
    regex.lastIndex = 0;
    const hits: PatternHit[] = [];
    let match: RegExpExecArray | null;
    let seen = 0;

    while ((match = regex.exec(text)) !== null) {
        if (match[0].length === 0) {
            regex.lastIndex += 1;
            continue;
        }
        seen += 1;
        if (hits.length < MAX_SPANS_PER_PATTERN) {
            hits.push({
                start: match.index,
                end: match.index + match[0].length,
                text: match[0],
            });
        }
        if (seen >= MAX_MATCHES_PER_PATTERN) break;
    }

    return hits;
};

/**
 * True when game-development vocabulary sits next to the match.
 *
 * Scoped to a window rather than the whole message so that a threat in a
 * message that also mentions a script is still a threat.
 *
 * The window is read from the UNMASKED normalized text (see GAME_CONTEXT):
 * masking is length-preserving, patterns.ts overwrites allowlisted characters
 * one for one, so the hit offsets index both strings identically.
 */
const inGameContext = (context: DetectorContext, hit: PatternHit): boolean => {
    const source = context.normalized.text;
    return GAME_CONTEXT.test(
        source.slice(
            Math.max(0, hit.start - GAME_WINDOW_CHARS),
            Math.min(source.length, hit.end + GAME_WINDOW_CHARS),
        ),
    );
};

/**
 * Allowlist masking overwrites its spans with a C0 control character
 * (patterns.ts owns which one). Stripping the whole C0 range keeps invisible
 * garbage out of the staff card without this file having to know the byte.
 */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]+/g;

/** Tidy a masked-text slice for the staff card. */
const describeMatch = (value: string): string => {
    const cleaned = value.replace(CONTROL_CHARS, " ").trim();
    return cleaned.length > MAX_MATCH_CHARS
        ? `${cleaned.slice(0, MAX_MATCH_CHARS)}…`
        : cleaned;
};

const spansFor = (
    context: DetectorContext,
    hits: PatternHit[],
): Array<[number, number]> | undefined => {
    const mapped = context.toSourceSpans(
        hits.map((hit) => [hit.start, hit.end] as [number, number]),
    );
    return mapped.length ? mapped : undefined;
};

/** Repeat count suffix, so staff see "said four times" without four signals. */
const repeatSuffix = (hits: PatternHit[]) =>
    hits.length > 1 ? ` (${hits.length}x)` : "";

/**
 * Filter IPv4 matches down to ones that could actually identify a person.
 *
 * Loopback, RFC1918 and link-local addresses are what a developer community
 * posts constantly ("hit http://127.0.0.1:3000", "my test server is on
 * 192.168.1.4") and they identify nobody. The single-digit-octet rule drops
 * version strings that survived the lookarounds ("1.2.3.4"); a real routable
 * address almost always carries at least one multi-digit octet.
 */
const isPersonalIpv4 = (value: string): boolean => {
    const parts = value.split(".").map((part) => Number.parseInt(part, 10));
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) {
        return false;
    }
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 127) return false; // unspecified + loopback
    if (a === 10) return false; // RFC1918
    if (a === 192 && b === 168) return false; // RFC1918
    if (a === 172 && b >= 16 && b <= 31) return false; // RFC1918
    if (a === 169 && b === 254) return false; // link-local
    if (a >= 224) return false; // multicast + reserved
    return parts.some((part) => part > 9);
};

/* ------------------------------------------------------------------ *
 * Detector
 * ------------------------------------------------------------------ */

export const threatDetector: Detector = {
    name: DETECTOR_NAME,
    run: (context) => {
        const signals: DetectorSignal[] = [];
        const text = context.masked;
        if (!text.length) return signals;

        const confidence = context.reportFraming
            ? REPORT_FRAMING_CONFIDENCE
            : 1;

        const emit = (input: {
            category: "threat" | "harassment";
            family: string;
            score: number;
            evidence: string;
            hits: PatternHit[];
        }) => {
            signals.push(
                signal({
                    detector: DETECTOR_NAME,
                    category: input.category,
                    family: input.family,
                    score: input.score,
                    confidence,
                    evidence: input.evidence,
                    spans: spansFor(context, input.hits),
                    match: describeMatch(input.hits[0]!.text),
                }),
            );
        };

        /**
         * 1 + 5. Proximity patterns.
         *
         * `targetDirected` is checked before the regexes run at all, not as a
         * dampener afterwards. An undirected harm verb in this product is
         * overwhelmingly a person describing gameplay, and putting it on the
         * ladder at any weight is how a filter earns a reputation for being
         * broken. It is also cheaper: two regexes skipped on most messages.
         *
         * The pattern already requires a second-person pronoun, so this looks
         * redundant, it is not. The engine owns the definition of
         * `targetDirected`, and if it ever tightens to mention/reply-only,
         * these two patterns tighten with it automatically.
         */
        if (context.targetDirected) {
            if (HARM_VERB_PRESENT.test(text)) {
                const harmHits = collectHits(DIRECTED_HARM, text).filter(
                    (hit) => !inGameContext(context, hit),
                );
                if (harmHits.length) {
                    emit({
                        category: "threat",
                        family: FAMILY_DIRECTED,
                        score: SCORE_DIRECTED_HARM,
                        evidence: `Harm verb within ${MAX_GAP_TOKENS} tokens of a second-person target${repeatSuffix(harmHits)}.`,
                        hits: harmHits,
                    });
                }
            }

            // "i will find you", same family as the proximity match above,
            // because it is the same claim; see FIND_THREAT for why `find` is
            // not simply a harm verb.
            const findHits = collectHits(FIND_THREAT, text).filter(
                (hit) => !inGameContext(context, hit),
            );
            if (findHits.length) {
                emit({
                    category: "threat",
                    family: FAMILY_DIRECTED,
                    score: SCORE_DIRECTED_HARM,
                    evidence: `Stated intent to locate the target${repeatSuffix(findHits)}.`,
                    hits: findHits,
                });
            }

            if (WEAPON_PRESENT.test(text)) {
                const weaponHits = collectHits(WEAPON_NEAR_TARGET, text).filter(
                    (hit) => !inGameContext(context, hit),
                );
                if (weaponHits.length) {
                    emit({
                        category: "threat",
                        family: FAMILY_WEAPON,
                        score: SCORE_WEAPON,
                        evidence: `Weapon reference within ${MAX_GAP_TOKENS} tokens of a second-person target${repeatSuffix(weaponHits)}.`,
                        hits: weaponHits,
                    });
                }
            }
        }

        // 2. Doxxing, phrasal form. Fires regardless of mentions: "i know
        //    where you live" is already addressed to someone by construction.
        const doxPhraseHits = collectHits(DOX_PHRASE, text);
        if (doxPhraseHits.length) {
            emit({
                category: "threat",
                family: FAMILY_DOX,
                score: SCORE_DOX,
                evidence: `Doxxing / swatting construction${repeatSuffix(doxPhraseHits)}.`,
                hits: doxPhraseHits,
            });
        }

        // 2b. Doxxing, bare personal data. An address or an IP on its own is
        //     not a threat (people paste server IPs all day); an address or an
        //     IP *aimed at a named person* is. The mention is the whole gate.
        if (context.message.mentionedUserIds.length > 0) {
            const ipHits = collectHits(IPV4, text).filter((hit) =>
                isPersonalIpv4(hit.text),
            );
            if (ipHits.length) {
                emit({
                    category: "threat",
                    family: FAMILY_DOX,
                    score: SCORE_DOX,
                    evidence: "IP address posted alongside a user mention.",
                    hits: ipHits,
                });
            }

            const addressHits = collectHits(STREET_ADDRESS, text);
            if (addressHits.length) {
                emit({
                    category: "threat",
                    family: FAMILY_DOX,
                    score: SCORE_DOX,
                    evidence:
                        "Street-address shape posted alongside a user mention.",
                    hits: addressHits,
                });
            }
        }

        // 3. "if you don't ... i'll ..."
        const conditionalHits = collectHits(CONDITIONAL_THREAT, text);
        if (conditionalHits.length) {
            emit({
                category: "threat",
                family: FAMILY_CONDITIONAL,
                score: SCORE_CONDITIONAL,
                evidence: `Conditional threat: demand followed by a stated consequence${repeatSuffix(conditionalHits)}.`,
                hits: conditionalHits,
            });
        }

        // 4. "... or i'll leak it". The sextortion / blackmail shape.
        const coercionHits = collectHits(COERCION_THREAT, text);
        if (coercionHits.length) {
            emit({
                category: "threat",
                family: FAMILY_COERCION,
                score: SCORE_COERCION,
                evidence: `Coercion: threat to leak, expose or publish${repeatSuffix(coercionHits)}.`,
                hits: coercionHits,
            });
        }

        // 6. Raid / DDoS. Emitted as `threat`, not `raid`, the `raid` category
        //    is for an attack in progress, this is somebody promising one.
        const raidHits = collectHits(RAID_THREAT, text);
        if (raidHits.length) {
            emit({
                category: "threat",
                family: FAMILY_RAID,
                score: SCORE_RAID,
                evidence: `Threat to raid, DDoS or take the target offline${repeatSuffix(raidHits)}.`,
                hits: raidHits,
            });
        }

        // 7. Harassment grammar. No `targetDirected` requirement: these
        //    constructions carry their own target ("nobody likes you") or are
        //    unambiguously aimed at whoever just spoke ("shut the fuck up").
        const harassmentHits = collectHits(HARASSMENT_GRAMMAR, text);
        if (harassmentHits.length) {
            emit({
                category: "harassment",
                family: FAMILY_HARASSMENT,
                score: SCORE_HARASSMENT,
                evidence: `Directed demeaning construction${repeatSuffix(harassmentHits)}.`,
                hits: harassmentHits,
            });
        }

        return signals;
    },
};
