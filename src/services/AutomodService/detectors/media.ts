/**
 * Attachment inspection, metadata only.
 *
 * Nothing here downloads a file or looks at a single pixel. Everything is
 * derived from what Discord already handed us: filename, size, dimensions,
 * content type, spoiler flag. That constraint is the whole design: it keeps the
 * detector on the synchronous hot path, and it means the strongest thing we can
 * honestly say about an image is "this is suspicious", never "this is porn".
 * Actual NSFW image classification requires the vision layer (config.ai.
 * visionEnabled); see signal 2 for exactly how weak the metadata substitute is.
 *
 * The one thing metadata IS decisive about is identity: the same file appearing
 * in many channels at once. That is signal 1, and it is the media half of the
 * campaign-fanout signal in spam.ts, the two share the `raid` category on
 * purpose, so an image campaign and a text campaign corroborate each other.
 */

import crypto from "node:crypto";
import type { AutomodAttachment, AutomodMessageInput, DetectorSignal } from "../types";
import { signal, type Detector } from "./context";

const DETECTOR = "media";

/* -------------------------------------------------------------------------- */
/* Thresholds                                                                  */
/* -------------------------------------------------------------------------- */

/** Wider than the text fanout window (60s): image campaigns drip slower
 *  because uploading costs more than pasting. */
const FANOUT_WINDOW_MS = 15 * 60_000;
const FANOUT_MIN_CHANNELS = 3;
const FANOUT_MIN_GUILDS = 2;
const FANOUT_SCORE = 75;
/** Not 1.0: a popular meme genuinely does get re-uploaded byte-identically.
 *  At 0.85 this stays below the scorer's DECISIVE_SCORE (85), so it needs a
 *  second `raid` family before it can act, which is the correct bar. */
const FANOUT_CONFIDENCE = 0.85;

/** Low-trust windows. A week of account age and a day in the guild is roughly
 *  where throwaway accounts stop being the dominant explanation. */
const NEW_ACCOUNT_MS = 7 * 24 * 60 * 60_000;
const NEW_MEMBER_MS = 24 * 60 * 60_000;

const UNTRUSTED_IMAGE_SCORE = 30;
const UNTRUSTED_IMAGE_CONFIDENCE = 0.4;

const NSFW_FILENAME_SCORE = 45;
const CAMPAIGN_ASSET_SCORE = 30;

const EXECUTABLE_SCORE = 70;
const DOUBLE_EXTENSION_SCORE = 90;
/** `.js` is listed as dangerous, and in most communities it is. In a Roblox /
 *  web developer marketplace it is also a file people legitimately trade, so a
 *  bare `.js` upload runs at reduced confidence: 70 x 0.45 = 31, which lands
 *  above the phishing `log` threshold (25) and below `flag` (40). It gets
 *  recorded for staff, it does not get acted on. A `.png.js` double extension
 *  is a different animal and keeps full confidence. */
const DEV_TOLERATED_CONFIDENCE = 0.45;
const DEV_TOLERATED_EXTENSIONS = new Set(["js", "jar"]);

const SCREENSHOT_SCORE = 10;
/** Its numeric contribution is ~5 by design. The value of this signal is that
 *  it is a distinct signal *family*, which is what the scorer's corroboration
 *  gate for `scam` actually counts. */
const SCREENSHOT_CONFIDENCE = 0.5;

/** Phone screenshots: 9:19.5 (iPhone) through 9:16 (most Android). */
const SCREENSHOT_MIN_RATIO = 0.42;
const SCREENSHOT_MAX_RATIO = 0.56;
/** Below this the image is a thumbnail or a crop, not a full screen capture. */
const SCREENSHOT_MIN_HEIGHT = 1200;

/** Report channels exist so users can paste a scam and ask about it. Quoting
 *  evidence must not be treated as committing the offence. */
const REPORT_CHANNEL_CONFIDENCE = 0.4;
/** Deal rooms are where "payout proof" screenshots legitimately live. This is
 *  the false positive the product cannot afford, so it is damped hardest. */
const COMMERCE_CHANNEL_CONFIDENCE = 0.3;

/* -------------------------------------------------------------------------- */
/* Fingerprint tracker                                                         */
/* -------------------------------------------------------------------------- */

type AttachmentSighting = {
    guildId: string;
    channelId: string;
    at: number;
};

const fingerprintSightings = new Map<string, AttachmentSighting[]>();

/** Attachments are far rarer than messages, so a smaller cap still covers a
 *  busy multi-guild window. Same bounded-on-write discipline as spam.ts. */
const MAX_TRACKED_FINGERPRINTS = 10_000;
const MAX_SIGHTINGS_PER_FINGERPRINT = 64;
const SWEEP_INTERVAL_MS = 60_000;

let lastSweepAt = 0;

/** delete+set moves the key to the end of insertion order, making the Map an
 *  LRU so eviction can take from the front. */
const touch = (key: string, value: AttachmentSighting[]) => {
    fingerprintSightings.delete(key);
    fingerprintSightings.set(key, value);
};

/** Deleting during Map iteration is well-defined and skips nothing. */
const evictOldest = () => {
    if (fingerprintSightings.size <= MAX_TRACKED_FINGERPRINTS) return;
    let excess = fingerprintSightings.size - MAX_TRACKED_FINGERPRINTS;
    for (const key of fingerprintSightings.keys()) {
        fingerprintSightings.delete(key);
        excess -= 1;
        if (excess <= 0) break;
    }
};

const sweep = (now: number) => {
    if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
    lastSweepAt = now;
    for (const [key, sightings] of fingerprintSightings) {
        const last = sightings[sightings.length - 1]?.at ?? 0;
        if (now - last > FANOUT_WINDOW_MS) fingerprintSightings.delete(key);
    }
};

/**
 * Identify a file without downloading it.
 *
 * name|size|width|height|contentType is the most identity we can get for free.
 * Its limitation is worth stating plainly: a campaign that randomises filenames
 * per upload breaks this, because the name is in the hash. Dropping the name
 * would fix that and introduce false collisions between unrelated small files,
 * which is the worse trade, a wrong fanout hit is a raid-category signal.
 * Content hashing the bytes is the real fix and belongs in the async layer.
 */
export const attachmentFingerprint = (a: AutomodAttachment): string =>
    crypto
        .createHash("sha256")
        .update(
            [
                a.name ?? "",
                a.size,
                a.width ?? 0,
                a.height ?? 0,
                a.contentType ?? "",
            ].join("|"),
        )
        .digest("hex");

export type MediaObservation = {
    message: AutomodMessageInput;
    /** Injected clock so the staff test bench replays deterministically. */
    now?: number;
};

/**
 * Record a message's attachments. The engine calls this once per message,
 * BEFORE running detectors, so the current upload counts toward its own fanout.
 */
export const recordAttachmentsForMedia = (input: MediaObservation) => {
    const { message } = input;
    const now = input.now ?? Date.now();

    // An edit re-enters the pipeline with the same attachments; recording them
    // again would manufacture fanout out of one upload.
    if (message.isEdit || !message.attachments.length) return;

    sweep(now);

    // De-duplicate within the message: ten copies of one file in one post is a
    // different (and much weaker) problem than one file in ten channels.
    const seen = new Set<string>();
    for (const attachment of message.attachments) {
        const fingerprint = attachmentFingerprint(attachment);
        if (seen.has(fingerprint)) continue;
        seen.add(fingerprint);

        const sightings = (fingerprintSightings.get(fingerprint) ?? []).filter(
            (sighting) => now - sighting.at <= FANOUT_WINDOW_MS,
        );
        sightings.push({
            guildId: message.guildId,
            channelId: message.channelId,
            at: now,
        });
        if (sightings.length > MAX_SIGHTINGS_PER_FINGERPRINT) {
            sightings.splice(
                0,
                sightings.length - MAX_SIGHTINGS_PER_FINGERPRINT,
            );
        }
        touch(fingerprint, sightings);
    }

    evictOldest();
};

/** Wipe tracked state. For tests and for the staff test bench, which would
 *  otherwise poison live counters by replaying the same upload. */
export const resetMediaState = () => {
    fingerprintSightings.clear();
    lastSweepAt = 0;
};

/* -------------------------------------------------------------------------- */
/* Filename patterns, compiled once, at module load                           */
/* -------------------------------------------------------------------------- */

const EXPLICIT_FILENAME_PATTERN = /(porn|xxx|nsfw|nude|onlyfans|hentai)/;
/**
 * Campaign asset naming. Scam operators reuse an asset kit, and the kit is
 * named the way a kit is named: promo1.png, bonus.jpg, payout_2.png. The image
 * extension is required precisely so this cannot fire on `refund-policy.pdf` or
 * a `payout.csv` export, which are ordinary artefacts in a marketplace app.
 */
const CAMPAIGN_ASSET_PATTERN =
    /(promo|bonus|proof|payout|winner|giveaway)[-_]?\d*\.(png|jpe?g|webp)$/;

const DANGEROUS_EXTENSIONS = new Set([
    "exe",
    "scr",
    "bat",
    "cmd",
    "com",
    "jar",
    "vbs",
    "js",
    "msi",
    "apk",
    "lnk",
    "iso",
]);

/** Extensions a dropper hides behind. `rbxl`/`rbxm` are here because this is a
 *  Roblox community and "here's the place file" is the natural pretext. */
const DECOY_EXTENSIONS = new Set([
    "png",
    "jpg",
    "jpeg",
    "gif",
    "webp",
    "mp4",
    "mov",
    "pdf",
    "txt",
    "doc",
    "docx",
    "zip",
    "rar",
    "json",
    "lua",
    "rbxl",
    "rbxm",
]);

/** Everything after the base name, lowercased: "Foo.PNG.exe" -> ["png","exe"]. */
const extensionsOf = (name: string): string[] => {
    const base = name.trim().toLowerCase().split(/[\\/]/).pop() ?? "";
    const parts = base.split(".");
    return parts.slice(1).filter(Boolean);
};

const isImage = (a: AutomodAttachment): boolean =>
    (a.contentType ?? "").startsWith("image/") ||
    (a.width !== null && a.height !== null);

/**
 * Portrait, tall, phone-shaped.
 *
 * The owner's canonical scam example was exactly this: a phone screenshot of a
 * celebrity next to a fake "Withdrawal Success!" popup. Shape alone says
 * nothing, half the images posted anywhere are phone screenshots, so this is
 * only ever a small modifier, and only when the author is low trust.
 */
export const isPhoneScreenshot = (a: AutomodAttachment): boolean => {
    if (a.width === null || a.height === null) return false;
    if (a.height < SCREENSHOT_MIN_HEIGHT) return false;
    const ratio = a.width / a.height;
    return ratio >= SCREENSHOT_MIN_RATIO && ratio <= SCREENSHOT_MAX_RATIO;
};

const distinctCount = (
    sightings: AttachmentSighting[],
    pick: (sighting: AttachmentSighting) => string,
): number => {
    const seen = new Set<string>();
    for (const sighting of sightings) seen.add(pick(sighting));
    return seen.size;
};

/* -------------------------------------------------------------------------- */
/* Detector                                                                    */
/* -------------------------------------------------------------------------- */

export const mediaDetector: Detector = {
    name: DETECTOR,
    run: (ctx) => {
        const signals: DetectorSignal[] = [];
        const { message } = ctx;
        if (!message.attachments.length) return signals;

        const now = ctx.now;
        const { author } = message;

        /**
         * Low trust = new account, new member, or already in the scamlog.
         * A null `guildTenureMs` means "unknown", not "new", an uncached
         * member is usually a long-standing one, and treating unknown as new
         * would make this fire on half the guild after a restart.
         */
        const lowTrust =
            author.accountAgeMs < NEW_ACCOUNT_MS ||
            (author.guildTenureMs !== null &&
                author.guildTenureMs < NEW_MEMBER_MS) ||
            author.priorFlagged;

        const seen = new Set<string>();

        for (const attachment of message.attachments) {
            const fingerprint = attachmentFingerprint(attachment);
            const name = (attachment.name ?? "").toLowerCase();

            /* 1. ATTACHMENT FANOUT --------------------------------------
             * The same file, in many places, in a quarter of an hour. Like
             * its text counterpart in spam.ts this reads no content at all,
             * so a redesigned scam graphic does not evade it, only a
             * re-encoded one does. */
            if (!seen.has(fingerprint)) {
                seen.add(fingerprint);
                const sightings = (
                    fingerprintSightings.get(fingerprint) ?? []
                ).filter((sighting) => now - sighting.at <= FANOUT_WINDOW_MS);
                const channels = distinctCount(
                    sightings,
                    (sighting) => sighting.channelId,
                );
                const guilds = distinctCount(
                    sightings,
                    (sighting) => sighting.guildId,
                );
                if (
                    channels >= FANOUT_MIN_CHANNELS ||
                    guilds >= FANOUT_MIN_GUILDS
                ) {
                    signals.push(
                        signal({
                            detector: DETECTOR,
                            category: "raid",
                            family: "media:fanout",
                            score: FANOUT_SCORE,
                            confidence: FANOUT_CONFIDENCE,
                            evidence: `Identical attachment seen in ${channels} channel(s) across ${guilds} guild(s) within ${FANOUT_WINDOW_MS / 60_000} minutes.`,
                            match: attachment.name ?? fingerprint.slice(0, 12),
                        }),
                    );
                }
            }

            /* 2. NSFW SUSPICION -----------------------------------------
             * WITHOUT A VISION MODEL THIS IS A SUSPICION, NOT A DETECTION.
             * All it actually knows is: an image, not spoilered, in a
             * channel not marked NSFW, from someone with no history here.
             * That describes a brand new member posting their avatar as
             * often as it describes anything bad.
             *
             * The numbers encode that honesty. 30 x 0.4 = 12, and the
             * nsfw_media `log` threshold is 25, so on its own this signal
             * does not even produce a log line, let alone a deletion, at
             * default thresholds. It exists to corroborate a filename hit or
             * a vision result, never to stand alone. Real NSFW image
             * detection requires the vision layer; do not raise these
             * numbers to compensate for the vision layer being off. */
            if (
                isImage(attachment) &&
                !attachment.spoiler &&
                !message.channelNsfw &&
                lowTrust
            ) {
                signals.push(
                    signal({
                        detector: DETECTOR,
                        category: "nsfw_media",
                        family: "media:untrusted",
                        score: UNTRUSTED_IMAGE_SCORE,
                        confidence: UNTRUSTED_IMAGE_CONFIDENCE,
                        evidence:
                            "Unspoilered image in a non-NSFW channel from a low-trust author (no vision check available).",
                    }),
                );
            }

            /* 3. FILENAME TOKENS ---------------------------------------- */
            if (name) {
                const explicit = EXPLICIT_FILENAME_PATTERN.exec(name);
                if (explicit) {
                    signals.push(
                        signal({
                            detector: DETECTOR,
                            category: "nsfw_media",
                            family: "media:filename",
                            score: NSFW_FILENAME_SCORE,
                            // Someone reporting an image names it what it is.
                            confidence: ctx.reportChannel
                                ? REPORT_CHANNEL_CONFIDENCE
                                : 1,
                            evidence: `Attachment filename contains an explicit-content token ("${explicit[1]}").`,
                            match: attachment.name ?? undefined,
                        }),
                    );
                }

                if (CAMPAIGN_ASSET_PATTERN.test(name)) {
                    // "proof.png" and "payout.png" are what an honest developer
                    // names the screenshot they post to a deal room. Commerce
                    // channels damp this hardest; a false scam accusation
                    // against a paying client costs more than a missed promo.
                    const confidence = ctx.commerceChannel
                        ? COMMERCE_CHANNEL_CONFIDENCE
                        : ctx.reportChannel
                          ? REPORT_CHANNEL_CONFIDENCE
                          : 1;
                    signals.push(
                        signal({
                            detector: DETECTOR,
                            category: "scam",
                            family: "media:campaignasset",
                            score: CAMPAIGN_ASSET_SCORE,
                            confidence,
                            evidence:
                                "Attachment is named like a promo/payout campaign asset.",
                            match: attachment.name ?? undefined,
                        }),
                    );
                }

                /* 4. EXECUTABLE / ARCHIVE ------------------------------- */
                const extensions = extensionsOf(name);
                const last = extensions[extensions.length - 1];
                const previous = extensions[extensions.length - 2];
                if (last && DANGEROUS_EXTENSIONS.has(last)) {
                    // A double extension is never a mistake. Nobody names a
                    // real file "invoice.pdf.exe", the decoy extension exists
                    // solely because Windows hides the real one.
                    const doubled = Boolean(
                        previous && DECOY_EXTENSIONS.has(previous),
                    );
                    signals.push(
                        signal({
                            detector: DETECTOR,
                            category: "phishing",
                            family: "media:executable",
                            score: doubled
                                ? DOUBLE_EXTENSION_SCORE
                                : EXECUTABLE_SCORE,
                            confidence:
                                !doubled && DEV_TOLERATED_EXTENSIONS.has(last)
                                    ? DEV_TOLERATED_CONFIDENCE
                                    : 1,
                            evidence: doubled
                                ? `Attachment uses a disguised double extension (.${previous}.${last}).`
                                : `Attachment is an executable/archive type (.${last}).`,
                            match: attachment.name ?? undefined,
                        }),
                    );
                }
            }

            /* 5. SCREENSHOT SHAPE ---------------------------------------
             * A +10 nudge, and only for low-trust authors. Suppressed in deal
             * rooms and report channels, where phone screenshots of payments
             * are exactly what people are supposed to be posting. Its real job
             * is to be the extra signal family that lets a genuine celebrity-
             * gambling post clear the scam corroboration gate. */
            if (
                lowTrust &&
                !ctx.commerceChannel &&
                !ctx.reportChannel &&
                isPhoneScreenshot(attachment)
            ) {
                signals.push(
                    signal({
                        detector: DETECTOR,
                        category: "scam",
                        family: "media:screenshot",
                        score: SCREENSHOT_SCORE,
                        confidence: SCREENSHOT_CONFIDENCE,
                        evidence: `Phone-shaped screenshot (${attachment.width}x${attachment.height}) from a low-trust author.`,
                    }),
                );
            }
        }

        return signals;
    },
};
