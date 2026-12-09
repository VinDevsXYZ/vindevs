/**
 * Shortlist, the premium layer over MarketplaceBookmark.
 *
 * A bookmark stores a postId. A shortlist reads the *set* as a segment: what
 * role and price band the buyer is actually shopping in, how that compares to
 * the wider market, what moved since they saved, and which unsaved listing is
 * worth adding. Everything here is deterministic arithmetic over data the
 * marketplace already returns, no ML, no scoring a human cannot audit.
 *
 * Two rules this file will not break:
 *  1. Boosted and premium listings receive ZERO ranking weight in the
 *     suggester. Buyers pay for the shortlist; selling them back to sellers
 *     would make the tier worthless. This is stated on the page.
 *  2. Nothing scores without a reason fragment. A suggestion that cannot
 *     explain itself is structurally impossible, see SUGGESTION_RULES.
 */
import { Prisma } from "@utils/prisma";
import {
    fetchMarketplacePostsByIds,
    parseComparablePaymentValue,
    queryMarketplacePosts,
    type MarketplacePostView,
} from "./web";
import { appendVisibleGuildFieldFilters } from "@/services/GuildVisibilityService";
import { getSkillRoleLabel, resolveSkillRoleKey } from "@/services/SkillRoleService";

const prismaAny = Prisma as any;

export const SHORTLIST_LIMIT = 25;
export const COMPARE_MIN = 2;
export const COMPARE_MAX = 4;
export const NOTE_MAX_LENGTH = 280;

export const PASS_REASONS = [
    "price",
    "no_reply",
    "wrong_skill",
    "hired_elsewhere",
    "other",
] as const;
export type PassReason = (typeof PASS_REASONS)[number];

export const PASS_REASON_LABELS: Record<PassReason, string> = {
    price: "Price",
    no_reply: "No reply",
    wrong_skill: "Wrong skill",
    hired_elsewhere: "Hired elsewhere",
    other: "Other",
};

export const isPassReason = (value: unknown): value is PassReason =>
    typeof value === "string" && (PASS_REASONS as readonly string[]).includes(value);

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

/**
 * Listing state at save time. This is the ONLY record of prior values:
 * MarketplacePost is overwritten in place on edit, and MarketplaceHistoryEntry
 * stores status transitions only, never prior payment values.
 */
export type SavedSnapshot = {
    v: 1;
    title: string;
    authorTag: string;
    status: string;
    category: string | null;
    audience: "c2c" | "b2c" | "b2b" | null;
    roleLabel: string | null;
    paymentMethod: string | null;
    paymentSummary: string;
    paymentUsd: string | null;
    paymentRobux: string | null;
    paymentPercentage: string | null;
    verification: "verified" | "unverified" | null;
    deals: number;
    responses: number;
    savedAt: string;
};

export type ShortlistEntry = {
    postId: string;
    savedAt: Date;
    savedLabel: string;
    note: string | null;
    passedAt: Date | null;
    passedReason: PassReason | null;
    snapshot: SavedSnapshot | null;
    /** null when the post is hard-deleted OR no longer Approved. */
    post: MarketplacePostView | null;
    /** Read unscoped-by-status so a withdrawn listing is distinguishable. */
    liveStatus: string | null;
};

export type ShortlistLens = {
    roleKey: string | null;
    roleLabel: string | null;
    category: string | null;
    audience: "c2c" | "b2c" | "b2b" | null;
    band: { p25: number; p75: number } | null;
    pricedCount: number;
    totalCount: number;
    verifiedCount: number;
    forHireCount: number;
    medianUsd: number | null;
    medianReplyHours: number | null;
    replySampleCount: number;
    portfolioShare: number;
    sentence: string;
};

export type MarketBaseline = {
    ok: boolean;
    basis: "role+category+audience" | "role+category" | "category" | null;
    basisLabel: string;
    sampleSize: number;
    medianUsd: number | null;
    verifiedShare: number | null;
    error: "thin" | "failed" | null;
};

export type ChangeKind =
    | "status"
    | "removed"
    | "rate"
    | "verification"
    | "deals"
    | "responses"
    | "role";

export type ChangeRow = {
    postId: string;
    title: string;
    thumbUrl: string;
    line: string;
    tone: "neutral" | "success" | "danger";
    kind: ChangeKind;
    savedLabel: string;
};

export type Suggestion = {
    post: MarketplacePostView;
    score: number;
    reason: string;
    fragments: string[];
};

export type CompareCell = {
    text: string;
    subText?: string | null;
    href?: string;
    best: boolean;
    muted: boolean;
};

export type CompareRow = {
    key: string;
    label: string;
    cells: CompareCell[];
    bestable: boolean;
    notComparableNote: string | null;
    identical: boolean;
};

export type CompareMatrix = {
    columns: Array<{
        postId: string;
        title: string;
        authorTag: string;
        avatarUrl: string;
        href: string;
    }>;
    rows: CompareRow[];
    directionNote: string;
    identicalCount: number;
};

/* ------------------------------------------------------------------ */
/* Small formatters                                                    */
/* ------------------------------------------------------------------ */

const usdFormatter = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
});

export const formatUsd = (value: number | null) =>
    value === null ? null : usdFormatter.format(Math.round(value));

/** Reason fragments are written lowercase so they can also read mid-sentence. */
const sentenceCase = (value: string) =>
    value ? value.charAt(0).toUpperCase() + value.slice(1) : value;

export const formatHours = (hours: number | null) => {
    if (hours === null || !Number.isFinite(hours)) return null;
    if (hours < 1) return "under an hour";
    if (hours < 48) return `${Math.round(hours)}h`;
    return `${Math.round(hours / 24)}d`;
};

const relativeLabel = (date: Date | null, prefix = "Saved") => {
    if (!date) return `${prefix} recently`;
    const ms = Date.now() - date.getTime();
    const days = Math.floor(ms / 86_400_000);
    if (days <= 0) return `${prefix} today`;
    if (days === 1) return `${prefix} yesterday`;
    if (days < 30) return `${prefix} ${days} days ago`;
    const months = Math.floor(days / 30);
    return `${prefix} ${months} month${months === 1 ? "" : "s"} ago`;
};

const median = (values: number[]) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Nearest-rank percentile, no interpolation, so the band edges are real observed rates. */
const percentile = (values: number[], p: number) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const rank = Math.min(
        sorted.length - 1,
        Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
    );
    return sorted[rank];
};

const modeOf = <T>(values: Array<T | null>): T | null => {
    const counts = new Map<T, number>();
    for (const value of values) {
        if (value === null || value === undefined) continue;
        counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    let best: T | null = null;
    let bestCount = 0;
    // Insertion order is most-recently-saved first, so the first key to reach a
    // count is the tie-break winner.
    for (const [value, count] of counts) {
        if (count > bestCount) {
            best = value;
            bestCount = count;
        }
    }
    return best;
};

const withVisibleGuildScope = (where: Record<string, unknown>) =>
    appendVisibleGuildFieldFilters(where, ["guildId", "sourceGuildId"]) as any;

const parseSnapshot = (raw: unknown): SavedSnapshot | null => {
    if (!raw || typeof raw !== "object") return null;
    const value = raw as Partial<SavedSnapshot>;
    if (value.v !== 1 || typeof value.title !== "string") return null;
    return value as SavedSnapshot;
};

/* ------------------------------------------------------------------ */
/* Snapshot                                                            */
/* ------------------------------------------------------------------ */

export const buildSavedSnapshot = (
    post: MarketplacePostView,
    liveStatus: string,
): SavedSnapshot => ({
    v: 1,
    title: post.title,
    authorTag: post.author?.tag ?? "",
    status: liveStatus,
    category: post.category,
    audience: post.audience,
    roleLabel: post.roleLabel,
    paymentMethod: post.payment?.method ?? null,
    paymentSummary: post.paymentSummary ?? "",
    paymentUsd: post.payment?.usd ?? null,
    paymentRobux: post.payment?.robux ?? null,
    paymentPercentage: post.payment?.percentage ?? null,
    verification: post.verification,
    deals: post.signals?.deals ?? 0,
    responses: post.signals?.responses ?? 0,
    savedAt: new Date().toISOString(),
});

/* ------------------------------------------------------------------ */
/* Load                                                                */
/* ------------------------------------------------------------------ */

/**
 * Three reads total, regardless of shortlist size:
 *   1. the bookmark rows
 *   2. one hydration pass for Approved posts
 *   3. one unscoped-by-status lookup so a withdrawn listing is distinguishable
 *      from a hard-deleted one
 *
 * The new columns are read defensively (`?? null`): VinDB applies Prisma
 * defaults at insert only, so rows written before the migration return
 * `undefined` for all four.
 */
export const loadShortlist = async (
    userId: string,
): Promise<ShortlistEntry[]> => {
    const rows = await prismaAny.marketplaceBookmark.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: SHORTLIST_LIMIT,
    });
    if (!rows.length) return [];

    const postIds: string[] = Array.from(
        new Set(rows.map((row: any) => row.postId).filter(Boolean)),
    );

    const [approved, statusRows] = await Promise.all([
        fetchMarketplacePostsByIds(postIds).catch(() => []),
        prismaAny.marketplacePost
            .findMany({
                where: withVisibleGuildScope({ post_id: { in: postIds } }),
                select: { post_id: true, post_status: true },
            })
            .catch(() => []),
    ]);

    const postById = new Map(approved.map((post) => [post.id, post]));
    const statusById = new Map<string, string>(
        statusRows.map((row: any) => [row.post_id, row.post_status]),
    );

    return rows.map((row: any) => {
        const savedAt = row.createdAt ? new Date(row.createdAt) : new Date();
        const passedAtRaw = row.passedAt ?? null;
        return {
            postId: row.postId,
            savedAt,
            savedLabel: relativeLabel(savedAt),
            note: typeof row.note === "string" && row.note ? row.note : null,
            passedAt: passedAtRaw ? new Date(passedAtRaw) : null,
            passedReason: isPassReason(row.passedReason)
                ? row.passedReason
                : null,
            snapshot: parseSnapshot(row.savedSnapshot ?? null),
            post: postById.get(row.postId) ?? null,
            liveStatus: statusById.get(row.postId) ?? null,
        } satisfies ShortlistEntry;
    });
};

export const activeEntries = (entries: ShortlistEntry[]) =>
    entries.filter((entry) => !entry.passedAt && entry.post);

export const passedEntries = (entries: ShortlistEntry[]) =>
    entries.filter((entry) => entry.passedAt);

/* ------------------------------------------------------------------ */
/* Lens                                                                */
/* ------------------------------------------------------------------ */

export const buildShortlistLens = (
    entries: ShortlistEntry[],
): ShortlistLens => {
    const active = activeEntries(entries);
    const posts = active.map((entry) => entry.post!) as MarketplacePostView[];

    const roleLabel = modeOf(posts.map((post) => post.roleLabel));
    const category = modeOf(posts.map((post) => post.category));
    const audience = modeOf(posts.map((post) => post.audience));

    const prices = posts
        .map((post) => parseComparablePaymentValue(post.payment?.usd))
        .filter((value): value is number => value !== null);

    // Fewer than three prices is not a band, it is two numbers. Saying
    // "your band" off two data points would be a made-up statistic.
    const band =
        prices.length >= 3
            ? {
                  p25: percentile(prices, 25) as number,
                  p75: percentile(prices, 75) as number,
              }
            : null;

    const forHire = posts.filter((post) => post.category === "for-hire");
    const verifiedCount = forHire.filter(
        (post) => post.verification === "verified",
    ).length;

    const replyHours = posts
        .map((post) => post.trust?.responseTimeHours ?? null)
        .filter((value): value is number => value !== null);

    const withPortfolio = posts.filter((post) => post.portfolio).length;

    const roleKey = roleLabel ? resolveSkillRoleKey(roleLabel) : null;

    const lens: ShortlistLens = {
        roleKey: roleKey || null,
        roleLabel,
        category,
        audience,
        band,
        pricedCount: prices.length,
        totalCount: posts.length,
        verifiedCount,
        forHireCount: forHire.length,
        medianUsd: median(prices),
        medianReplyHours: replyHours.length >= 2 ? median(replyHours) : null,
        replySampleCount: replyHours.length,
        portfolioShare: posts.length ? withPortfolio / posts.length : 0,
        sentence: "",
    };
    lens.sentence = buildLensSentence(lens);
    return lens;
};

const buildLensSentence = (lens: ShortlistLens) => {
    if (!lens.totalCount) return "";
    const work = lens.roleLabel ? `${lens.roleLabel} work` : "work";
    const parts = [`You are shopping for ${work}`];
    if (lens.band) {
        parts.push(
            `between ${formatUsd(lens.band.p25)} and ${formatUsd(lens.band.p75)}`,
        );
    }
    if (lens.audience && lens.forHireCount) {
        parts.push(`from individual sellers`);
    }
    return `${parts.join(", ")}.`;
};

/* ------------------------------------------------------------------ */
/* Market baseline                                                     */
/* ------------------------------------------------------------------ */

const MARKET_MIN_SAMPLE = 15;
const MARKET_BUDGET_MS = 800;

/**
 * Progressive widening: the first basis with a real sample wins, and the basis
 * is NAMED in the copy so the number is never presented as "the market" when
 * it is actually "Scripter for-hire listings".
 */
export const fetchMarketBaseline = async (
    lens: ShortlistLens,
): Promise<MarketBaseline> => {
    if (!lens.totalCount || !lens.category) {
        return {
            ok: false,
            basis: null,
            basisLabel: "",
            sampleSize: 0,
            medianUsd: null,
            verifiedShare: null,
            error: "thin",
        };
    }

    const roles = [lens.roleKey, lens.roleLabel].filter(Boolean) as string[];
    const categoryWord =
        lens.category === "for-hire" ? "for-hire listings" : "hiring posts";

    const bases: Array<{
        basis: MarketBaseline["basis"];
        label: string;
        query: Record<string, unknown>;
    }> = [];
    if (roles.length && lens.audience) {
        bases.push({
            basis: "role+category+audience",
            label: `${lens.roleLabel} ${categoryWord}`,
            query: {
                category: lens.category,
                roles,
                audience: lens.audience,
            },
        });
    }
    if (roles.length) {
        bases.push({
            basis: "role+category",
            label: `${lens.roleLabel} ${categoryWord}`,
            query: { category: lens.category, roles },
        });
    }
    bases.push({
        basis: "category",
        label: `all ${categoryWord}`,
        query: { category: lens.category },
    });

    const deadline = Date.now() + MARKET_BUDGET_MS;
    let widest: MarketBaseline | null = null;

    for (const base of bases) {
        if (Date.now() > deadline) break;
        try {
            const collected: MarketplacePostView[] = [];
            for (let page = 1; page <= 4; page += 1) {
                if (Date.now() > deadline) break;
                const result = await queryMarketplacePosts({
                    ...(base.query as any),
                    // "newest" drops boostedUntil from the ordering, so a paid
                    // boost cannot skew the market median.
                    sort: "newest",
                    pageSize: 50,
                    page,
                    lightweight: true,
                });
                collected.push(...result.posts);
                if (result.posts.length < 50) break;
            }

            const prices = collected
                .map((post) => parseComparablePaymentValue(post.payment?.usd))
                .filter((value): value is number => value !== null);
            const forHire = collected.filter(
                (post) => post.category === "for-hire",
            );
            const verified = forHire.filter(
                (post) => post.verification === "verified",
            ).length;

            const candidate: MarketBaseline = {
                ok: collected.length >= MARKET_MIN_SAMPLE,
                basis: base.basis,
                basisLabel: base.label,
                sampleSize: collected.length,
                medianUsd: prices.length >= 3 ? median(prices) : null,
                verifiedShare: forHire.length
                    ? verified / forHire.length
                    : null,
                error: collected.length >= MARKET_MIN_SAMPLE ? null : "thin",
            };
            widest = candidate;
            if (candidate.ok) return candidate;
        } catch {
            return {
                ok: false,
                basis: null,
                basisLabel: "",
                sampleSize: 0,
                medianUsd: null,
                verifiedShare: null,
                error: "failed",
            };
        }
    }

    return (
        widest ?? {
            ok: false,
            basis: null,
            basisLabel: "",
            sampleSize: 0,
            medianUsd: null,
            verifiedShare: null,
            error: "failed",
        }
    );
};

/* ------------------------------------------------------------------ */
/* Change ledger                                                       */
/* ------------------------------------------------------------------ */

/**
 * Pure arithmetic over snapshot vs live, no queries.
 *
 * Two deliberate restraints:
 *  - A cause is never attributed. Withdrawal and staff takedown both land on
 *    the same status, so "the seller took this down" would be a guess.
 *  - A rate change carries NO hue. A rise is bad for the buyer and good for
 *    the seller; colouring it would take a side the product has not taken.
 */
export const buildShortlistChanges = (
    entries: ShortlistEntry[],
): ChangeRow[] => {
    const rows: ChangeRow[] = [];

    for (const entry of entries) {
        if (entry.passedAt) continue;
        const snapshot = entry.snapshot;
        // No snapshot means the row predates change tracking. Inventing a
        // baseline from the live values would report "no changes" as a fact.
        if (!snapshot) continue;

        const base = {
            postId: entry.postId,
            title: entry.post?.title ?? snapshot.title,
            thumbUrl:
                entry.post?.thumbnailUrl ??
                entry.post?.author?.avatarUrl ??
                "",
            savedLabel: entry.savedLabel,
        };

        if (!entry.liveStatus) {
            rows.push({
                ...base,
                kind: "removed",
                tone: "danger",
                line: "Removed from the marketplace.",
            });
            continue;
        }

        if (snapshot.status === "Approved" && entry.liveStatus !== "Approved") {
            const line =
                entry.liveStatus === "Pending"
                    ? "Back in review after an edit. It'll return when staff approve it."
                    : entry.liveStatus === "Expired"
                      ? "Expired. The listing ran out of time."
                      : "No longer listed.";
            rows.push({ ...base, kind: "status", tone: "danger", line });
            continue;
        }

        const post = entry.post;
        if (!post) continue;

        const rateChanged =
            (post.payment?.usd ?? null) !== snapshot.paymentUsd ||
            (post.payment?.robux ?? null) !== snapshot.paymentRobux ||
            (post.payment?.percentage ?? null) !== snapshot.paymentPercentage;
        if (rateChanged) {
            const before = snapshot.paymentSummary || "not stated";
            const after = post.paymentSummary || "not stated";
            if (before !== after) {
                rows.push({
                    ...base,
                    kind: "rate",
                    tone: "neutral",
                    line: `Rate moved ${before} → ${after}.`,
                });
            }
        }

        if (
            snapshot.verification !== "verified" &&
            post.verification === "verified"
        ) {
            const roleWord = post.roleLabel ?? snapshot.roleLabel ?? "listed";
            rows.push({
                ...base,
                kind: "verification",
                tone: "success",
                line: `Now skill verified. Staff confirmed the ${roleWord} role.`,
            });
        } else if (
            snapshot.verification === "verified" &&
            post.verification !== "verified"
        ) {
            rows.push({
                ...base,
                kind: "verification",
                tone: "neutral",
                line: "No longer skill verified.",
            });
        }

        if (post.roleLabel && post.roleLabel !== snapshot.roleLabel) {
            rows.push({
                ...base,
                kind: "role",
                tone: "neutral",
                line: `Now listed as ${post.roleLabel}.`,
            });
        }

        const dealDelta = (post.signals?.deals ?? 0) - snapshot.deals;
        if (dealDelta > 0) {
            rows.push({
                ...base,
                kind: "deals",
                tone: "neutral",
                line: `${dealDelta} more protected deal${dealDelta === 1 ? "" : "s"} started since you saved. ${post.signals.deals} in total.`,
            });
        }

        const responseDelta =
            (post.signals?.responses ?? 0) - snapshot.responses;
        if (responseDelta > 0) {
            rows.push({
                ...base,
                kind: "responses",
                tone: "neutral",
                line: `${responseDelta} more inquir${responseDelta === 1 ? "y" : "ies"} since you saved. ${post.signals.responses} in total.`,
            });
        }
    }

    const order: ChangeKind[] = [
        "removed",
        "status",
        "rate",
        "verification",
        "role",
        "deals",
        "responses",
    ];
    return rows
        .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
        .slice(0, 8);
};

/* ------------------------------------------------------------------ */
/* Suggester                                                           */
/* ------------------------------------------------------------------ */

type SuggestionRule = {
    key: string;
    weight: number;
    test: (ctx: SuggestionContext) => boolean;
    fragment: (ctx: SuggestionContext) => string;
};

type SuggestionContext = {
    post: MarketplacePostView;
    lens: ShortlistLens;
    usd: number | null;
    hours: number | null;
    inBand: boolean;
};

/**
 * Every rule contributes a weight AND a reason fragment, so an unexplainable
 * suggestion cannot be produced. boost.active and premium.active are absent by
 * design, see the file header.
 */
const SUGGESTION_RULES: SuggestionRule[] = [
    {
        key: "band",
        weight: 30,
        test: (c) => c.inBand,
        fragment: (c) =>
            `inside your ${formatUsd(c.lens.band!.p25)}–${formatUsd(c.lens.band!.p75)} band`,
    },
    {
        key: "band_near",
        weight: 15,
        test: (c) =>
            !!c.lens.band &&
            c.usd !== null &&
            !c.inBand &&
            c.usd >= c.lens.band.p25 * 0.85 &&
            c.usd <= c.lens.band.p75 * 1.15,
        fragment: (c) =>
            `just ${c.usd! > c.lens.band!.p75 ? "above" : "below"} your band`,
    },
    {
        key: "verified",
        weight: 20,
        test: (c) =>
            c.post.verification === "verified" &&
            c.post.category === "for-hire" &&
            c.lens.verifiedCount / Math.max(1, c.lens.forHireCount) >= 0.5,
        fragment: (c) =>
            `skill verified, like ${c.lens.verifiedCount} of your ${c.lens.forHireCount}`,
    },
    {
        key: "faster_reply",
        weight: 15,
        test: (c) =>
            c.hours !== null &&
            c.lens.medianReplyHours !== null &&
            c.hours < c.lens.medianReplyHours,
        fragment: (c) =>
            `replies in ${c.post.trust?.responseTimeLabel ?? formatHours(c.hours)}, faster than your ${formatHours(c.lens.medianReplyHours)} median`,
    },
    {
        key: "proven",
        weight: 15,
        test: (c) => (c.post.signals?.deals ?? 0) > 0,
        fragment: (c) =>
            `${c.post.signals.deals} protected deal${c.post.signals.deals === 1 ? "" : "s"} started here`,
    },
    {
        key: "portfolio",
        weight: 10,
        test: (c) => !!c.post.portfolio && c.lens.portfolioShare >= 0.5,
        fragment: () => "portfolio linked",
    },
    {
        key: "same_segment",
        weight: 10,
        test: (c) => !!c.lens.audience && c.post.audience === c.lens.audience,
        fragment: (c) => `${c.post.audienceLabel}, same as your shortlist`,
    },
    {
        key: "fresh",
        weight: 8,
        test: (c) =>
            !!c.post.createdAt &&
            Date.now() - new Date(c.post.createdAt).getTime() <
                7 * 86_400_000,
        fragment: (c) => `posted ${c.post.postedLabel}`,
    },
    {
        key: "active",
        weight: 7,
        test: (c) =>
            !!c.post.signals?.lastActivityAt &&
            Date.now() - new Date(c.post.signals.lastActivityAt).getTime() <
                2 * 86_400_000,
        fragment: () => "active in the last 2 days",
    },
];

const SHORTLIST_THRESHOLD = 45;
const VIEWED_THRESHOLD = 55;
const SUGGESTION_BUDGET_MS = 1200;
const REASON_MAX_LENGTH = 110;

export const buildShortlistSuggestions = async (
    userId: string,
    entries: ShortlistEntry[],
    lens: ShortlistLens,
): Promise<{
    items: Suggestion[];
    basis: "shortlist" | "viewed";
    roleLabel: string | null;
}> => {
    const active = activeEntries(entries);
    const basis: "shortlist" | "viewed" =
        active.length >= 3 ? "shortlist" : "viewed";

    let workingLens = lens;

    if (basis === "viewed") {
        // Cold start: a shortlist of one or two is not a taste profile. Fall
        // back to what the buyer actually looked at, and raise the bar.
        const viewed = await prismaAny.marketplaceSignal
            .findMany({
                where: { actorId: userId, signalType: "VIEW" },
                orderBy: { createdAt: "desc" },
                take: 60,
                select: { postId: true },
            })
            .catch(() => []);
        const viewedIds = Array.from(
            new Set(viewed.map((row: any) => row.postId).filter(Boolean)),
        ).slice(0, 20) as string[];
        if (viewedIds.length < 3) {
            return { items: [], basis, roleLabel: null };
        }
        const viewedPosts = await fetchMarketplacePostsByIds(viewedIds).catch(
            () => [],
        );
        if (viewedPosts.length < 3) {
            return { items: [], basis, roleLabel: null };
        }
        workingLens = buildShortlistLens(
            viewedPosts.map((post) => ({
                postId: post.id,
                savedAt: new Date(),
                savedLabel: "",
                note: null,
                passedAt: null,
                passedReason: null,
                snapshot: null,
                post,
                liveStatus: "Approved",
            })),
        );
        // A band inferred from browsing is not a stated budget.
        workingLens = { ...workingLens, band: null };
    }

    if (!workingLens.category) {
        return { items: [], basis, roleLabel: workingLens.roleLabel };
    }

    const deadline = Date.now() + SUGGESTION_BUDGET_MS;
    const roles = [workingLens.roleKey, workingLens.roleLabel].filter(
        Boolean,
    ) as string[];

    const candidates: MarketplacePostView[] = [];
    try {
        for (let page = 1; page <= 2; page += 1) {
            if (Date.now() > deadline) break;
            const result = await queryMarketplacePosts({
                category: workingLens.category,
                ...(roles.length ? { roles } : {}),
                ...(workingLens.audience
                    ? { audience: workingLens.audience }
                    : {}),
                sort: "newest",
                pageSize: 50,
                page,
            });
            candidates.push(...result.posts);
            if (result.posts.length < 50) break;
        }
    } catch {
        return { items: [], basis, roleLabel: workingLens.roleLabel };
    }

    const savedIds = new Set(entries.map((entry) => entry.postId));
    const hidden = await prismaAny.marketplaceMatchPreference
        .findMany({
            where: { userId, response: { in: ["NO", "HIDE"] } },
            select: { postId: true },
        })
        .catch(() => []);
    const hiddenIds = new Set(hidden.map((row: any) => row.postId));

    // If the buyer passed twice on price, stop showing them anything at or
    // above the cheapest thing they already rejected.
    const pricePasses = entries
        .filter((entry) => entry.passedReason === "price")
        .map((entry) =>
            parseComparablePaymentValue(
                entry.post?.payment?.usd ?? entry.snapshot?.paymentUsd ?? null,
            ),
        )
        .filter((value): value is number => value !== null);
    const cheapestPassed =
        pricePasses.length >= 2 ? Math.min(...pricePasses) : null;

    const noReplyPasses = entries.filter(
        (entry) => entry.passedReason === "no_reply",
    ).length;

    const scored: Suggestion[] = [];
    for (const post of candidates) {
        if (savedIds.has(post.id)) continue;
        if (post.author?.id === userId) continue;
        if (post.flagged) continue;
        if (hiddenIds.has(post.id)) continue;

        const usd = parseComparablePaymentValue(post.payment?.usd);
        if (cheapestPassed !== null && usd !== null && usd >= cheapestPassed) {
            continue;
        }

        const hours = post.trust?.responseTimeHours ?? null;
        const inBand =
            !!workingLens.band &&
            usd !== null &&
            usd >= workingLens.band.p25 &&
            usd <= workingLens.band.p75;

        const ctx: SuggestionContext = {
            post,
            lens: workingLens,
            usd,
            hours,
            inBand,
        };

        let score = 0;
        const fired: Array<{ weight: number; fragment: string }> = [];
        for (const rule of SUGGESTION_RULES) {
            if (rule.key === "band" && !workingLens.band) continue;
            if (!rule.test(ctx)) continue;
            score += rule.weight;
            fired.push({ weight: rule.weight, fragment: rule.fragment(ctx) });
        }

        if (noReplyPasses >= 2 && hours === null) score -= 40;

        const threshold =
            basis === "shortlist" ? SHORTLIST_THRESHOLD : VIEWED_THRESHOLD;
        if (score < threshold || !fired.length) continue;

        fired.sort((a, b) => b.weight - a.weight);
        const fragments = fired.map((item) => item.fragment);
        const head = `${post.roleLabel ?? "Listing"}, ${post.paymentSummary}`;
        let reason = `${head}. ${sentenceCase(fragments[0])}`;
        if (fragments[1]) {
            const withSecond = `${reason} - ${fragments[1]}`;
            reason =
                withSecond.length <= REASON_MAX_LENGTH ? withSecond : reason;
        }
        scored.push({ post, score, reason, fragments });
    }

    scored.sort(
        (a, b) =>
            b.score - a.score ||
            (b.post.signals?.deals ?? 0) - (a.post.signals?.deals ?? 0) ||
            new Date(b.post.createdAt ?? 0).getTime() -
                new Date(a.post.createdAt ?? 0).getTime() ||
            a.post.id.localeCompare(b.post.id),
    );

    // Never pad. Three good suggestions or fewer, an empty section is honest.
    return {
        items: scored.slice(0, 3),
        basis,
        roleLabel: workingLens.roleLabel,
    };
};

/* ------------------------------------------------------------------ */
/* Compare                                                             */
/* ------------------------------------------------------------------ */

const cell = (
    text: string,
    extra: Partial<CompareCell> = {},
): CompareCell => ({
    text,
    best: false,
    muted: false,
    ...extra,
});

/**
 * Transposed: listings are columns, axes are rows. "Best" is marked on four
 * rows only, never by hue (see the page CSS), and never on a tie, a partial
 * ranking is worse than none.
 */
export const buildCompareMatrix = (
    entries: ShortlistEntry[],
    selectedIds: string[],
): CompareMatrix => {
    const chosen = selectedIds
        .map((id) => entries.find((entry) => entry.postId === id))
        .filter((entry): entry is ShortlistEntry => !!entry && !!entry.post)
        .slice(0, COMPARE_MAX);

    const posts = chosen.map((entry) => entry.post!) as MarketplacePostView[];
    const columns = chosen.map((entry) => ({
        postId: entry.postId,
        title: entry.post!.title,
        authorTag: entry.post!.author?.tag ?? "",
        avatarUrl: entry.post!.author?.avatarUrl ?? "",
        href: `/marketplace?post=${encodeURIComponent(entry.postId)}`,
    }));

    const rows: CompareRow[] = [];

    /* Rate ---------------------------------------------------------- */
    const usdValues = posts.map((post) =>
        parseComparablePaymentValue(post.payment?.usd),
    );
    const allParse = usdValues.every((value) => value !== null);
    const sameMethod = new Set(posts.map((post) => post.payment?.method ?? ""))
        .size === 1;
    const sameCategory = new Set(posts.map((post) => post.category)).size === 1;
    const rateComparable = allParse && sameMethod && sameCategory;

    let rateNote: string | null = null;
    if (!rateComparable && posts.length) {
        const distinct = Array.from(
            new Set(posts.map((post) => post.paymentSummary).filter(Boolean)),
        );
        rateNote =
            distinct.length >= 2
                ? `${distinct[0]} vs ${distinct[1]}, so no best`
                : "Rates use different payment methods";
    }

    const rateCells = posts.map((post, index) =>
        cell(post.paymentSummary || "Not stated", {
            subText:
                usdValues[index] !== null
                    ? `≈ ${formatUsd(usdValues[index])} parsed`
                    : null,
        }),
    );
    if (rateComparable) {
        const lowerWins = posts[0].category === "for-hire";
        const target = lowerWins
            ? Math.min(...(usdValues as number[]))
            : Math.max(...(usdValues as number[]));
        const winners = usdValues.filter((value) => value === target).length;
        if (winners === 1) {
            const index = usdValues.indexOf(target);
            rateCells[index].best = true;
        }
    }
    rows.push({
        key: "rate",
        label: "Rate",
        cells: rateCells,
        bestable: rateComparable,
        notComparableNote: rateNote,
        identical: false,
    });

    /* Payment method ------------------------------------------------ */
    rows.push({
        key: "method",
        label: "Payment method",
        cells: posts.map((post) =>
            cell(
                post.payment?.method ?? "Not stated",
                (post.payment?.methods?.length ?? 0) > 1
                    ? { subText: post.payment!.methods.join(" - ") }
                    : {},
            ),
        ),
        bestable: false,
        notComparableNote: null,
        identical: false,
    });

    /* Role ---------------------------------------------------------- */
    rows.push({
        key: "role",
        label: "Role",
        cells: posts.map((post) => cell(post.roleLabel ?? "Not specified")),
        bestable: false,
        notComparableNote: null,
        identical: false,
    });

    /* Segment ------------------------------------------------------- */
    rows.push({
        key: "segment",
        label: "Segment",
        cells: posts.map((post) =>
            cell(post.audienceLabel ?? "Not specified", {
                subText: post.orgName,
            }),
        ),
        bestable: false,
        notComparableNote: null,
        identical: false,
    });

    /* Skill verified ------------------------------------------------ */
    const forHireFlags = posts.map((post) => post.category === "for-hire");
    if (forHireFlags.some(Boolean)) {
        const verifiedCells = posts.map((post, index) => {
            if (!forHireFlags[index]) return cell("—", { muted: true });
            if (post.verification === "verified") return cell("Verified");
            if (post.verification === "unverified") return cell("Not verified");
            return cell("Not assessed", { muted: true });
        });
        const verifiedStates = posts
            .filter((_, index) => forHireFlags[index])
            .map((post) => post.verification === "verified");
        const mixed =
            verifiedStates.includes(true) && verifiedStates.includes(false);
        if (mixed) {
            const winners = posts.filter(
                (post, index) =>
                    forHireFlags[index] && post.verification === "verified",
            ).length;
            if (winners === 1) {
                const index = posts.findIndex(
                    (post, i) =>
                        forHireFlags[i] && post.verification === "verified",
                );
                verifiedCells[index].best = true;
            }
        }
        rows.push({
            key: "verified",
            label: "Skill verified",
            cells: verifiedCells,
            bestable: mixed,
            notComparableNote: null,
            identical: false,
        });
    }

    /* Reply speed --------------------------------------------------- */
    const replyHours = posts.map(
        (post) => post.trust?.responseTimeHours ?? null,
    );
    const replyCells = posts.map((post) =>
        cell(post.trust?.responseTimeLabel ?? "No reply data yet", {
            muted: !post.trust?.responseTimeLabel,
        }),
    );
    const missingReply = replyHours.filter((value) => value === null).length;
    let replyNote: string | null = null;
    if (missingReply > 0) {
        replyNote = `No reply data for ${missingReply} of ${posts.length}`;
    } else {
        const fastest = Math.min(...(replyHours as number[]));
        if (replyHours.filter((value) => value === fastest).length === 1) {
            replyCells[replyHours.indexOf(fastest)].best = true;
        }
    }
    rows.push({
        key: "reply",
        label: "Reply speed",
        cells: replyCells,
        bestable: missingReply === 0,
        notComparableNote: replyNote,
        identical: false,
    });

    /* Protected deals ----------------------------------------------- */
    const deals = posts.map((post) => post.signals?.deals ?? 0);
    const dealCells = deals.map((value) => cell(String(value)));
    const maxDeals = Math.max(...deals, 0);
    if (maxDeals > 0 && deals.filter((value) => value === maxDeals).length === 1) {
        dealCells[deals.indexOf(maxDeals)].best = true;
    }
    rows.push({
        key: "deals",
        label: "Protected deals started",
        cells: dealCells,
        bestable: maxDeals > 0,
        notComparableNote: null,
        identical: false,
    });

    /* Interest, deliberately not bestable: attention is not quality. */
    rows.push({
        key: "interest",
        label: "Interest",
        cells: posts.map((post) =>
            cell(
                `${post.signals?.views ?? 0} views - ${post.signals?.saves ?? 0} saves`,
            ),
        ),
        bestable: false,
        notComparableNote: null,
        identical: false,
    });

    /* Portfolio ----------------------------------------------------- */
    rows.push({
        key: "portfolio",
        label: "Portfolio",
        cells: posts.map((post) =>
            post.portfolio
                ? cell(post.portfolio.title ?? "View portfolio", {
                      href: post.portfolio.url,
                      subText: post.portfolio.availability,
                  })
                : cell("No portfolio linked", { muted: true }),
        ),
        bestable: false,
        notComparableNote: null,
        identical: false,
    });

    /* Reach / Posted / Last activity -------------------------------- */
    rows.push({
        key: "reach",
        label: "Reach",
        cells: posts.map((post) => cell(post.deliveryLabel ?? "—")),
        bestable: false,
        notComparableNote: null,
        identical: false,
    });
    rows.push({
        key: "posted",
        label: "Posted",
        cells: posts.map((post) => cell(post.postedLabel ?? "—")),
        bestable: false,
        notComparableNote: null,
        identical: false,
    });
    rows.push({
        key: "activity",
        label: "Last activity",
        cells: posts.map((post) =>
            post.signals?.lastActivityAt
                ? cell(
                      relativeLabel(
                          new Date(post.signals.lastActivityAt),
                          "",
                      ).trim(),
                  )
                : cell("No activity yet", { muted: true }),
        ),
        bestable: false,
        notComparableNote: null,
        identical: false,
    });

    /* Since you saved ----------------------------------------------- */
    const changes = buildShortlistChanges(chosen);
    rows.push({
        key: "changes",
        label: "Since you saved",
        cells: chosen.map((entry) => {
            if (!entry.snapshot) {
                return cell("Saved before change tracking", { muted: true });
            }
            const lines = changes
                .filter((change) => change.postId === entry.postId)
                .map((change) => change.line);
            return lines.length
                ? cell(lines.join(" "))
                : cell("No changes", { muted: true });
        }),
        bestable: false,
        notComparableNote: null,
        identical: false,
    });

    /* Your note, human judgement sits last, under all the evidence. */
    rows.push({
        key: "note",
        label: "Your note",
        cells: chosen.map((entry) =>
            entry.note
                ? cell(entry.note)
                : cell("No note", { muted: true }),
        ),
        bestable: false,
        notComparableNote: null,
        identical: false,
    });

    // Collapse rows that read identically across every column, this is what
    // stops a four-way compare of the same role being a wall of repeats.
    const COLLAPSE_EXEMPT = new Set(["changes", "note", "rate"]);
    let identicalCount = 0;
    for (const row of rows) {
        if (COLLAPSE_EXEMPT.has(row.key)) continue;
        if (row.cells.length < 2) continue;
        const first = row.cells[0].text;
        if (row.cells.every((c) => c.text === first)) {
            row.identical = true;
            identicalCount += 1;
        }
    }

    const categoryWord =
        posts.length && posts[0].category === "for-hire"
            ? "for-hire listings"
            : "hiring posts";
    const directionNote = rateComparable
        ? `Comparing ${posts.length} ${categoryWord}, ${
              posts[0].category === "for-hire" ? "lower rate" : "higher budget"
          } is marked Best.`
        : `Comparing ${posts.length} listings. Rates use different payment methods, so none is marked Best.`;

    return { columns, rows, directionNote, identicalCount };
};
