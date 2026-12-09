import Configuration from "@/Configuration";
import { Prisma } from "@utils/prisma";
import {
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
} from "discord.js";
import { resolveAccentColor } from "@/services/MarketplaceService/utils/resolveAccentColor";

type MarketplacePreviewPost = {
    author_id: string;
    premium_colour?: string | null;
    portfolioUrl?: string | null;
    post_thumbnail?: string | null;
    attachedPortfolio?: {
        slug?: string | null;
    } | null;
};

const normalizeUrl = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
    return trimmed;
};

const normalizeBaseUrl = (value: string) => value.replace(/\/+$/, "");

export const resolveMarketplacePortfolioUrl = async (
    post: MarketplacePreviewPost
) => {
    const explicitUrl = normalizeUrl(post.portfolioUrl);
    if (explicitUrl) return explicitUrl;

    const baseUrl = normalizeBaseUrl(Configuration.webApp.baseUrl);
    let portfolioSlug = post.attachedPortfolio?.slug ?? null;
    if (!portfolioSlug) {
        const fallbackPortfolio = await Prisma.portfolio.findFirst({
            where: {
                discordId: post.author_id,
                status: "Approved",
                isPublic: true,
            },
            orderBy: { updatedAt: "desc" },
            select: { slug: true },
        });
        portfolioSlug = fallbackPortfolio?.slug ?? null;
    }

    return baseUrl && portfolioSlug
        ? `${baseUrl}/portfolios/${portfolioSlug}`
        : null;
};

export const buildMarketplacePreviewMediaGallery = (
    url: string | null | undefined
) => {
    const normalizedUrl = normalizeUrl(url);
    if (!normalizedUrl) return null;

    return new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
            .setURL(normalizedUrl)
            .setDescription("Marketplace listing image")
    );
};

export const resolveMarketplacePreviewAccent = (
    premiumColour?: string | null,
    fallback = 0x626c7d
) => {
    return resolveAccentColor(premiumColour) ?? fallback;
};
