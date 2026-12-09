/**
 * Behavioural spam and raid detection.
 *
 * Everything here is content-agnostic: it never asks what a message *says*,
 * only how it moves. That is deliberate. A scam campaign can rewrite its
 * wording faster than we can add lexicon terms, but it cannot stop being the
 * same text posted into many channels at once, so shape beats vocabulary for
 * the campaign case, and it also cannot false-positive on the commerce words
 * ("escrow", "withdraw", "USDT") that are ordinary daily speech in this app.
 *
 * The tracker is module-level and process-local. Single process means
 * cross-guild correlation costs nothing, which is what makes signal 3 possible.
 * The price is that every map here MUST be bounded: this runs on every message
 * in every guild, forever, and an unbounded Map is a memory leak with a delay
 * fuse. Pruning therefore happens on write, never on a timer, never "later".
 */

import crypto from "node:crypto";
import { countEmoji, uppercaseRatio } from "../normalize";
import type { AutomodMessageInput, DetectorSignal } from "../types";
import { signal, type Detector } from "./context";

const DETECTOR = "spam";

/* -------------------------------------------------------------------------- */
/* Thresholds                                                                  */
/* -------------------------------------------------------------------------- */

/** >5 messages in 5s is faster than a human types anything worth reading. */
const VELOCITY_BURST_WINDOW_MS = 5_000;
const VELOCITY_BURST_LIMIT = 5;
/** The sustained rule catches the pacing bot that stays just under the burst
 *  limit; 12 in 30s is still twice what an excited human sustains. */
const VELOCITY_SUSTAINED_WINDOW_MS = 30_000;
const VELOCITY_SUSTAINED_LIMIT = 12;
const VELOCITY_SCORE = 60;

const FANOUT_WINDOW_MS = 60_000;
const FANOUT_MIN_CHANNELS = 3;
const FANOUT_SCORE = 80;
const FANOUT_CONFIDENCE = 0.9;

const CROSS_GUILD_WINDOW_MS = 10 * 60_000;
const CROSS_GUILD_MIN_GUILDS = 2;
const CROSS_GUILD_SCORE = 75;
const CROSS_GUILD_CONFIDENCE = 0.9;

const REPEAT_WINDOW_MS = 5 * 60_000;
const REPEAT_MIN_COUNT = 3;
const REPEAT_SCORE = 55;

const MENTION_LIMIT = 5;
const MENTION_SCORE = 50;
const EVERYONE_SCORE = 65;
/** Enough spans to show staff the shape of the mention wall, not all 50. */
const MAX_MENTION_SPANS = 12;

const CAPS_RATIO = 0.7;
/** Under ~20 letters the ratio is noise: "OK!" is 100% uppercase. */
const CAPS_MIN_LETTERS = 20;
const CAPS_SCORE = 20;

const EMOJI_LIMIT = 15;
const EMOJI_SCORE = 20;

/**
 * Caps and emoji are style, not behaviour, and enthusiasm is not an offence.
 * Halving their confidence means both together contribute 20, below the spam
 * `log` threshold (35) and far below `flag` (55), so they can only ever nudge
 * a real behavioural signal, never carry a verdict. See signals 6 and 7.
 */
const MODIFIER_CONFIDENCE = 0.5;

/* -------------------------------------------------------------------------- */
/* Trackers                                                                    */
/* -------------------------------------------------------------------------- */

type ContentSighting = {
    guildId: string;
    channelId: string;
    authorId: string;
    at: number;
};

/** `${guildId}:${authorId}` -> ascending message timestamps. */
const authorMessages = new Map<string, number[]>();
/** content hash -> where and when that exact text has been seen. */
const contentSightings = new Map<string, ContentSighting[]>();

/** Content sightings must survive the longest window that reads them. */
const CONTENT_RETENTION_MS = CROSS_GUILD_WINDOW_MS;

/**
 * Hard caps. These are memory bounds, not tuning knobs: at ~200 bytes per
 * entry the pair costs a few MB worst case, and eviction is least-recently-seen
 * first, which drops exactly the keys least likely to fan out next.
 */
const MAX_TRACKED_AUTHORS = 20_000;
const MAX_TRACKED_HASHES = 20_000;
/** One flooder cannot make its own array unbounded. */
const MAX_TIMESTAMPS_PER_AUTHOR = 64;
/** A campaign crosses the channel/guild thresholds long before 64 sightings. */
const MAX_SIGHTINGS_PER_HASH = 64;
/** Full sweeps are O(size); once every 30s is plenty on top of write pruning. */
const SWEEP_INTERVAL_MS = 30_000;

let lastSweepAt = 0;

/**
 * Re-insert a key so it lands at the end of the Map's iteration order.
 *
 * A Map iterates in insertion order, so delete+set turns it into an LRU for
 * free and lets eviction take from the front without a second index.
 */
const touch = <T>(map: Map<string, T>, key: string, value: T) => {
    map.delete(key);
    map.set(key, value);
};

/** Drop least-recently-touched keys until the map is back under its cap.
 *  Deleting during Map iteration is well-defined and does not skip entries. */
const evictOldest = (map: Map<string, unknown>, cap: number) => {
    if (map.size <= cap) return;
    let excess = map.size - cap;
    for (const key of map.keys()) {
        map.delete(key);
        excess -= 1;
        if (excess <= 0) break;
    }
};

/** Time-based sweep, rate-limited. Write pruning keeps individual entries
 *  small; this is what removes keys nobody talks about any more. */
const sweep = (now: number) => {
    if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
    lastSweepAt = now;

    for (const [key, stamps] of authorMessages) {
        const last = stamps[stamps.length - 1] ?? 0;
        if (now - last > VELOCITY_SUSTAINED_WINDOW_MS) authorMessages.delete(key);
    }
    for (const [key, sightings] of contentSightings) {
        const last = sightings[sightings.length - 1]?.at ?? 0;
        if (now - last > CONTENT_RETENTION_MS) contentSightings.delete(key);
    }
};

/* -------------------------------------------------------------------------- */
/* Content hashing                                                             */
/* -------------------------------------------------------------------------- */

/** Mentions and custom emoji are stripped before hashing: a campaign that
 *  personalises "@victim" per send is still the same campaign. */
const MENTION_TOKEN_PATTERN = /<@[!&]?\d+>|<#\d+>|<a?:\w+:\d+>/g;
const WHITESPACE_PATTERN = /\s+/g;

/**
 * Below this length, identical content is not evidence of anything.
 *
 * "gg", "same", "yes please" appear in three channels within a minute in any
 * healthy community, and repetition rules at score 55 would flag them. Sixteen
 * characters is the point where exact character-for-character equality across
 * channels stops happening by accident.
 */
const MIN_HASHABLE_LENGTH = 16;

/**
 * Hash the canonical form of a message, or null when it is too short to mean
 * anything. Matching is deliberately literal, near-duplicate detection
 * (shingling) is a separate, more expensive layer and does not belong on the
 * per-message hot path.
 */
const hashContent = (content: string): string | null => {
    const canonical = content
        .toLowerCase()
        .replace(MENTION_TOKEN_PATTERN, " ")
        .replace(WHITESPACE_PATTERN, " ")
        .trim();
    if (canonical.length < MIN_HASHABLE_LENGTH) return null;
    return crypto.createHash("sha256").update(canonical).digest("hex");
};

/* -------------------------------------------------------------------------- */
/* Recording                                                                   */
/* -------------------------------------------------------------------------- */

export type SpamObservation = {
    message: AutomodMessageInput;
    /** Injected clock so the staff test bench can replay a burst deterministically. */
    now?: number;
};

/**
 * Record one message. The engine calls this exactly once per message, BEFORE
 * running detectors, so the detector sees the current message included in its
 * own counts (the 6th message in 5s is the one that trips velocity).
 *
 * Returns the content hash when the message was hashable, for logging.
 */
export const recordMessageForSpam = (input: SpamObservation): string | null => {
    const { message } = input;
    const now = input.now ?? Date.now();

    // Edits re-enter the pipeline to be re-scanned. Counting them as new
    // traffic would let one message that its author keeps fixing typos in climb
    // the velocity ladder by itself.
    if (message.isEdit) return null;

    sweep(now);

    const authorKey = `${message.guildId}:${message.authorId}`;
    const cutoff = now - VELOCITY_SUSTAINED_WINDOW_MS;
    const stamps = (authorMessages.get(authorKey) ?? []).filter(
        (at) => at >= cutoff,
    );
    stamps.push(now);
    if (stamps.length > MAX_TIMESTAMPS_PER_AUTHOR) {
        stamps.splice(0, stamps.length - MAX_TIMESTAMPS_PER_AUTHOR);
    }
    touch(authorMessages, authorKey, stamps);
    evictOldest(authorMessages, MAX_TRACKED_AUTHORS);

    const hash = hashContent(message.content);
    if (!hash) return null;

    const sightings = (contentSightings.get(hash) ?? []).filter(
        (sighting) => now - sighting.at <= CONTENT_RETENTION_MS,
    );
    sightings.push({
        guildId: message.guildId,
        channelId: message.channelId,
        authorId: message.authorId,
        at: now,
    });
    if (sightings.length > MAX_SIGHTINGS_PER_HASH) {
        sightings.splice(0, sightings.length - MAX_SIGHTINGS_PER_HASH);
    }
    touch(contentSightings, hash, sightings);
    evictOldest(contentSightings, MAX_TRACKED_HASHES);

    return hash;
};

/** Wipe all tracked state. For tests and for the staff test bench, which would
 *  otherwise poison live counters by replaying the same message repeatedly. */
export const resetSpamState = () => {
    authorMessages.clear();
    contentSightings.clear();
    lastSweepAt = 0;
};

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/** Timestamps are ascending, so counting backwards stops at the first miss. */
const countSince = (stamps: number[], from: number): number => {
    let count = 0;
    for (let i = stamps.length - 1; i >= 0; i -= 1) {
        if (stamps[i]! < from) break;
        count += 1;
    }
    return count;
};

const USER_MENTION_PATTERN = /<@!?\d+>/g;
const EVERYONE_PATTERN = /@(?:everyone|here)/g;

/** Spans collected straight out of the ORIGINAL content, no normalization was
 *  involved, so there is nothing to map back through `toSourceSpans`. */
const collectSpans = (
    content: string,
    pattern: RegExp,
    max: number,
): Array<[number, number]> => {
    pattern.lastIndex = 0;
    const spans: Array<[number, number]> = [];
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content)) !== null) {
        if (match[0].length === 0) {
            pattern.lastIndex += 1;
            continue;
        }
        spans.push([match.index, match.index + match[0].length]);
        if (spans.length >= max) break;
    }
    return spans;
};

/** ASCII-only, matching `uppercaseRatio`'s definition in normalize.ts so the
 *  ratio and the letter count never disagree about what a letter is. */
const countLetters = (input: string): number => {
    let letters = 0;
    for (const char of input) {
        if ((char >= "a" && char <= "z") || (char >= "A" && char <= "Z")) {
            letters += 1;
        }
    }
    return letters;
};

const distinctCount = <T>(items: T[], pick: (item: T) => string): number => {
    const seen = new Set<string>();
    for (const item of items) seen.add(pick(item));
    return seen.size;
};

/* -------------------------------------------------------------------------- */
/* Detector                                                                    */
/* -------------------------------------------------------------------------- */

export const spamDetector: Detector = {
    name: DETECTOR,
    run: (ctx) => {
        const signals: DetectorSignal[] = [];
        const { message } = ctx;
        const now = ctx.now;

        /* 1. VELOCITY -------------------------------------------------------
         * Per author, per guild. Someone flooding one guild is a local problem;
         * the cross-guild view belongs to signal 3. */
        const stamps =
            authorMessages.get(`${message.guildId}:${message.authorId}`) ?? [];
        const burst = countSince(stamps, now - VELOCITY_BURST_WINDOW_MS);
        const sustained = countSince(
            stamps,
            now - VELOCITY_SUSTAINED_WINDOW_MS,
        );
        if (burst > VELOCITY_BURST_LIMIT || sustained > VELOCITY_SUSTAINED_LIMIT) {
            signals.push(
                signal({
                    detector: DETECTOR,
                    category: "spam",
                    family: "spam:velocity",
                    score: VELOCITY_SCORE,
                    evidence: `Message rate: ${burst} in ${VELOCITY_BURST_WINDOW_MS / 1000}s, ${sustained} in ${VELOCITY_SUSTAINED_WINDOW_MS / 1000}s.`,
                }),
            );
        }

        const hash = hashContent(message.content);
        const sightings = hash ? (contentSightings.get(hash) ?? []) : [];

        if (sightings.length) {
            /* 2. CROSS-CHANNEL FANOUT ---------------------------------------
             * The single best content-agnostic anti-scam-campaign signal we
             * have. A campaign's whole economics depend on reaching many
             * channels quickly, so the behaviour it cannot hide is the same
             * text landing in several places at once. It reads nothing about
             * what was said, which is why it is immune to reworded payloads and
             * cannot fire on ordinary commerce vocabulary.
             *
             * Deliberately NOT scoped to one author: campaigns run on rings of
             * compromised accounts, and the fanout is the point of the ring. */
            const recentFanout = sightings.filter(
                (sighting) => now - sighting.at <= FANOUT_WINDOW_MS,
            );
            const channels = distinctCount(
                recentFanout,
                (sighting) => sighting.channelId,
            );
            if (channels >= FANOUT_MIN_CHANNELS) {
                const authors = distinctCount(
                    recentFanout,
                    (sighting) => sighting.authorId,
                );
                signals.push(
                    signal({
                        detector: DETECTOR,
                        category: "raid",
                        family: "spam:fanout",
                        score: FANOUT_SCORE,
                        confidence: FANOUT_CONFIDENCE,
                        evidence: `Identical content posted in ${channels} channels by ${authors} account(s) within ${FANOUT_WINDOW_MS / 1000}s.`,
                    }),
                );
            }

            /* 3. CROSS-GUILD FANOUT -----------------------------------------
             * Free because the bot is one process across every managed guild.
             * Two guilds in ten minutes is a campaign operator working a list;
             * no ordinary user retypes the same 16+ characters into two of our
             * communities inside ten minutes. */
            const recentCrossGuild = sightings.filter(
                (sighting) => now - sighting.at <= CROSS_GUILD_WINDOW_MS,
            );
            const guilds = distinctCount(
                recentCrossGuild,
                (sighting) => sighting.guildId,
            );
            if (guilds >= CROSS_GUILD_MIN_GUILDS) {
                signals.push(
                    signal({
                        detector: DETECTOR,
                        category: "raid",
                        family: "spam:crossguild",
                        score: CROSS_GUILD_SCORE,
                        confidence: CROSS_GUILD_CONFIDENCE,
                        evidence: `Identical content seen in ${guilds} managed guilds within ${CROSS_GUILD_WINDOW_MS / 60_000} minutes.`,
                    }),
                );
            }

            /* 4. REPETITION -------------------------------------------------
             * Same author, same text. Copy-paste advertising rather than a
             * raid, hence "spam" and not "raid". */
            const repeats = sightings.filter(
                (sighting) =>
                    sighting.authorId === message.authorId &&
                    now - sighting.at <= REPEAT_WINDOW_MS,
            ).length;
            if (repeats >= REPEAT_MIN_COUNT) {
                signals.push(
                    signal({
                        detector: DETECTOR,
                        category: "spam",
                        family: "spam:repeat",
                        score: REPEAT_SCORE,
                        evidence: `Same content posted ${repeats}x by this author within ${REPEAT_WINDOW_MS / 60_000} minutes.`,
                    }),
                );
            }
        }

        /* 5. MASS MENTION ---------------------------------------------------
         * `mentionsEveryone` is already permission-checked upstream, so its
         * presence means the mention actually pinged the guild. */
        const distinctMentions = new Set(message.mentionedUserIds).size;
        if (distinctMentions > MENTION_LIMIT) {
            signals.push(
                signal({
                    detector: DETECTOR,
                    category: "spam",
                    family: "spam:mentions",
                    score: MENTION_SCORE,
                    evidence: `${distinctMentions} distinct users mentioned in one message.`,
                    spans: collectSpans(
                        message.content,
                        USER_MENTION_PATTERN,
                        MAX_MENTION_SPANS,
                    ),
                }),
            );
        }
        if (message.mentionsEveryone) {
            signals.push(
                signal({
                    detector: DETECTOR,
                    category: "spam",
                    family: "spam:mentions",
                    score: EVERYONE_SCORE,
                    evidence: "Message pinged @everyone/@here.",
                    spans: collectSpans(
                        message.content,
                        EVERYONE_PATTERN,
                        MAX_MENTION_SPANS,
                    ),
                }),
            );
        }

        /* 6. CAPS -----------------------------------------------------------
         * MODIFIER ONLY. Shouting is rude, not actionable, and plenty of real
         * users type in caps. At MODIFIER_CONFIDENCE this contributes 10, it
         * must never be sufficient on its own, and with the spam `log`
         * threshold at 35 it structurally cannot be. Measured on the ORIGINAL
         * content because normalization lowercases everything. */
        if (
            countLetters(message.content) >= CAPS_MIN_LETTERS &&
            uppercaseRatio(message.content) > CAPS_RATIO
        ) {
            signals.push(
                signal({
                    detector: DETECTOR,
                    category: "spam",
                    family: "spam:caps",
                    score: CAPS_SCORE,
                    confidence: MODIFIER_CONFIDENCE,
                    evidence: `${Math.round(uppercaseRatio(message.content) * 100)}% uppercase over ${countLetters(message.content)} letters.`,
                }),
            );
        }

        /* 7. EMOJI FLOOD ----------------------------------------------------
         * MODIFIER ONLY, same reasoning as signal 6. Emoji walls are a
         * decoration habit in gaming communities; on their own they mean
         * nothing, and they must never be sufficient to act. */
        const emojiCount = countEmoji(message.content);
        if (emojiCount > EMOJI_LIMIT) {
            signals.push(
                signal({
                    detector: DETECTOR,
                    category: "spam",
                    family: "spam:emoji",
                    score: EMOJI_SCORE,
                    confidence: MODIFIER_CONFIDENCE,
                    evidence: `${emojiCount} emoji in one message.`,
                }),
            );
        }

        return signals;
    },
};
