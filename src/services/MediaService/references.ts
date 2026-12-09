import { Prisma } from "@/utils/prisma";

const normalizePath = (value: string) => value.split("?")[0]?.trim() || "";

export const isOwnedMediaReferenceInUse = async (
    userId: string,
    rawPath: string
) => {
    const mediaPath = normalizePath(rawPath);
    if (!mediaPath) return false;

    const [assetMedia, assetListing, profile, portfolios] = await Promise.all([
        Prisma.assetMedia.findFirst({
            where: {
                url: mediaPath,
                listing: { sellerId: userId },
            },
            select: { id: true },
        }),
        Prisma.assetListing.findFirst({
            where: {
                sellerId: userId,
                OR: [
                    { thumbnailUrl: mediaPath },
                    { watermarkUrl: mediaPath },
                ],
            },
            select: { id: true },
        }),
        Prisma.userProfile.findFirst({
            where: { discordId: userId, profileBannerUrl: mediaPath },
            select: { discordId: true },
        }),
        Prisma.portfolio.findMany({
            where: { discordId: userId },
            select: {
                thumbnailUrl: true,
                highlightVideoUrl: true,
                customLayout: true,
                media: {
                    where: { url: mediaPath },
                    take: 1,
                    select: { id: true },
                },
            },
        }),
    ]);

    return Boolean(
        assetMedia ||
            assetListing ||
            profile ||
            portfolios.some(
                (portfolio) =>
                    portfolio.thumbnailUrl === mediaPath ||
                    portfolio.highlightVideoUrl === mediaPath ||
                    portfolio.media.length > 0 ||
                    JSON.stringify(portfolio.customLayout ?? null).includes(mediaPath)
            )
    );
};
