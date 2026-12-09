// Partner registry and referral attribution.
//
// Studios and communities send their audience to VinDevs. This module owns the
// registry, the public /partners/<slug> data, and the cookie-backed
// attribution that survives a visitor leaving and coming back.
//
// ACTIVATION RULE: `active` is not an "is the copy finished" flag. Flipping it
// to true publishes /partners/<slug> asserting that a referral relationship
// exists and discloses the share terms written beside it. Activate only once
// those terms are actually agreed.

import type { Request, Response } from "express";
import { serialize as serializeCookie } from "cookie";

import { recordGrowthEvent } from "@/community/telemetry";

export type PartnerKind = "studio" | "community" | "creator";

/**
 * Referral terms for one partner. `sharePercentOfManagedFee` is a share of the
 * VinDevs managed project fee, never a share of the developer's payout and
 * never an addition to the buyer's price.
 */
export type PartnerRevenueShare = {
    /** Share of the managed project fee, in percent. `null` = no share agreed. */
    sharePercentOfManagedFee: number | null;
    /** Internal: what makes a referred project count. Shown to staff only. */
    qualifies: string;
    /** Internal: when the share is settled. Shown to staff only. */
    settlement: string;
    /** Buyer-facing disclosure. Rendered on the public landing page. */
    disclosure: string;
};

export type Partner = {
    /** Stable attribution key. Never rename: it is stored on ProjectBrief rows. */
    key: string;
    /** Public URL segment, /partners/<slug>. */
    slug: string;
    name: string;
    kind: PartnerKind;
    /** false takes the public page down without losing stored attribution. */
    active: boolean;
    eyebrow: string;
    headline: string;
    /** One paragraph of landing copy. Plain, no claims the partner has not made. */
    intro: string;
    /** Why this audience in particular ends up here. */
    contextLine: string;
    /** Who on the partner's side this offer is aimed at. */
    audience: string[];
    revenueShare: PartnerRevenueShare;
};

/**
 * The registry.
 *
 * Copy rule for every entry: describe what VinDevs does for the partner's
 * audience. Do not put words in the partner's mouth, do not imply an
 * endorsement, and do not print a statistic that is not measured.
 *
 * ACTIVATION RULE (rule 3 at the top of this file, restated because it is the
 * one that is easy to get wrong): `active` is not a "is the copy finished"
 * flag. Flipping it to true publishes /partners/<slug> asserting that a
 * referral relationship exists and discloses the share terms written below it.
 * A partner is activated ONLY once those terms have actually been agreed with
 * that studio or community, not when the entry is drafted. Every entry below
 * ships inactive until then; the pages, cookie, attribution and reporting all
 * keep working, they simply are not public.
 */
export const PARTNERS: Partner[] = [
    {
        key: "vuukstudios",
        slug: "vuukstudios",
        name: "VuukStudios",
        kind: "studio",
        // Inactive until the referral terms below are actually agreed with this
        // studio. Flipping this to true publishes /partners/vuukstudios, puts
        // the studio on the homepage, and discloses the revenue share.
        active: false,
        eyebrow: "Referred by VuukStudios",
        headline: "Put a vetted team on the milestone you cannot staff.",
        intro: "You arrived from VuukStudios. This is the same VinDevs managed offer as everywhere else on the site: describe the outcome you need, and a person scopes it into a plan with a named team, milestones, and a price before anything is charged.",
        contextLine:
            "Studios come here when a milestone needs capacity that is not worth a permanent hire.",
        audience: [
            "Studios with a live experience and a milestone that needs more hands than the team has.",
            "Projects that need one discipline covered well: systems, UI, art, animation, or backend.",
            "Work that has to be scoped honestly before anyone commits a budget.",
        ],
        revenueShare: {
            sharePercentOfManagedFee: 20,
            qualifies:
                "A brief attributed to this partner that becomes a funded protected project.",
            settlement:
                "Settled after the protection window closes on the funded project.",
            disclosure:
                "VinDevs pays VuukStudios a referral share out of the VinDevs managed project fee. It does not change your price and it does not change who is put on your project.",
        },
    },
    {
        key: "smartydevs",
        slug: "smartydevs",
        name: "SmartyDevs",
        kind: "community",
        // Inactive until the referral terms below are actually agreed with this
        // community. See the note on the entry above.
        active: false,
        eyebrow: "Referred by SmartyDevs",
        headline: "Scope the work first. Fund it only once you agree the plan.",
        intro: "You arrived from SmartyDevs. Tell VinDevs what needs to exist and a person reads it, scopes it, and replies with a team plan. There is no account required to send a brief, and nothing is charged until you have approved a written proposal.",
        contextLine:
            "Most briefs from this community are a specific feature or a rescue on work already in progress.",
        audience: [
            "Creators with a funded concept who need a team that can scope it before writing code.",
            "Teams inheriting an unfinished codebase that needs an honest assessment.",
            "Anyone who has been burned paying up front and wants funds held until delivery is approved.",
        ],
        revenueShare: {
            sharePercentOfManagedFee: 20,
            qualifies:
                "A brief attributed to this partner that becomes a funded protected project.",
            settlement:
                "Settled after the protection window closes on the funded project.",
            disclosure:
                "VinDevs pays SmartyDevs a referral share out of the VinDevs managed project fee. It does not change your price and it does not change who is put on your project.",
        },
    },
];

/** Attribution cookie. Read on later requests so a partner click still counts
 *  when the buyer returns to send the brief. */
export const PARTNER_COOKIE = "vd_partner";

/** 30 days. Long enough for a considered purchase, short enough to stay honest. */
export const PARTNER_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** Growth action recorded when a partner landing page is served. */
export const PARTNER_VISIT_ACTION = "partner_visit";

/** Where a partner landing-page CTA sends the visitor. One destination,
 *  always. VinDevs no longer runs managed projects, so a partner's audience
 *  lands in the marketplace and hires directly. */
export const PARTNER_LANDING_PATH = "/marketplace";

const clampParam = (value: unknown, max = 80): string => {
    if (Array.isArray(value)) return clampParam(value[0], max);
    if (typeof value !== "string") return "";
    return value.trim().slice(0, max);
};

/** Registry keys are lowercase slugs; anything else can never match one. */
const normalizeKey = (value: string) => value.toLowerCase();

/** Resolve a partner by key or public slug. Inactive partners still resolve so
 *  staff reporting can label historic rows; callers that publish a page must
 *  check `active` themselves, or use `getPublishedPartner`. */
export const getPartner = (
    slugOrKey: string | null | undefined,
): Partner | null => {
    if (typeof slugOrKey !== "string") return null;
    const needle = normalizeKey(slugOrKey.trim());
    if (!needle) return null;
    return (
        PARTNERS.find(
            (partner) =>
                partner.key === needle ||
                normalizeKey(partner.slug) === needle,
        ) ?? null
    );
};

/** Resolve a partner that is allowed to have a live public page. */
export const getPublishedPartner = (slugOrKey: string | null | undefined) => {
    const partner = getPartner(slugOrKey);
    return partner?.active ? partner : null;
};

/** Every partner with a live landing page. */
export const listActivePartners = () =>
    PARTNERS.filter((partner) => partner.active);

/** Display name for a stored key, safe for a partner that was later retired. */
export const partnerLabel = (
    key: string | null | undefined,
    fallback = "Unknown partner",
) => getPartner(key)?.name ?? (key ? key : fallback);

/** The source key stored on an event that arrived through a partner page. */
export const partnerSourceKey = (partner: Partner) =>
    `partner:${partner.key}`;

/**
 * CTA target for a partner landing page.
 *
 * `partner` is the attribution key, and `source` records which surface the
 * click came from, so a partner page and a partner link dropped straight into
 * a hiring channel stay distinguishable.
 */
export const buildPartnerLandingHref = (
    partner: Partner,
    options?: { source?: string | null },
) => {
    const params = new URLSearchParams();
    params.set("partner", partner.key);
    params.set("source", options?.source || partnerSourceKey(partner));
    return `${PARTNER_LANDING_PATH}?${params.toString()}`;
};

// ---------------------------------------------------------------------------
// Request-side attribution
// ---------------------------------------------------------------------------

export type PartnerAttributionOrigin = "query" | "utm" | "cookie";

export type PartnerResolution = {
    /** The registry entry, when the request names a partner we know. */
    partner: Partner | null;
    /** Registry key. Only ever set when `partner` is set. */
    partnerKey: string | null;
    /**
     * The raw value the request claimed, even when it matches no partner.
     * Kept so an unrecognised link is visible in reporting rather than silently
     * dropped. Never used to publish a page and never trusted as a name.
     */
    claimedKey: string | null;
    sourceKey: string | null;
    utmSource: string | null;
    /** Where the partner was found. `null` when no partner was resolved. */
    origin: PartnerAttributionOrigin | null;
};

const readCookie = (req: Request, name: string) => {
    const header = req.headers?.cookie;
    if (typeof header !== "string" || !header) return "";
    for (const part of header.split(";")) {
        const index = part.indexOf("=");
        if (index < 0) continue;
        if (part.slice(0, index).trim() !== name) continue;
        const raw = part.slice(index + 1).trim();
        try {
            return decodeURIComponent(raw);
        } catch {
            return raw;
        }
    }
    return "";
};

/**
 * Resolve the partner behind a request.
 *
 * Precedence is explicit link, then campaign source, then the persisted cookie:
 * a fresh click always beats a stale identity, so a buyer who arrives through a
 * second partner is attributed to the second one.
 */
export const resolvePartnerFromRequest = (req: Request): PartnerResolution => {
    const query = (req.query ?? {}) as Record<string, unknown>;

    const claimed =
        clampParam(query.partner) ||
        clampParam(query.partner_key) ||
        clampParam(query.ref);
    const utmSource = clampParam(query.utm_source) || null;
    const sourceKey = clampParam(query.source) || null;
    const cookieKey = clampParam(readCookie(req, PARTNER_COOKIE));

    const fromQuery = getPartner(claimed);
    if (fromQuery) {
        return {
            partner: fromQuery,
            partnerKey: fromQuery.key,
            claimedKey: claimed || null,
            sourceKey,
            utmSource,
            origin: "query",
        };
    }

    const fromUtm = getPartner(utmSource);
    if (fromUtm) {
        return {
            partner: fromUtm,
            partnerKey: fromUtm.key,
            claimedKey: claimed || null,
            sourceKey,
            utmSource,
            origin: "utm",
        };
    }

    const fromCookie = getPartner(cookieKey);
    if (fromCookie) {
        return {
            partner: fromCookie,
            partnerKey: fromCookie.key,
            claimedKey: claimed || null,
            sourceKey,
            utmSource,
            origin: "cookie",
        };
    }

    return {
        partner: null,
        partnerKey: null,
        claimedKey: claimed || null,
        sourceKey,
        utmSource,
        origin: null,
    };
};

/**
 * Persist the partner identity for later visits.
 *
 * Set-Cookie is APPENDED, never replaced: the VinGrowth middleware writes
 * `vg_aid` and `vg_sid` on the same response and overwriting the header would
 * destroy the anonymous identity every funnel event depends on.
 */
export const rememberPartner = (res: Response, partner: Partner) => {
    const current = res.getHeader("Set-Cookie");
    const cookies = Array.isArray(current)
        ? current.map(String)
        : current
          ? [String(current)]
          : [];
    cookies.push(
        serializeCookie(PARTNER_COOKIE, partner.key, {
            httpOnly: true,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production",
            path: "/",
            maxAge: PARTNER_COOKIE_MAX_AGE_SECONDS,
        }),
    );
    res.setHeader("Set-Cookie", cookies);
};

// ---------------------------------------------------------------------------
// Partner visit event
// ---------------------------------------------------------------------------

const GROWTH_ANONYMOUS_COOKIE = "vg_aid";
const GROWTH_SESSION_COOKIE = "vg_sid";
const VISIT_DEDUPE_MS = 10 * 60 * 1000;
const VISIT_DEDUPE_LIMIT = 5_000;

const visitDedupe = new Map<string, number>();

const shouldRecordVisit = (key: string) => {
    const now = Date.now();
    const seen = visitDedupe.get(key);
    if (seen && now - seen < VISIT_DEDUPE_MS) return false;
    visitDedupe.set(key, now);
    if (visitDedupe.size > VISIT_DEDUPE_LIMIT) {
        for (const [entry, at] of visitDedupe) {
            if (now - at >= VISIT_DEDUPE_MS) visitDedupe.delete(entry);
        }
    }
    return true;
};

/**
 * Record a partner-attributed visit on the existing growth pipeline.
 *
 * The automatic PAGE_VIEW middleware does attribute `/partners` to TEAMS now
 * (`featureFromPath` in VinGrowthService), but it still cannot do this job: the
 * partner key lives in the path rather than in a queryable column, and VinDB
 * has no Json-path filter to dig it back out of `metadata.path`. This emits one
 * TEAMS event per identity per 10 minutes, carrying `partnerKey` in metadata
 * and `campaignSource` as a real column, matching the middleware's own dedupe
 * window so the two never double-count a single visit differently.
 *
 * Fire-and-forget by construction. `recordGrowthEvent` throws on an invalid
 * type, and a landing page must never fail because analytics did.
 */
export const recordPartnerVisit = (
    req: Request,
    partner: Partner,
    context?: { userId?: string | null; metadata?: Record<string, unknown> },
) => {
    const anonymousId = readCookie(req, GROWTH_ANONYMOUS_COOKIE) || null;
    const sessionId = readCookie(req, GROWTH_SESSION_COOKIE) || null;
    const userId = context?.userId ?? null;
    const identity = userId || anonymousId || sessionId || "anonymous";

    if (!shouldRecordVisit(`${identity}:${partner.key}`)) return;

    void recordGrowthEvent({
        userId,
        anonymousId,
        sessionId,
        type: "CONTENT_VIEW",
        feature: "TEAMS",
        action: PARTNER_VISIT_ACTION,
        referrer:
            typeof req.headers?.referer === "string"
                ? req.headers.referer.slice(0, 280)
                : null,
        utmSource: clampParam((req.query ?? {}).utm_source) || null,
        utmMedium: clampParam((req.query ?? {}).utm_medium) || null,
        utmCampaign: clampParam((req.query ?? {}).utm_campaign, 120) || null,
        campaignSource: partnerSourceKey(partner),
        metadata: {
            partnerKey: partner.key,
            partnerKind: partner.kind,
            ...(context?.metadata ?? {}),
        },
    }).catch((error) => {
        console.error(
            `Failed to record VinGrowth partner visit for ${partner.key}:`,
            error,
        );
    });
};

/**
 * Read a partner key out of a stored GrowthEvent metadata blob.
 *
 * VinDB has no Json-path filters, so partner visit events are queried by
 * `action` and the key is read here, in memory, over the returned rows.
 */
export const partnerKeyFromEventMetadata = (
    metadata: unknown,
): string | null => {
    if (!metadata || typeof metadata !== "object") return null;
    const value = (metadata as Record<string, unknown>).partnerKey;
    return typeof value === "string" && value ? value.slice(0, 80) : null;
};

/**
 * PARTNERS_AS_A_MODEL
 *
 * Move this registry to a Prisma model when any of these becomes true:
 *  - partners need to self-serve their own copy or their own link,
 *  - the list grows past roughly a dozen entries,
 *  - share terms have to change without a deploy, or
 *  - settled payouts need to be recorded per partner per project.
 *
 * The migration is additive: a `Partner` model keyed by the same `key` string,
 * with this array kept as the seed. Nothing stored on ProjectBrief changes,
 * because attribution is already only a string key.
 */
export const PARTNER_REGISTRY_IS_CONFIG = true;
