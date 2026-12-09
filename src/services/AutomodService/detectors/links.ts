/**
 * Link detector.
 *
 * Everything here is derived from the *text* of a URL, its host, its shape,
 * what it claims to be versus where it points, plus a staff-curated verdict
 * table. Nothing here fetches anything.
 *
 * WE NEVER RESOLVE AN ATTACKER-SUPPLIED URL. Not to expand a shortener, not to
 * read a title, not to check whether it 404s. Fetching would turn the bot into
 * an on-demand fetch oracle: it leaks our egress IP, it confirms to the
 * attacker that the payload landed in a monitored guild (a one-pixel image is
 * enough), and it hands them an SSRF probe pointed at whatever the bot host can
 * reach. A shortener posted by a two-hour-old account is already the signal;
 * following it adds risk, not information.
 *
 * The counterweight to all of this is that this is a Roblox-developer
 * marketplace. Members share imgur albums, YouTube devlogs, Google Docs specs
 * and GitHub repos constantly, and a false "phishing" flag on a portfolio link
 * costs more trust than a missed unknown domain. Hence: a large seed allowlist
 * that short-circuits everything, weak modifier scores for anything
 * circumstantial, and real weight only for the two things that are genuinely
 * unambiguous, a masked markdown link and a staff blocklist hit.
 */

import { promises as fs } from "fs";
import path from "path";
import {
    getCachedDomainVerdict,
    isSeedAllowed,
    normalizeDomainKey,
} from "../domains";
import { LEXICON_DIR } from "../lexicon";
import { boundedEditDistance } from "../patterns";
import type { AutomodCategory, DetectorSignal, LinkPolicy } from "../types";
import { signal, type Detector, type DetectorContext } from "./context";

// ---------------------------------------------------------------------------
// URL extraction
// ---------------------------------------------------------------------------

export type ExtractedUrl = {
    /** The substring as it appeared, trailing punctuation trimmed. */
    raw: string;
    /** Lowercased host: no scheme, credentials, port, trailing dot or `www.`. */
    host: string;
    /** eTLD+1 approximation. */
    domain: string;
    /** Lowercased path + query, no port. Empty string when there is none. */
    urlPath: string;
    /** Span in ORIGINAL message-content coordinates, or null for embed text. */
    span: [number, number] | null;
    /** Present when the URL came from `[label](href)`. */
    label?: string;
    source: "content" | "embed";
};

/**
 * Scheme, including the two common defangs (`hxxp://`, `hxxps://`) that people
 * use precisely because they expect naive filters to miss them.
 */
const SCHEME_PART = "(?:(?:h(?:tt|xx)ps?|ftp)://)";

/**
 * Optional `user:pass@`. Captured separately so we can reject `foo@bar.com`
 * (an email address) when no scheme was present.
 */
const USERINFO_PART = "(?:[^\\s/@:]{1,64}(?::[^\\s/@]{0,64})?@)";

/** A dot, or a defanged dot. `[.]` is the overwhelmingly common form. */
const DOT_PART =
    "(?:\\.|\\[\\.\\]|\\(\\.\\)|\\{\\.\\}|\\s?\\[dot\\]\\s?|\\s?\\(dot\\)\\s?)";

/** Non-ASCII is allowed so IDN hosts are at least *seen*, see the punycode
 *  note below for why we do not try to decode them. */
const LABEL_PART =
    "[a-z0-9\\u00a1-\\uffff](?:[a-z0-9\\u00a1-\\uffff_-]{0,61}[a-z0-9\\u00a1-\\uffff])?";
const TLD_PART = "[a-z]{2,24}";
/** A host that ends in a real-looking TLD. Required when there is no scheme,
 *  otherwise every sentence with a full stop in it would look like a URL. */
const HOST_DOTTED = `(?:${LABEL_PART}${DOT_PART})+${TLD_PART}`;
/** A host after an explicit scheme, where a single dotless label is legal
 *  (`https://x`, `http://localhost`). */
const HOST_LOOSE = `(?:${LABEL_PART}${DOT_PART})*${LABEL_PART}`;
/** Port + path + query. Bare IPv4/IPv6 literals deliberately do not match:
 *  requiring an alphabetic TLD is what keeps "version 1.2.3.4" out. */
const TAIL_PART = "(?::\\d{1,5})?(?:/[^\\s<>\"'`]*)?";

/**
 * Two branches, because the rules differ either side of a scheme.
 *
 * With a scheme the author has declared intent, so a dotless host and
 * `user:pass@` credentials are both accepted. Without one, a dotted host is
 * mandatory and credentials are not matched at all, which is what keeps
 * `bob@example.com` from being read as a link to example.com.
 *
 * The lookbehind stops us matching the tail of a longer token: an email local
 * part, a path segment, or the second half of a domain already matched.
 */
const CANDIDATE_SOURCE =
    `(?<![\\w@./-])(?:(${SCHEME_PART})(${USERINFO_PART})?(${HOST_LOOSE})` +
    `|(${HOST_DOTTED}))(${TAIL_PART})`;

/** Compiled once at module load: this runs on every message in every guild. */
const URL_CANDIDATE_RE = new RegExp(CANDIDATE_SOURCE, "giu");
/** Non-global twin, for parsing one candidate without disturbing the scanner's
 *  `lastIndex`. */
const URL_SINGLE_RE = new RegExp(CANDIDATE_SOURCE, "iu");

const MARKDOWN_LINK_RE = /\[([^\]\n]{1,300})\]\(\s*<?([^)\s>]{1,2000})>?\s*\)/g;

/** Trailing characters that are punctuation around a URL, not part of it. */
const TRAILING_JUNK_RE = /[.,;:!?'"`)\]}>*_~]+$/;

const DEFANG_RE = /\[\.\]|\(\.\)|\{\.\}|\s?\[dot\]\s?|\s?\(dot\)\s?/gi;

/**
 * Raw content is sliced before scanning. Discord caps messages at 4000
 * characters, so this only ever bites on synthesised input from the test bench,
 * where it stops a pathological string from costing real CPU.
 */
const MAX_SCAN_CHARS = 6000;

/** Hard ceiling inside `extractUrls`; the detector then scans at most
 *  MAX_SCANNED_URLS of them. */
const MAX_EXTRACTED_URLS = 32;

/** URLs scanned per message. A message with more than a dozen links is a spam
 *  problem, which is a different detector's job. */
const MAX_SCANNED_URLS = 12;

/**
 * Multi-part public suffixes.
 *
 * This is a hand-maintained approximation of the Public Suffix List, which is
 * NOT a dependency here, pulling in the real PSL means a multi-hundred-KB data
 * file plus a refresh story, for a gain that only shows up on hosts we would
 * treat as suspicious anyway. The entries that matter are the free hosting
 * suffixes (`pages.dev`, `workers.dev`, `vercel.app`, ...): without them,
 * `phish.pages.dev` and `legit.pages.dev` would collapse to the same
 * registrable domain and one staff blocklist entry would nuke the other.
 */
const MULTI_PART_SUFFIXES = new Set<string>([
    "co.uk",
    "org.uk",
    "ac.uk",
    "gov.uk",
    "me.uk",
    "com.br",
    "com.au",
    "net.au",
    "org.au",
    "co.jp",
    "ne.jp",
    "or.jp",
    "co.kr",
    "com.mx",
    "com.ar",
    "co.nz",
    "co.za",
    "co.in",
    "com.tr",
    "com.cn",
    "com.sg",
    "com.hk",
    // Free hosting / tunnelling suffixes, each customer gets a sibling label.
    "github.io",
    "gitlab.io",
    "pages.dev",
    "workers.dev",
    "vercel.app",
    "netlify.app",
    "firebaseapp.com",
    "web.app",
    "herokuapp.com",
    "glitch.me",
    "repl.co",
    "replit.dev",
    "ngrok.io",
    "ngrok.app",
    "ngrok-free.app",
    "trycloudflare.com",
    "loca.lt",
    "serveo.net",
    "onrender.com",
    "fly.dev",
    "surge.sh",
    "neocities.org",
    "blogspot.com",
    "wixsite.com",
    "weebly.com",
    "square.site",
    "myshopify.com",
    "itch.io",
    "s3.amazonaws.com",
]);

/** Undefang, lowercase, drop credentials/port/trailing dot/leading `www.`. */
const cleanHost = (raw: string): string =>
    normalizeDomainKey(raw.replace(DEFANG_RE, "."));

/**
 * eTLD+1 approximation. See MULTI_PART_SUFFIXES for why this is not the PSL.
 */
export const registrableDomain = (host: string): string => {
    const clean = cleanHost(host);
    if (!clean.length) return "";
    const labels = clean.split(".");
    if (labels.length <= 2) return clean;
    const lastTwo = labels.slice(-2).join(".");
    if (MULTI_PART_SUFFIXES.has(lastTwo)) {
        return labels.slice(-3).join(".");
    }
    return lastTwo;
};

type ParsedCandidate = {
    raw: string;
    host: string;
    domain: string;
    urlPath: string;
    /** Length of the matched text, for span arithmetic. */
    length: number;
};

const buildCandidate = (
    matched: string,
    hostPart: string,
    tailPart: string,
): ParsedCandidate | null => {
    // Trim punctuation that belongs to the sentence, not the URL.
    const trimmed = matched.replace(TRAILING_JUNK_RE, "");
    if (!trimmed.length) return null;

    const host = cleanHost(hostPart);
    if (!host.length) return null;
    const domain = registrableDomain(host);
    if (!domain.length) return null;

    const dropped = matched.length - trimmed.length;
    const tail = dropped > 0 ? tailPart.slice(0, Math.max(0, tailPart.length - dropped)) : tailPart;
    const urlPath = tail.replace(/^:\d{1,5}/, "").toLowerCase();

    return { raw: trimmed, host, domain, urlPath, length: trimmed.length };
};

/** Parse a single string (a markdown href, an embed url) into one candidate. */
const parseOne = (value: string): ParsedCandidate | null => {
    const match = URL_SINGLE_RE.exec(value.trim());
    if (!match) return null;
    const [whole, , , looseHost, dottedHost, tailPart = ""] = match;
    return buildCandidate(whole, looseHost ?? dottedHost ?? "", tailPart);
};

/**
 * Pull URL candidates out of arbitrary text.
 *
 * Markdown links are consumed first so the `[label](href)` pair stays together
 * and the label is not separately mistaken for a link of its own.
 */
export const extractUrls = (text: string): ExtractedUrl[] => {
    const results: ExtractedUrl[] = [];
    if (typeof text !== "string" || !text.length) return results;

    const source =
        text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text;
    const consumed: Array<[number, number]> = [];

    MARKDOWN_LINK_RE.lastIndex = 0;
    let md: RegExpExecArray | null;
    while ((md = MARKDOWN_LINK_RE.exec(source)) !== null) {
        const start = md.index;
        const end = start + md[0].length;
        consumed.push([start, end]);
        const parsed = parseOne(md[2] ?? "");
        if (parsed && results.length < MAX_EXTRACTED_URLS) {
            results.push({
                raw: parsed.raw,
                host: parsed.host,
                domain: parsed.domain,
                urlPath: parsed.urlPath,
                // The span covers the whole `[label](href)` construct: that is
                // what staff need highlighted, not just the href.
                span: [start, end],
                label: (md[1] ?? "").trim(),
                source: "content",
            });
        }
        if (results.length >= MAX_EXTRACTED_URLS) return results;
    }

    const insideMarkdown = (index: number) =>
        consumed.some(([start, end]) => index >= start && index < end);

    URL_CANDIDATE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = URL_CANDIDATE_RE.exec(source)) !== null) {
        if (match[0].length === 0) {
            URL_CANDIDATE_RE.lastIndex += 1;
            continue;
        }
        if (insideMarkdown(match.index)) continue;
        const [whole, , , looseHost, dottedHost, tailPart = ""] = match;
        const parsed = buildCandidate(
            whole,
            looseHost ?? dottedHost ?? "",
            tailPart,
        );
        if (!parsed) continue;
        results.push({
            raw: parsed.raw,
            host: parsed.host,
            domain: parsed.domain,
            urlPath: parsed.urlPath,
            span: [match.index, match.index + parsed.length],
            source: "content",
        });
        if (results.length >= MAX_EXTRACTED_URLS) break;
    }

    return results;
};

// ---------------------------------------------------------------------------
// Brand list
// ---------------------------------------------------------------------------

type BrandSet = {
    /** Bare brand names: "roblox", "discord", "steamcommunity". */
    names: Set<string>;
    /** Registrable brand domains: "roblox.com", "discord.com". */
    domains: Set<string>;
};

const BRANDS_FILE = path.join(LEXICON_DIR, "brands.json");

const EMPTY_BRANDS: BrandSet = { names: new Set(), domains: new Set() };

let brandCache: BrandSet | null = null;
let brandLoading: Promise<BrandSet> | null = null;

const addBrandEntry = (set: BrandSet, value: unknown) => {
    if (typeof value === "string") {
        const trimmed = value.trim().toLowerCase();
        if (!trimmed.length) return;
        if (trimmed.includes(".")) {
            const domain = registrableDomain(trimmed);
            if (!domain.length) return;
            set.domains.add(domain);
            const sld = domain.split(".")[0];
            if (sld) set.names.add(sld);
        } else {
            set.names.add(trimmed);
        }
        return;
    }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    for (const key of ["name", "brand", "term"]) {
        const raw = record[key];
        if (typeof raw === "string" && raw.trim().length) {
            set.names.add(raw.trim().toLowerCase());
        }
    }
    for (const key of ["domain", "domains", "hosts"]) {
        const raw = record[key];
        if (typeof raw === "string") addBrandEntry(set, raw);
        else if (Array.isArray(raw)) {
            for (const item of raw) addBrandEntry(set, item);
        }
    }
};

/**
 * Load `data/automod-lexicons/brands.json` once.
 *
 * The file is optional: with no brand list the lookalike checks simply do not
 * fire, which is the correct degradation, a missing data file must never turn
 * into an exception on the message path. The empty result is cached too, so a
 * missing file costs one `readFile` per process, not one per message.
 */
const loadBrands = async (): Promise<BrandSet> => {
    if (brandCache) return brandCache;
    if (brandLoading) return brandLoading;

    brandLoading = (async () => {
        const set: BrandSet = { names: new Set(), domains: new Set() };
        try {
            const parsed = JSON.parse(await fs.readFile(BRANDS_FILE, "utf-8"));
            const entries = Array.isArray(parsed)
                ? parsed
                : Array.isArray(parsed?.brands)
                  ? parsed.brands
                  : Array.isArray(parsed?.terms)
                    ? parsed.terms
                    : [];
            for (const entry of entries) addBrandEntry(set, entry);
        } catch {
            // Missing or malformed, fall through with an empty set.
        }
        brandCache = set;
        return set;
    })();

    try {
        return await brandLoading;
    } finally {
        brandLoading = null;
    }
};

/** Staff tooling hook: forget the brand list so the next scan re-reads it. */
export const reloadBrands = () => {
    brandCache = null;
};

// ---------------------------------------------------------------------------
// Static lists
// ---------------------------------------------------------------------------

/**
 * TLDs with an outsized share of throwaway abuse registrations (cheap or free,
 * weak or absent verification). This is a MODIFIER and must never be sufficient
 * on its own: real projects ship on `.xyz` and `.lol` every day, which is
 * exactly why the score is 15 and the category gate requires a second family.
 */
const HIGH_ABUSE_TLDS = new Set<string>([
    "top",
    "xyz",
    "online",
    "click",
    "icu",
    "cfd",
    "shop",
    "vip",
    "win",
    "bet",
    "casino",
    "monster",
    "rest",
    "sbs",
    "lol",
    "cc",
    "gq",
    "tk",
    "ml",
]);

/** Shorteners hide the destination, which is the entire point of using one. */
const SHORTENER_DOMAINS = new Set<string>([
    "bit.ly",
    "tinyurl.com",
    "cutt.ly",
    "t.co",
    "is.gd",
    "shorturl.at",
    "rb.gy",
    "rebrand.ly",
    "tiny.cc",
    "s.id",
]);

const INVITE_HOSTS = new Set<string>(["discord.gg", "dsc.gg", "invite.gg"]);
const INVITE_PATH_HOSTS = new Set<string>([
    "discord.com",
    "discordapp.com",
]);

// ---------------------------------------------------------------------------
// Scores
// ---------------------------------------------------------------------------

const SCORE_MASK = 75;
const SCORE_BLOCKLIST = 92;
const SCORE_WATCH = 25;
const SCORE_UNKNOWN = 8;
const SCORE_PUNYCODE = 30;
const SCORE_LOOKALIKE = 60;
const SCORE_BRAND_HOST = 70;
const SCORE_TLD = 15;
const SCORE_SHORTENER = 18;
const SCORE_INVITE = 45;
const SCORE_INVITE_PARTNERS = 25;
const SCORE_POLICY = 55;

/**
 * A blocklist hit must clear `DECISIVE_SCORE` (85) in scoring.ts *after*
 * confidence weighting, otherwise the two-family gate on phishing/scam would
 * hold it at "log", 92 x 0.95 = 87.4 clears it, 92 x 0.9 would not. Do not
 * lower this without re-reading `meetsFamilyGate`.
 */
const CONFIDENCE_BLOCKLIST = 0.95;
const CONFIDENCE_MASK = 0.95;
const CONFIDENCE_WATCH = 0.7;
/** An unknown domain is the weakest evidence in the system: most links anyone
 *  posts are to domains no human has ever reviewed. */
const CONFIDENCE_UNKNOWN = 0.45;
const CONFIDENCE_PUNYCODE = 0.8;
const CONFIDENCE_LOOKALIKE = 0.8;
const CONFIDENCE_BRAND_HOST = 0.85;
const CONFIDENCE_TLD = 0.5;
const CONFIDENCE_SHORTENER = 0.7;
const CONFIDENCE_INVITE = 0.9;
/** Policy is a rule the guild wrote down, not an inference. */
const CONFIDENCE_POLICY = 0.9;

/** Report channels: quoting a sketchy link to ask "is this a scam?" is the
 *  behaviour we want, so circumstantial evidence there is halved. */
const REPORT_CHANNEL_DAMPENING = 0.5;

const LOW_TRUST_ACCOUNT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const LOW_TRUST_TENURE_MS = 24 * 60 * 60 * 1000;

/** Brand names shorter than this produce noise under an edit distance of 2,
 *  at four characters, distance 2 reaches roughly half the dictionary. */
const MIN_BRAND_NAME_LEN = 5;
const LOOKALIKE_MAX_DISTANCE = 2;

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const DEFAULT_LINK_POLICY: LinkPolicy = {
    mode: "off",
    allowRoleIds: [],
    minAccountAgeDays: 7,
    minGuildTenureHours: 24,
    allowInvites: "off",
};

// ---------------------------------------------------------------------------
// Detector
// ---------------------------------------------------------------------------

const collectUrls = (ctx: DetectorContext): ExtractedUrl[] => {
    const urls = extractUrls(ctx.message.content ?? "");

    /**
     * Discord already resolved every link in the message and handed us the
     * unfurl for free. A casino landing page announces itself in its own
     * `<title>`, and the provider name is frequently the bare domain even when
     * the posted URL was a shortener. Reading it costs nothing and involves no
     * request of our own. (The *wording* of the title is the scam detector's
     * business; here we only mine it for hosts.)
     */
    for (const embed of ctx.message.embeds ?? []) {
        for (const field of [
            embed?.url,
            embed?.providerName,
            embed?.title,
            embed?.description,
        ]) {
            if (typeof field !== "string" || !field.length) continue;
            for (const found of extractUrls(field)) {
                urls.push({ ...found, span: null, source: "embed" });
            }
            if (urls.length >= MAX_EXTRACTED_URLS) break;
        }
    }

    // De-duplicate on domain+path so five copies of the same link are one scan.
    const seen = new Set<string>();
    const unique: ExtractedUrl[] = [];
    for (const url of urls) {
        const key = `${url.domain}${url.urlPath}`;
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(url);
        if (unique.length >= MAX_SCANNED_URLS) break;
    }
    return unique;
};

const isInvite = (url: ExtractedUrl): boolean =>
    INVITE_HOSTS.has(url.host) ||
    (INVITE_PATH_HOSTS.has(url.host) && url.urlPath.startsWith("/invite/"));

/**
 * Low trust = the shortener and policy gates apply.
 *
 * A null `guildTenureMs` means "unknown", not "new", an uncached member must
 * not be treated as a newcomer, or every restart would flag half the server.
 */
const isLowTrust = (ctx: DetectorContext): boolean => {
    const author = ctx.message.author;
    if (author.accountAgeMs < LOW_TRUST_ACCOUNT_AGE_MS) return true;
    if (
        author.guildTenureMs !== null &&
        author.guildTenureMs < LOW_TRUST_TENURE_MS
    ) {
        return true;
    }
    return author.priorFlagged;
};

type BrandHit = { brand: string; kind: "lookalike" | "host"; distance: number };

/**
 * Brand impersonation in the host itself.
 *
 * Two shapes, in priority order:
 *  - `host`:      the brand name appears as a non-registrable label
 *                 (`roblox.free-robux.top`) or as the SLD under a foreign TLD
 *                 (`roblox.top`). The brand is spelled correctly; the domain is
 *                 simply not the brand's.
 *  - `lookalike`: the registrable domain is a near-miss of a real brand domain
 *                 (`r0blox.com`, `discrod.com`) or its SLD is a near-miss of a
 *                 brand name (`r0blox.xyz`).
 *
 * At most one is emitted per URL, so a single trick cannot count twice.
 */
const matchBrand = (url: ExtractedUrl, brands: BrandSet): BrandHit | null => {
    if (!brands.names.size && !brands.domains.size) return null;
    if (brands.domains.has(url.domain)) return null;

    const labels = url.host.split(".");
    const sld = url.domain.split(".")[0] ?? "";

    // Brand name present but the domain is someone else's.
    for (const label of labels) {
        if (label.length < MIN_BRAND_NAME_LEN) continue;
        if (!brands.names.has(label)) continue;
        // `docs.google.com`, the brand label sits under the brand's own
        // domain, which is the legitimate case.
        if (brands.domains.has(url.domain)) return null;
        return { brand: label, kind: "host", distance: 0 };
    }

    for (const brand of brands.domains) {
        const distance = boundedEditDistance(
            url.domain,
            brand,
            LOOKALIKE_MAX_DISTANCE + 1,
        );
        if (distance >= 1 && distance <= LOOKALIKE_MAX_DISTANCE) {
            return { brand, kind: "lookalike", distance };
        }
    }

    if (sld.length >= MIN_BRAND_NAME_LEN) {
        for (const name of brands.names) {
            if (name.length < MIN_BRAND_NAME_LEN) continue;
            const distance = boundedEditDistance(
                sld,
                name,
                LOOKALIKE_MAX_DISTANCE + 1,
            );
            if (distance >= 1 && distance <= LOOKALIKE_MAX_DISTANCE) {
                return { brand: name, kind: "lookalike", distance };
            }
        }
    }

    return null;
};

/** Punycode, or a host that still carries raw non-ASCII.
 *
 *  We do NOT decode `xn--`. There is no punycode dependency here, and decoding
 *  would only hand us back the confusable string we would then have to fold,
 *  reopening the exact homograph problem the encoding made visible. The
 *  presence of the encoding on a host nobody has allowlisted is the signal. */
const hasDeceptiveEncoding = (host: string): boolean =>
    host.includes("xn--") || /[^\x00-\x7f]/.test(host);

export const linksDetector: Detector = {
    name: "links",
    run: async (ctx) => {
        const urls = collectUrls(ctx);
        if (!urls.length) return [];

        const signals: DetectorSignal[] = [];
        const brands = await loadBrands();
        const policy = ctx.config.linkPolicy ?? DEFAULT_LINK_POLICY;
        const lowTrust = isLowTrust(ctx);
        const soften = ctx.reportChannel ? REPORT_CHANNEL_DAMPENING : 1;

        /**
         * SPANS: these come from `ctx.message.content`, so they are already in
         * ORIGINAL-content coordinates. `ctx.toSourceSpans` maps *normalized*
         * coordinates back to the original and would corrupt them, do not add
         * it here. Embed-derived URLs have no span at all.
         */
        const spanOf = (url: ExtractedUrl): Array<[number, number]> | undefined =>
            url.span ? [url.span] : undefined;

        // --- 1. Masked markdown links -------------------------------------
        // `[roblox.com](https://r0blox-free.top)`. The label claims one
        // destination, the href is another. Cheap, and near-zero false
        // positive: the label has to parse as a domain all by itself.
        for (const url of urls) {
            if (!url.label) continue;
            const labelUrl = parseOne(url.label);
            // Require the label to be *entirely* a URL; "check out roblox.com
            // for this" is prose, not a disguise.
            if (!labelUrl || labelUrl.raw.length !== url.label.trim().length) {
                continue;
            }
            if (labelUrl.domain === url.domain) continue;
            // `[youtu.be/x](https://youtube.com/watch?v=x)` and friends: when
            // both ends are on the seed allowlist nobody is being deceived.
            if (isSeedAllowed(labelUrl.domain) && isSeedAllowed(url.domain)) {
                continue;
            }
            signals.push(
                signal({
                    detector: "links",
                    category: "phishing",
                    family: "links:mask",
                    score: SCORE_MASK,
                    confidence: CONFIDENCE_MASK,
                    evidence: `Link text claims ${labelUrl.domain} but points at ${url.domain}`,
                    spans: spanOf(url),
                    match: `${labelUrl.domain} -> ${url.domain}`,
                }),
            );
        }

        // --- 2. Per-URL passes --------------------------------------------
        const emittedFamilies = new Set<string>();
        const policySpans: Array<[number, number]> = [];
        const inviteSpans: Array<[number, number]> = [];
        let inviteHost: string | null = null;

        const once = (family: string, domain: string): boolean => {
            const key = `${family}|${domain}`;
            if (emittedFamilies.has(key)) return false;
            emittedFamilies.add(key);
            return true;
        };

        for (const url of urls) {
            // Invites are checked BEFORE the allowlist: `discord.com` is
            // allowlisted as a domain (it is where the app lives) but
            // `discord.com/invite/x` is still an advertisement.
            if (isInvite(url)) {
                if (policy.allowInvites !== "all" && !ctx.reportChannel) {
                    inviteHost ??= url.host;
                    if (url.span) inviteSpans.push(url.span);
                }
                continue;
            }

            const verdict = getCachedDomainVerdict(url.domain);
            if (verdict?.verdict === "allow" || isSeedAllowed(url.domain)) {
                // Allowlisted: suppress every remaining link signal for this
                // URL. Anything else would mean flagging imgur for its TLD.
                continue;
            }

            if (verdict?.verdict === "block") {
                if (once("links:blocklist", url.domain)) {
                    signals.push(
                        signal({
                            detector: "links",
                            // The row carries the category staff filed it
                            // under, so a blocked casino reads as "Scam" and a
                            // blocked credential harvester reads as "Phishing".
                            category: (verdict.category ??
                                "phishing") as AutomodCategory,
                            family: "links:blocklist",
                            score: SCORE_BLOCKLIST,
                            confidence: CONFIDENCE_BLOCKLIST,
                            evidence: verdict.notes
                                ? `Blocklisted domain ${url.domain} (${verdict.notes})`
                                : `Blocklisted domain ${url.domain}`,
                            spans: spanOf(url),
                            match: url.domain,
                        }),
                    );
                }
                // A blocklisted domain does not need corroboration from its own
                // TLD or spelling; stop here so the card stays readable.
                continue;
            }

            if (verdict?.verdict === "watch") {
                if (once("links:watch", url.domain)) {
                    signals.push(
                        signal({
                            detector: "links",
                            category: (verdict.category ??
                                "phishing") as AutomodCategory,
                            family: "links:watch",
                            score: SCORE_WATCH,
                            confidence: CONFIDENCE_WATCH * soften,
                            evidence: verdict.notes
                                ? `Watchlisted domain ${url.domain} (${verdict.notes})`
                                : `Watchlisted domain ${url.domain}`,
                            spans: spanOf(url),
                            match: url.domain,
                        }),
                    );
                }
            } else if (once("links:unknown", url.domain)) {
                signals.push(
                    signal({
                        detector: "links",
                        category: "phishing",
                        family: "links:unknown",
                        score: SCORE_UNKNOWN,
                        confidence: CONFIDENCE_UNKNOWN * soften,
                        evidence: `Unreviewed domain ${url.domain}`,
                        spans: spanOf(url),
                        match: url.domain,
                    }),
                );
            }

            if (
                hasDeceptiveEncoding(url.host) &&
                once("links:punycode", url.domain)
            ) {
                signals.push(
                    signal({
                        detector: "links",
                        category: "phishing",
                        family: "links:punycode",
                        score: SCORE_PUNYCODE,
                        confidence: CONFIDENCE_PUNYCODE,
                        evidence: `Host uses an internationalised/punycode label: ${url.host}`,
                        spans: spanOf(url),
                        match: url.host,
                    }),
                );
            }

            const brandHit = matchBrand(url, brands);
            if (brandHit && once("links:brand", url.domain)) {
                const isHostShape = brandHit.kind === "host";
                signals.push(
                    signal({
                        detector: "links",
                        category: "phishing",
                        family: isHostShape
                            ? "links:brandsub"
                            : "links:lookalike",
                        score: isHostShape
                            ? SCORE_BRAND_HOST
                            : SCORE_LOOKALIKE,
                        confidence: isHostShape
                            ? CONFIDENCE_BRAND_HOST
                            : CONFIDENCE_LOOKALIKE,
                        evidence: isHostShape
                            ? `Host borrows the "${brandHit.brand}" name but resolves to ${url.domain}`
                            : `Domain ${url.domain} is ${brandHit.distance} edit(s) from ${brandHit.brand}`,
                        spans: spanOf(url),
                        match: url.domain,
                    }),
                );
            }

            const tld = url.domain.split(".").pop() ?? "";
            if (HIGH_ABUSE_TLDS.has(tld) && once("links:tld", url.domain)) {
                signals.push(
                    signal({
                        detector: "links",
                        category: "phishing",
                        family: "links:tld",
                        score: SCORE_TLD,
                        confidence: CONFIDENCE_TLD * soften,
                        evidence: `High-abuse TLD .${tld}`,
                        spans: spanOf(url),
                        match: url.domain,
                    }),
                );
            }

            // Shorteners only count against low-trust authors. Established
            // members post `bit.ly` and `t.co` links every day; flagging those
            // would bury staff in noise for no gain.
            if (
                SHORTENER_DOMAINS.has(url.domain) &&
                lowTrust &&
                once("links:shortener", url.domain)
            ) {
                signals.push(
                    signal({
                        detector: "links",
                        category: "phishing",
                        family: "links:shortener",
                        score: SCORE_SHORTENER,
                        confidence: CONFIDENCE_SHORTENER * soften,
                        evidence: `Shortened link (${url.domain}) from a low-trust account`,
                        spans: spanOf(url),
                        match: url.domain,
                    }),
                );
            }

            if (url.span) policySpans.push(url.span);
        }

        // --- 3. Invites ----------------------------------------------------
        if (inviteHost) {
            signals.push(
                signal({
                    detector: "links",
                    category: "advertising",
                    family: "links:invite",
                    score:
                        policy.allowInvites === "partners"
                            ? SCORE_INVITE_PARTNERS
                            : SCORE_INVITE,
                    confidence: CONFIDENCE_INVITE,
                    evidence:
                        policy.allowInvites === "partners"
                            ? "Discord invite posted (guild allows partner invites, needs a human to confirm)"
                            : "Discord invite posted",
                    spans: inviteSpans.length ? inviteSpans : undefined,
                    match: inviteHost,
                }),
            );
        }

        // --- 4. Link policy ------------------------------------------------
        // The generalised replacement for the old MessageFilter "Level 5+ to
        // post links" rule: instead of one hardcoded level, a guild picks who
        // is trusted (roles) and how long a newcomer waits.
        if (policySpans.length && policy.mode !== "off" && !ctx.reportChannel) {
            const roleIds = ctx.message.author.roleIds ?? [];
            const hasAllowRole = (policy.allowRoleIds ?? []).some((id) =>
                roleIds.includes(id),
            );
            if (!hasAllowRole) {
                const author = ctx.message.author;
                const tooNew =
                    author.accountAgeMs <
                    (policy.minAccountAgeDays ?? 0) * DAY_MS;
                const tooFresh =
                    author.guildTenureMs !== null &&
                    author.guildTenureMs <
                        (policy.minGuildTenureHours ?? 0) * HOUR_MS;
                if (policy.mode === "all" || tooNew || tooFresh) {
                    signals.push(
                        signal({
                            detector: "links",
                            category: "advertising",
                            family: "links:policy",
                            score: SCORE_POLICY,
                            confidence: CONFIDENCE_POLICY,
                            evidence:
                                policy.mode === "all"
                                    ? "External link posted by a member without a link-allowed role"
                                    : "External link posted by a member below the guild's account-age / tenure requirement",
                            spans: policySpans,
                        }),
                    );
                }
            }
        }

        return signals;
    },
};
