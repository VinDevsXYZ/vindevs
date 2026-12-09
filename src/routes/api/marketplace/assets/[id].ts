import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { fetchAssetListingById } from "@/services/AssetMarketplaceService";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { Prisma } from "@/utils/prisma";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { sanitizeOptionalText } from "@/utils/textFilter";
import { container } from "@sapphire/framework";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";

const normalizeSignedPreview = (url?: string | null) => {
    if (!url) return null;
    if (url.startsWith("/api/media/assets/previews")) {
        return signMediaPath(url);
    }
    return url;
};

export async function GET(req: Request, res: Response) {
    const listingId = req.params.id;
    if (!listingId) {
        return res.status(400).json({ success: false, error: "Missing listing id." });
    }

    try {
        const listing = await fetchAssetListingById(listingId);
        if (!listing) {
            return res.status(404).json({
                success: false,
                error: "Asset listing not found.",
            });
        }
        const session = resolveSessionFromRequest(req);
        const isOwner = session?.user.id === listing.sellerId;
        if (listing.status !== "APPROVED" && !isOwner) {
            return res.status(404).json({
                success: false,
                error: "Asset listing not found.",
            });
        }

        return res.json({
            success: true,
            listing: {
                id: listing.id,
                title: listing.title,
                description: listing.description,
                shortDescription: listing.shortDescription,
                status: listing.status,
                overallStatus: resolveMarketplaceStatus(listing.status, {
                    reviewStarted: Boolean(listing.reviews?.length),
                }),
                priceUsd: listing.priceUsd,
                compareAtUsd: listing.compareAtUsd,
                sku: listing.sku,
                category: listing.category,
                assetType: listing.assetType,
                tags: listing.tags ?? [],
                contributors: listing.contributors ?? [],
                consentStatement: listing.consentStatement ?? null,
                thumbnailUrl: normalizeSignedPreview(listing.thumbnailUrl),
                previewModelUrl: listing.previewModelUrl,
                watermarkText: listing.watermarkText,
                watermarkUrl: listing.watermarkUrl,
                // A Discord snowflake, and this read is public: only the owner
                // (who already knows it) ever receives it.
                ...(isOwner ? { sellerId: listing.sellerId } : {}),
                media: (listing.media ?? []).map((item) => ({
                    id: item.id,
                    url: normalizeSignedPreview(item.url),
                    caption: item.caption,
                })),
                files: isOwner
                    ? (listing.files ?? []).map((file) => ({
                          id: file.id,
                          fileName: file.fileName,
                          originalName: file.originalName,
                          size: file.size,
                          mimeType: file.mimeType,
                      }))
                    : [],
            },
        });
    } catch (error) {
        console.error("Failed to fetch asset listing:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to fetch asset listing.",
        });
    }
}

export async function DELETE(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const listingId = req.params.id;
    if (!listingId) {
        return res.status(400).json({
            success: false,
            error: "Missing listing id.",
        });
    }

    const listing = await Prisma.assetListing.findUnique({
        where: { id: listingId },
        include: { deliveries: true },
    });
    if (!listing) {
        return res.status(404).json({
            success: false,
            error: "Asset listing not found.",
        });
    }

    const isOwner = listing.sellerId === session.user.id;
    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const canModerateListing = isSuperuser || hasDepartment(access, "marketplace");
    if (!isOwner && !canModerateListing) {
        return res.status(403).json({
            success: false,
            error: "You do not have permission to remove this listing.",
        });
    }

    const reason =
        sanitizeOptionalText(
            typeof req.body?.reason === "string" ? req.body.reason : null
        ) ??
        (isOwner ? "Removed by seller from portfolio." : "Removed by marketplace staff.");

    let removedCount = 0;
    for (const delivery of listing.deliveries ?? []) {
        try {
            const channel =
                container.client.channels.cache.get(delivery.channelId) ??
                (await container.client.channels.fetch(delivery.channelId));
            if (channel?.isThread()) {
                await channel.delete("Asset listing removed").catch(() => null);
                removedCount += 1;
            } else if (channel?.isTextBased()) {
                const message = await channel.messages
                    .fetch(delivery.messageId)
                    .catch(() => null);
                if (message) {
                    await message.delete().catch(() => null);
                    removedCount += 1;
                }
            }
        } catch (error) {
            console.warn(
                `Failed to remove asset delivery ${delivery.messageId}:`,
                error
            );
        }
    }

    try {
        await Prisma.$transaction([
            Prisma.assetDelivery.deleteMany({
                where: { listingId },
            }),
            Prisma.assetListing.update({
                where: { id: listingId },
                data: {
                    status: "SUSPENDED",
                    rejectedAt: new Date(),
                    rejectionReason: reason,
                },
            }),
        ]);
        return res.json({
            success: true,
            removedCount,
        });
    } catch (error) {
        console.error("Failed to remove asset listing:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to remove asset listing.",
        });
    }
}
