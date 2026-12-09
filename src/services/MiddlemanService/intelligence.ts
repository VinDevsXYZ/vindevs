import { Prisma } from "@utils/prisma";

export type MarketIntelligence = {
    sample: number;
    averageUsd: number;
    medianUsd: number;
    suggestedLowUsd: number;
    suggestedHighUsd: number;
    disputeRatePct: number;
    verdict: "below" | "in_range" | "above" | "unknown";
};

const parseUsd = (value: string | null | undefined): number | null => {
    if (!value) return null;
    const match = String(value).replace(/,/g, "").match(/\d+(?:\.\d+)?/);
    if (!match) return null;
    const n = Number(match[0]);
    return Number.isFinite(n) && n > 0 ? n : null;
};

const percentile = (sorted: number[], q: number) => {
    if (!sorted.length) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * q)));
    return sorted[idx];
};

/**
 * Price distribution across approved marketplace listings plus historical
 * protected cases, and the share of cases that ended in dispute. Deterministic
 * (no LLM), so it renders instantly.
 *
 * Callers that omit `category` get a platform-wide band, NOT a like-for-like
 * comparison, say so wherever it is rendered rather than calling it
 * "comparable deals".
 */
export const computeMarketIntelligence = async (opts?: {
    category?: string | null;
    currentValueUsd?: number | null;
}): Promise<MarketIntelligence> => {
    const [posts, cases] = await Promise.all([
        Prisma.marketplacePost.findMany({
            where: {
                post_status: { in: ["Approved", "Live", "Completed"] },
                ...(opts?.category ? { post_category: opts.category } : {}),
            },
            select: { payment_usd: true },
            take: 600,
        }),
        Prisma.middlemanCase.findMany({
            where: { paymentAmountUsd: { gt: 0 } },
            select: { paymentAmountUsd: true,
            dealStage: true, status: true, paymentStatus: true },
            take: 600,
        }),
    ]);

    const values = posts
        .map((p) => parseUsd(p.payment_usd))
        .filter((n): n is number => n != null)
        .concat(
            cases
                .map((c) => c.paymentAmountUsd)
                .filter((n): n is number => typeof n === "number" && n > 0)
        )
        .sort((a, b) => a - b);

    const sample = values.length;
    const averageUsd = sample
        ? Math.round(values.reduce((a, b) => a + b, 0) / sample)
        : 0;
    const medianUsd = Math.round(percentile(values, 0.5));
    const suggestedLowUsd = Math.round(percentile(values, 0.25));
    const suggestedHighUsd = Math.round(percentile(values, 0.75));

    const disputed = cases.filter(
        (c) =>
            String(c.paymentStatus ?? "").toUpperCase() === "DISPUTED" ||
            (c.status === "CANCELLED" &&
                !String(
                    (c as { dealStage?: string | null }).dealStage ?? ""
                ).trim())
    ).length;
    const disputeRatePct = cases.length
        ? Math.round((disputed / cases.length) * 100)
        : 0;

    const current = opts?.currentValueUsd ?? null;
    const verdict: MarketIntelligence["verdict"] =
        !sample || !current
            ? "unknown"
            : current < suggestedLowUsd
              ? "below"
              : current > suggestedHighUsd
                ? "above"
                : "in_range";

    return {
        sample,
        averageUsd,
        medianUsd,
        suggestedLowUsd,
        suggestedHighUsd,
        disputeRatePct,
        verdict,
    };
};

export type CreatorMatch = {
    authorId: string;
    title: string | null;
    category: string | null;
    role: string | null;
    priceUsd: string | null;
    priceRobux: string | null;
    dealCount: number;
    score: number;
    postId: string;
};

/**
 * Categorical "best match", filter listings to the requested category/role
 * first (fast), then rank by completed-deal volume and recency. This is the
 * pre-filter the AI hand-off would sit on top of, so matching stays instant.
 */
export const findCreatorMatches = async (input: {
    category?: string | null;
    role?: string | null;
    query?: string | null;
    limit?: number;
}): Promise<CreatorMatch[]> => {
    const q = (input.query ?? "").trim();
    const posts = await Prisma.marketplacePost.findMany({
        where: {
            post_status: { in: ["Approved", "Live"] },
            ...(input.category ? { post_category: input.category } : {}),
            ...(input.role ? { post_role: input.role } : {}),
            ...(q
                ? {
                      OR: [
                          { post_title: { contains: q, mode: "insensitive" } },
                          { post_description: { contains: q, mode: "insensitive" } },
                      ],
                  }
                : {}),
        },
        orderBy: [{ dealCount: "desc" }, { lastActivityAt: "desc" }],
        take: input.limit ?? 12,
        select: {
            post_id: true,
            author_id: true,
            post_title: true,
            post_category: true,
            post_role: true,
            payment_usd: true,
            payment_robux: true,
            dealCount: true,
            saveCount: true,
            viewCount: true,
        },
    });

    return posts.map((p) => ({
        authorId: p.author_id,
        postId: p.post_id,
        title: p.post_title,
        category: p.post_category,
        role: p.post_role,
        priceUsd: p.payment_usd,
        priceRobux: p.payment_robux,
        dealCount: p.dealCount,
        score:
            p.dealCount * 10 +
            Math.min(50, p.saveCount ?? 0) +
            Math.min(20, Math.round((p.viewCount ?? 0) / 20)),
    }));
};
