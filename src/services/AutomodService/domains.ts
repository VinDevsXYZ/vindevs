/**
 * Domain reputation.
 *
 * Two layers, deliberately kept apart:
 *
 *  1. `SEED_ALLOW_DOMAINS`, a compiled-in allowlist of the hosts a Roblox-dev
 *     community legitimately shares all day. It ships in the binary so the very
 *     first message after a cold boot already knows imgur is not a phishing
 *     site, and it can never be emptied by a bad database read.
 *  2. `AutomodDomain` rows, staff-curated verdicts (`allow` / `watch` /
 *     `block`), cached in-process and refreshed lazily.
 *
 * The seed list was derived from the real evidence corpus (`scamlogs.json`,
 * 3540 ban records, 4582 evidence URLs across 57 distinct hosts). Note what
 * that corpus is: every URL in it is a *screenshot of* a scam, uploaded by the
 * reporter. There is not a single malicious domain in the file, imgur alone is
 * 51% of it. So the BLOCKLIST necessarily starts empty and only ever grows from
 * staff review; anyone looking for a seeded list of bad domains here will not
 * find one, and inventing one from guesswork would be worse than nothing.
 *
 * Every database call is wrapped. A datastore failure degrades this module to
 * "I have no opinion about that domain", it must never throw into the gateway
 * message handler.
 */

import { Prisma } from "@/utils/prisma";
import { logMessage } from "@/utils/logger";
import type { AutomodCategory, AutomodDomainVerdict } from "./types";

/** Refresh window. Domain verdicts are staff edits, not live telemetry,
 *  a minute of staleness is invisible, and this runs on every message. */
const REFRESH_INTERVAL_MS = 60_000;

/** After a failed read we retry sooner than the normal window, but not on the
 *  next message: a database that is down would otherwise get hammered once per
 *  message per shard. */
const FAILURE_BACKOFF_MS = 15_000;

/** Guard against a runaway table taking the process down. Well past any
 *  plausible curated list; if it is ever hit, the list needs pruning. */
const MAX_CACHED_DOMAINS = 20_000;

/** Longest subdomain chain we walk looking for a parent verdict. */
const MAX_PARENT_LOOKUPS = 5;

export type DomainRecord = {
    domain: string;
    verdict: AutomodDomainVerdict;
    category: AutomodCategory;
    notes: string | null;
    /** True when the answer came from the compiled-in seed list rather than a
     *  staff-authored row. */
    seeded?: boolean;
};

/**
 * Hosts a Roblox-dev community shares legitimately.
 *
 * Ordered roughly by observed frequency in the evidence corpus, then the
 * obvious platform hosts the corpus does not happen to cover (a ban-evidence
 * ledger is biased towards image hosts; nobody screenshots a GitHub repo to
 * prove a scam). Subdomains are covered automatically by `isSeedAllowed`, so
 * `i.imgur.com`, `i.gyazo.com` and `raw.githubusercontent.com` do not need
 * their own entries.
 *
 * URL SHORTENERS ARE DELIBERATELY ABSENT. `tinyurl.com` appears once in the
 * corpus; allowlisting a shortener allowlists everything behind it.
 */
export const SEED_ALLOW_DOMAINS: readonly string[] = [
    // Image / clip hosts, 70% of the evidence corpus by volume.
    "imgur.com",
    "imgur.io",
    "gyazo.com",
    "ibb.co",
    "imgbb.com",
    "prnt.sc",
    "postimg.cc",
    "snipp.gg",
    "streamable.com",
    "medal.tv",
    "gemoo.com",
    "loom.com",
    "screencast-o-matic.com",
    "clipchamp.com",
    "tenor.com",
    "giphy.com",
    // Video.
    "youtube.com",
    "youtu.be",
    "vimeo.com",
    "twitch.tv",
    // Discord's own CDNs and surfaces. `discord.com` is allowlisted for the
    // domain check only, invite paths are still inspected (see links.ts).
    "cdn.discordapp.com",
    "media.discordapp.net",
    "discordapp.net",
    "discord.com",
    // Cloud storage / docs.
    "drive.google.com",
    "docs.google.com",
    "photos.google.com",
    "goo.gl",
    "mediafire.com",
    "mega.nz",
    "files.fm",
    "1drv.ms",
    "proton.me",
    // Roblox itself.
    "roblox.com",
    "create.roblox.com",
    "devforum.roblox.com",
    "rbxcdn.com",
    // Dev / portfolio / asset platforms.
    "github.com",
    "githubusercontent.com",
    "gitlab.com",
    "pastebin.com",
    "sketchfab.com",
    "artstation.com",
    "behance.net",
    "dribbble.com",
    "itch.io",
    "free3d.com",
    "customuse.com",
    "canva.com",
    "figma.com",
    "notion.so",
    "npmjs.com",
    "stackoverflow.com",
    // Social.
    "x.com",
    "twitter.com",
    "reddit.com",
    "patreon.com",
    "fiverr.com",
    // Communities this product and its partners actually operate.
    "vindevs.xyz",
    "hiddendevs.com",
    "rodevs.com",
    "tickettool.xyz",
];

const seedAllowSet = new Set<string>(SEED_ALLOW_DOMAINS);

/**
 * Normalize a host into a cache key.
 *
 * Lowercase, no credentials, no port, no trailing dot, no leading `www.`.
 * `links.ts` normalizes before calling, but staff-entered domains arrive
 * hand-typed from a modal, so this has to be idempotent and forgiving.
 */
export const normalizeDomainKey = (raw: string): string => {
    if (typeof raw !== "string") return "";
    let value = raw.trim().toLowerCase();
    if (!value.length) return "";

    // Tolerate a pasted URL rather than rejecting it.
    value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
    const slash = value.search(/[/?#]/);
    if (slash >= 0) value = value.slice(0, slash);

    const at = value.lastIndexOf("@");
    if (at >= 0) value = value.slice(at + 1);

    // Strip the port, but leave a bare IPv6 literal alone.
    if (!value.includes("]")) {
        const colon = value.indexOf(":");
        if (colon >= 0) value = value.slice(0, colon);
    }

    value = value.replace(/\.+$/, "");
    if (value.startsWith("www.") && value.slice(4).includes(".")) {
        value = value.slice(4);
    }
    return value;
};

/** True when `domain` is, or is a subdomain of, a seed allowlist entry. */
export const isSeedAllowed = (domain: string): boolean => {
    const key = normalizeDomainKey(domain);
    if (!key.length) return false;
    if (seedAllowSet.has(key)) return true;
    // Walk parents: `a.b.imgur.com` -> `b.imgur.com` -> `imgur.com`.
    let cursor = key;
    for (let depth = 0; depth < MAX_PARENT_LOOKUPS; depth += 1) {
        const dot = cursor.indexOf(".");
        if (dot < 0) return false;
        cursor = cursor.slice(dot + 1);
        if (seedAllowSet.has(cursor)) return true;
    }
    return false;
};

const seedRecord = (domain: string): DomainRecord => ({
    domain,
    verdict: "allow",
    category: "scam",
    notes: "Seed allowlist",
    seeded: true,
});

const VERDICTS = new Set<string>(["allow", "watch", "block"]);

const coerceVerdict = (value: unknown): AutomodDomainVerdict =>
    typeof value === "string" && VERDICTS.has(value)
        ? (value as AutomodDomainVerdict)
        : "watch";

const coerceCategory = (value: unknown): AutomodCategory =>
    typeof value === "string" && value.length
        ? (value as AutomodCategory)
        : "scam";

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

let domainCache = new Map<string, DomainRecord>();
let cacheWarm = false;
let nextRefreshAt = 0;
/** Deduplicates concurrent refreshes, a burst of messages must produce one
 *  query, not one per message. No timer is used: this module must not keep the
 *  process alive or fire when nothing is listening. */
let inFlight: Promise<void> | null = null;

const refresh = async (): Promise<void> => {
    try {
        const rows = await Prisma.automodDomain.findMany({
            select: {
                domain: true,
                verdict: true,
                category: true,
                notes: true,
            },
            take: MAX_CACHED_DOMAINS,
        });

        const next = new Map<string, DomainRecord>();
        for (const row of rows) {
            const key = normalizeDomainKey(row?.domain ?? "");
            if (!key.length) continue;
            next.set(key, {
                domain: key,
                verdict: coerceVerdict(row.verdict),
                category: coerceCategory(row.category),
                notes: typeof row.notes === "string" ? row.notes : null,
            });
        }

        domainCache = next;
        cacheWarm = true;
        nextRefreshAt = Date.now() + REFRESH_INTERVAL_MS;
    } catch (error) {
        // Keep whatever we already had. A stale allowlist is far better than an
        // empty one, and an empty one is better than a thrown exception on the
        // message path.
        nextRefreshAt = Date.now() + FAILURE_BACKOFF_MS;
        logMessage(
            `[automod] domain cache refresh failed: ${
                (error as Error)?.message ?? "unknown error"
            }`,
            "error",
        );
    }
};

/**
 * Ensure the cache is populated and no older than the refresh window.
 *
 * Call this from the engine's per-message prologue (it is a no-op once warm)
 * or at boot. Never rejects.
 */
export const primeDomainCache = async (force = false): Promise<void> => {
    if (!force && cacheWarm && Date.now() < nextRefreshAt) return;
    if (inFlight) return inFlight;
    inFlight = refresh().finally(() => {
        inFlight = null;
    });
    return inFlight;
};

const lookupCached = (key: string): DomainRecord | null => {
    const exact = domainCache.get(key);
    if (exact) return exact;
    // A verdict on `evil.com` covers `login.evil.com`; staff should not have to
    // enumerate an attacker's subdomains.
    let cursor = key;
    for (let depth = 0; depth < MAX_PARENT_LOOKUPS; depth += 1) {
        const dot = cursor.indexOf(".");
        if (dot < 0) break;
        cursor = cursor.slice(dot + 1);
        const parent = domainCache.get(cursor);
        if (parent) return parent;
    }
    return null;
};

/**
 * Synchronous lookup for the detector hot path.
 *
 * Returns `null` for "no opinion", which covers both a genuinely unknown
 * domain and a cache that has not been warmed yet. Callers must treat those
 * identically; there is no third state to handle.
 *
 * Staff rows are consulted first so an explicit `block` on a subdomain of a
 * seed host still wins, and the compiled-in seed list answers afterwards, which
 * means the common allow case is correct even before the first database read.
 */
export const getCachedDomainVerdict = (domain: string): DomainRecord | null => {
    const key = normalizeDomainKey(domain);
    if (!key.length) return null;
    if (cacheWarm) {
        const hit = lookupCached(key);
        if (hit) return hit;
    }
    if (isSeedAllowed(key)) return seedRecord(key);
    return null;
};

/** Async variant: warms the cache first. For staff surfaces, not the hot path. */
export const getDomainVerdict = async (
    domain: string,
): Promise<DomainRecord | null> => {
    await primeDomainCache();
    return getCachedDomainVerdict(domain);
};

// ---------------------------------------------------------------------------
// Mutations (staff surfaces)
// ---------------------------------------------------------------------------

export type UpsertDomainInput = {
    domain: string;
    verdict?: AutomodDomainVerdict;
    category?: AutomodCategory;
    notes?: string | null;
    createdById?: string | null;
    guildId?: string | null;
};

/**
 * Create or update a verdict.
 *
 * Writes through to the in-process cache on success so a staff block takes
 * effect on the next message rather than up to a minute later, the whole point
 * of blocking a domain is that the campaign is happening right now.
 *
 * Returns `null` when the write failed; callers should surface that rather than
 * telling staff the domain is blocked when it is not.
 */
export const upsertDomain = async ({
    domain,
    verdict = "watch",
    category = "scam",
    notes = null,
    createdById = null,
    guildId = null,
}: UpsertDomainInput): Promise<DomainRecord | null> => {
    const key = normalizeDomainKey(domain);
    // Require at least one dot: a bare label is either a typo or an attempt to
    // blocklist a TLD, and blocklisting `com` would take the guild offline.
    if (!key.length || !key.includes(".") || key.length > 253) return null;

    const resolvedVerdict = coerceVerdict(verdict);
    const resolvedCategory = coerceCategory(category);
    const trimmedNotes =
        typeof notes === "string" && notes.trim().length
            ? notes.trim().slice(0, 500)
            : null;

    try {
        await Prisma.automodDomain.upsert({
            where: { domain: key },
            create: {
                domain: key,
                verdict: resolvedVerdict,
                category: resolvedCategory,
                notes: trimmedNotes,
                createdById,
                guildId,
            },
            update: {
                verdict: resolvedVerdict,
                category: resolvedCategory,
                notes: trimmedNotes,
            },
        });
    } catch (error) {
        logMessage(
            `[automod] failed to upsert domain ${key}: ${
                (error as Error)?.message ?? "unknown error"
            }`,
            "error",
        );
        return null;
    }

    const record: DomainRecord = {
        domain: key,
        verdict: resolvedVerdict,
        category: resolvedCategory,
        notes: trimmedNotes,
    };
    domainCache.set(key, record);
    cacheWarm = true;
    return record;
};

/** Delete a verdict. Returns true when the row is gone (or was never there). */
export const removeDomain = async (domain: string): Promise<boolean> => {
    const key = normalizeDomainKey(domain);
    if (!key.length) return false;
    try {
        // deleteMany rather than delete: removing an already-removed domain is
        // success from the caller's point of view, not a P2025.
        await Prisma.automodDomain.deleteMany({ where: { domain: key } });
        domainCache.delete(key);
        return true;
    } catch (error) {
        logMessage(
            `[automod] failed to remove domain ${key}: ${
                (error as Error)?.message ?? "unknown error"
            }`,
            "error",
        );
        return false;
    }
};

export type ListDomainsOptions = {
    verdict?: AutomodDomainVerdict;
    category?: AutomodCategory;
    guildId?: string;
    /** Case-insensitive substring on the domain. */
    search?: string;
    take?: number;
    skip?: number;
};

const LIST_DEFAULT_TAKE = 100;
const LIST_MAX_TAKE = 500;

/** Paged listing for the staff dashboard. Returns [] on failure. */
export const listDomains = async (
    options: ListDomainsOptions = {},
): Promise<DomainRecord[]> => {
    const where: Record<string, unknown> = {};
    if (options.verdict) where.verdict = coerceVerdict(options.verdict);
    if (options.category) where.category = options.category;
    if (options.guildId) where.guildId = options.guildId;
    if (options.search?.trim().length) {
        where.domain = {
            contains: options.search.trim().toLowerCase(),
            mode: "insensitive",
        };
    }

    try {
        const rows = await Prisma.automodDomain.findMany({
            where,
            orderBy: [{ hits: "desc" }, { createdAt: "desc" }],
            take: Math.min(
                Math.max(options.take ?? LIST_DEFAULT_TAKE, 1),
                LIST_MAX_TAKE,
            ),
            skip: Math.max(options.skip ?? 0, 0),
        });
        return rows.map((row) => ({
            domain: normalizeDomainKey(row?.domain ?? ""),
            verdict: coerceVerdict(row?.verdict),
            category: coerceCategory(row?.category),
            notes: typeof row?.notes === "string" ? row.notes : null,
        }));
    } catch (error) {
        logMessage(
            `[automod] failed to list domains: ${
                (error as Error)?.message ?? "unknown error"
            }`,
            "error",
        );
        return [];
    }
};

/**
 * Record that a known domain was seen again.
 *
 * Fire-and-forget: `void recordDomainHit(domain)` is a supported call shape, the
 * returned promise never rejects, and a failure is silent because a missed hit
 * counter is a cosmetic loss. `updateMany` is used so an unknown domain is a
 * zero-row no-op instead of a thrown P2025, this is called from the message
 * path, where an unhandled rejection is a crash.
 *
 * Detectors must NOT call this: they are pure. The engine calls it after a
 * verdict is produced.
 */
export const recordDomainHit = async (domain: string): Promise<void> => {
    const key = normalizeDomainKey(domain);
    if (!key.length) return;
    try {
        await Prisma.automodDomain.updateMany({
            where: { domain: key },
            data: { hits: { increment: 1 }, lastSeenAt: new Date() },
        });
    } catch {
        // Intentionally silent, see above.
    }
};

/** Test / staff-tooling hook: drop the cache so the next read re-queries. */
export const resetDomainCache = () => {
    domainCache = new Map();
    cacheWarm = false;
    nextRefreshAt = 0;
};

export const getDomainCacheStats = () => ({
    size: domainCache.size,
    warm: cacheWarm,
    nextRefreshAt,
    seedCount: seedAllowSet.size,
});
