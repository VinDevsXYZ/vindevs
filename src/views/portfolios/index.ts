import { createCsrfToken } from "@/services/AuthService/csrf";
import { sanitizeUserText } from "@/utils/textFilter";
import { MOON_SCORE_MAX, normalizeMoonScore } from "@/utils/moonRating";
import { Prisma } from "@utils/prisma";
import type {
    CreatorDirectory,
    DirectoryPortfolio,
} from "@contracts/portfolios";
import { absoluteUrl } from "../_context";
import type { ViewLoader } from "../_types";

type DirectoryRow = DirectoryPortfolio<Date> & { discordId: string };

export const load: ViewLoader<CreatorDirectory<Date>> = async (ctx) => {
    const session = ctx.session;
    let portfolios: DirectoryRow[] = [];
    try {
        const result = await Prisma.portfolio.findMany({
            where: {
                isPublic: true,
                status: "Approved",
            },
            take: 60,
            orderBy: {
                publishedAt: "desc",
            },
            include: {
                _count: {
                    select: { likes: true },
                },
            },
        });

        // Older portfolios carry keystroke fragments from a fixed wizard bug
        // ("ro", "rob", "robl" next to "roblox"); drop strict prefixes of a
        // longer sibling at read time so chips stay clean until each
        // portfolio's next save rewrites its data.
        const dropPrefixFragments = (items: string[]) =>
            items.filter((item, index) => {
                const lower = item.trim().toLowerCase();
                if (!lower) return false;
                return !items.some(
                    (other, otherIndex) =>
                        otherIndex !== index &&
                        other.trim().length > item.trim().length &&
                        other.trim().toLowerCase().startsWith(lower),
                );
            });

        portfolios = result.map((item) => ({
            id: item.id,
            discordId: item.discordId,
            title: sanitizeUserText(item.title ?? "Untitled Portfolio"),
            slug: item.slug,
            tagline: item.tagline ? sanitizeUserText(item.tagline) : null,
            bio: item.bio ? sanitizeUserText(item.bio) : null,
            focusAreas: dropPrefixFragments(item.focusAreas ?? []).map(
                (entry) => sanitizeUserText(entry),
            ),
            primaryTools: (item.primaryTools ?? []).map((entry) =>
                sanitizeUserText(entry),
            ),
            availability: item.availability
                ? sanitizeUserText(item.availability)
                : null,
            rateCard: item.rateCard ? sanitizeUserText(item.rateCard) : null,
            thumbnailUrl:
                (item as { thumbnailUrl?: string | null }).thumbnailUrl ?? null,
            likes: item._count?.likes ?? 0,
            liked: false,
            publishedAt: item.publishedAt ?? item.updatedAt ?? null,
            decorationAccent: null,
            moonAverage: null,
            moonCount: 0,
        }));
    } catch (error) {
        portfolios = [];
    }

    // Deal-completion proof: moon ratings from COMPLETED protected deals where
    // the portfolio owner was the developer. Semantics must stay exact, a
    // looser join inflates ratings.
    const ownerIds = Array.from(
        new Set(portfolios.map((entry) => entry.discordId)),
    );
    if (ownerIds.length) {
        const moonRatings = await Prisma.middlemanCaseRating
            .findMany({
                where: {
                    targetId: { in: ownerIds },
                    case: {
                        status: "COMPLETED",
                        developerId: { in: ownerIds },
                    },
                },
                select: {
                    targetId: true,
                    score: true,
                    case: {
                        select: {
                            developerId: true,
                        },
                    },
                },
            })
            .catch(() => []);

        const aggregate = new Map<string, { total: number; count: number }>();
        moonRatings.forEach((entry) => {
            if (entry.case?.developerId !== entry.targetId) return;
            const current = aggregate.get(entry.targetId) ?? {
                total: 0,
                count: 0,
            };
            current.total += normalizeMoonScore(entry.score);
            current.count += 1;
            aggregate.set(entry.targetId, current);
        });
        portfolios.forEach((portfolio) => {
            const record = aggregate.get(portfolio.discordId);
            if (!record || !record.count) return;
            portfolio.moonAverage = Number(
                (record.total / record.count).toFixed(2),
            );
            portfolio.moonCount = record.count;
        });
    }

    // Per-viewer like state so hearts arrive already lit.
    if (session?.user.id && portfolios.length) {
        const likes = await Prisma.portfolioLike
            .findMany({
                where: {
                    userId: session.user.id,
                    portfolioId: { in: portfolios.map((entry) => entry.id) },
                },
                select: { portfolioId: true },
            })
            .catch(() => []);
        const likedIds = new Set(likes.map((entry) => entry.portfolioId));
        portfolios.forEach((portfolio) => {
            portfolio.liked = likedIds.has(portfolio.id);
        });
    }

    const focusCounts = new Map<string, number>();
    portfolios.forEach((portfolio) => {
        portfolio.focusAreas.forEach((focus) => {
            const key = focus.trim();
            if (!key) return;
            focusCounts.set(key, (focusCounts.get(key) ?? 0) + 1);
        });
    });
    const topFocusAreas = Array.from(focusCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([label]) => label);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Creators",
                description:
                    "Staff-approved Roblox developer portfolios with ratings from completed protected deals, current availability, and open for-hire listings.",
                navActive: "/portfolios",
                bodyClassName: "portfolios-index",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: { url: absoluteUrl(ctx, "/portfolios") },
            },
            data: {
                portfolios: portfolios.map(
                    ({ discordId: _discordId, ...entry }) => entry,
                ),
                topFocusAreas,
                ratingScale: MOON_SCORE_MAX,
                csrfToken:
                    session && ctx.surface === "api"
                        ? createCsrfToken(session.id)
                        : undefined,
            },
        },
    };
};
