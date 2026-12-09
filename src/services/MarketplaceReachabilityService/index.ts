import { Prisma } from "@/utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";

export type PublicPortfolioReference = {
    id: string;
    discordId: string;
    slug: string;
    title: string;
    tagline: string | null;
    availability: string | null;
    rateCard: string | null;
    url: string;
    thumbnailUrl: string | null;
};

export const fetchPublicPortfolioReferences = async (
    userIds: string[]
): Promise<Map<string, PublicPortfolioReference>> => {
    const uniqueUserIds = Array.from(
        new Set(userIds.map((userId) => userId.trim()).filter(Boolean))
    );
    if (!uniqueUserIds.length) {
        return new Map();
    }

    const portfolios = await Prisma.portfolio.findMany({
        where: {
            discordId: { in: uniqueUserIds },
            isPublic: true,
            status: "Approved",
        },
        orderBy: [{ publishedAt: "desc" }, { updatedAt: "desc" }],
        select: {
            id: true,
            discordId: true,
            slug: true,
            title: true,
            tagline: true,
            availability: true,
            rateCard: true,
            thumbnailUrl: true,
        },
    });

    const directory = new Map<string, PublicPortfolioReference>();
    portfolios.forEach((portfolio) => {
        if (directory.has(portfolio.discordId)) return;
        directory.set(portfolio.discordId, {
            id: portfolio.id,
            discordId: portfolio.discordId,
            slug: portfolio.slug,
            title: sanitizeUserText(portfolio.title ?? "Creator portfolio"),
            tagline: portfolio.tagline
                ? sanitizeUserText(portfolio.tagline)
                : null,
            availability: portfolio.availability
                ? sanitizeUserText(portfolio.availability)
                : null,
            rateCard: portfolio.rateCard
                ? sanitizeUserText(portfolio.rateCard)
                : null,
            url: `/portfolios/${encodeURIComponent(portfolio.slug)}`,
            thumbnailUrl:
                portfolio.thumbnailUrl &&
                /^https?:\/\//i.test(portfolio.thumbnailUrl)
                    ? portfolio.thumbnailUrl
                    : null,
        });
    });

    return directory;
};

export const fetchPublicPortfolioReference = async (userId: string) => {
    const directory = await fetchPublicPortfolioReferences([userId]);
    return directory.get(userId) ?? null;
};
