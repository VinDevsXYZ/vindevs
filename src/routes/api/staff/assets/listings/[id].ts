import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { reviewAssetListing } from "@/services/AssetMarketplaceService";
import { sanitizeOptionalText } from "@/utils/textFilter";
import { Prisma } from "@/utils/prisma";
import { container } from "@sapphire/framework";
import Colours from "@utils/Colours";
import { buildAssetListingPreview } from "@/services/AssetMarketplaceService/discord";
import GenerateLogEmbed from "@/services/MarketplaceService/functions/Posts/GenerateLogEmbed";
import { fetchMarketplaceLogChannel } from "@/services/MarketplaceService/functions/PostManager";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { getDecorationConfig } from "@/services/ExperienceService";
import { isPremiumActive } from "@/services/PremiumService";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const isAuthorized = isSuperuser || hasDepartment(access, "marketplace");
    if (!isAuthorized) {
        return res.status(403).json({
            success: false,
            error: "Marketplace staff access required.",
        });
    }

    const listingId = req.params.id;
    if (!listingId) {
        return res.status(400).json({
            success: false,
            error: "Missing listing id.",
        });
    }

    const action =
        typeof req.body?.action === "string"
            ? req.body.action.trim().toLowerCase()
            : null;

    if (action === "remove") {
        const reason = sanitizeOptionalText(
            typeof req.body?.reason === "string" ? req.body.reason : null
        );
        if (!reason) {
            return res.status(400).json({
                success: false,
                error: "Removal reason is required.",
            });
        }

        const listing = await Prisma.assetListing.findUnique({
            where: { id: listingId },
            include: {
                deliveries: true,
                seller: {
                    select: {
                        premiumAccess: true,
                        premiumExpiresAt: true,
                        activeMarketplaceDecoration: true,
                        decorationInventory: true,
                    },
                },
            },
        });
        if (!listing) {
            return res.status(404).json({
                success: false,
                error: "Asset listing not found.",
            });
        }
        if (isHiddenGuildId(listing.sourceGuildId)) {
            return res.status(404).json({
                success: false,
                error: "Asset listing not found.",
            });
        }

        const isSeniorMarketplace =
            access.isSuperuser ||
            access.departments.some(
                (entry) =>
                    entry.key === "marketplace" &&
                    (entry.rank === "department_leader" ||
                        entry.rank === "team_leader" ||
                        entry.rank === "management" ||
                        entry.rank === "senior") &&
                    (!listing.sourceGuildId ||
                        !entry.guildId ||
                        entry.guildId === listing.sourceGuildId)
            );

        if (!isSeniorMarketplace) {
            return res.status(403).json({
                success: false,
                error: "Senior marketplace staff access required.",
            });
        }

        let removedCount = 0;
        for (const delivery of listing.deliveries ?? []) {
            try {
                const channel =
                    container.client.channels.cache.get(delivery.channelId) ??
                    (await container.client.channels.fetch(delivery.channelId));
                if (channel?.isThread()) {
                    await channel.delete("Asset listing removed");
                    removedCount += 1;
                } else if (channel?.isTextBased()) {
                    const message = await channel.messages
                        .fetch(delivery.messageId)
                        .catch(() => null);
                    if (message) {
                        await message.delete();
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

        await Prisma.assetDelivery.deleteMany({
            where: { listingId },
        });

        await Prisma.assetListing.update({
            where: { id: listingId },
            data: {
                status: "SUSPENDED",
                rejectedAt: new Date(),
                rejectionReason: reason,
            },
        });

        const logGuildId =
            listing.sourceGuildId ??
            (typeof req.body?.guildId === "string" ? req.body.guildId : null);
        const logEmbed = GenerateLogEmbed({
            title: "ASSET REMOVED",
            colourOverride: Colours.Orange.Aerospace,
            additionalFields: [
                {
                    name: "REMOVED BY",
                    value: `${session.user.username} (${session.user.id})`,
                },
                {
                    name: "REMOVAL REASON",
                    value: reason,
                },
                {
                    name: "LISTING ID",
                    value: listing.id,
                },
                {
                    name: "SELLER",
                    value: listing.sellerId,
                },
            ],
        });
        const decorationId = listing.seller?.activeMarketplaceDecoration ?? null;
        const decoration = decorationId ? getDecorationConfig(decorationId) : null;
        const inventory = Array.isArray(listing.seller?.decorationInventory)
            ? listing.seller.decorationInventory
            : [];
        const activeDecoration =
            decoration &&
            inventory.includes(decoration.id) &&
            (!decoration.requiresPremium || isPremiumActive(listing.seller))
                ? {
                      label: decoration.label,
                      accent: decoration.accent,
                  }
                : null;
        const preview = buildAssetListingPreview({
            id: listing.id,
            title: listing.title ?? "Untitled Asset",
            description: listing.description ?? "",
            priceUsd: listing.priceUsd ?? null,
            category: listing.category ?? null,
            assetType: listing.assetType ?? null,
            sellerId: listing.sellerId,
            decoration: activeDecoration,
        });
        const centralLog = await sendStaffLog(
            "marketplace",
            {
                components: [logEmbed, ...preview],
                flags: "IsComponentsV2",
            },
            { sourceGuildId: logGuildId }
        );
        if (!centralLog.delivered) {
            const logChannel = logGuildId
                ? await fetchMarketplaceLogChannel(logGuildId)
                : null;
            if (logChannel?.isTextBased()) {
                await logChannel.send({
                    components: [logEmbed, ...preview],
                    flags: "IsComponentsV2",
                });
            }
        }

        return res.json({
            success: true,
            removedCount,
        });
    }

    const decisionRaw =
        typeof req.body?.decision === "string"
            ? req.body.decision.trim().toUpperCase()
            : "";
    const decision =
        decisionRaw === "APPROVED" ||
        decisionRaw === "REJECTED" ||
        decisionRaw === "REQUIRES_CHANGES"
            ? decisionRaw
            : null;

    if (!decision) {
        return res.status(400).json({
            success: false,
            error: "Invalid review decision.",
        });
    }

    const notes = sanitizeOptionalText(
        typeof req.body?.notes === "string" ? req.body.notes : null
    );

    try {
        const result = await reviewAssetListing({
            listingId,
            reviewerId: session.user.id,
            decision,
            notes: notes ?? null,
        });

        return res.json({
            success: true,
            status: result.status,
            overallStatus: resolveMarketplaceStatus(result.status, {
                reviewerId: session.user.id,
            }),
        });
    } catch (error) {
        console.error("Failed to review asset listing:", error);
        return res.status(400).json({
            success: false,
            error:
                error instanceof Error && error.message
                    ? error.message
                    : "Failed to review asset listing.",
        });
    }
}
