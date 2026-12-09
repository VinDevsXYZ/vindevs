import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { releaseAssetPurchase } from "@/services/AssetMarketplaceService";
import { Prisma } from "@/utils/prisma";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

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
    const isAuthorized =
        isSuperuser ||
        hasDepartment(access, "marketplace") ||
        hasDepartment(access, "scam_investigation");
    if (!isAuthorized) {
        return res.status(403).json({
            success: false,
            error: "Marketplace or Scam Investigation access required.",
        });
    }

    const purchaseId = req.params.id;
    if (!purchaseId) {
        return res.status(400).json({
            success: false,
            error: "Missing purchase id.",
        });
    }

    const action =
        typeof req.body?.action === "string" ? req.body.action.trim().toLowerCase() : "";
    const revokeLicense =
        typeof req.body?.revokeLicense === "boolean"
            ? req.body.revokeLicense
            : typeof req.body?.revokeLicense === "string"
            ? req.body.revokeLicense.toLowerCase() === "true"
            : false;

    try {
        const purchase = await Prisma.assetPurchase.findUnique({
            where: { id: purchaseId },
            include: { listing: true },
        });
        if (!purchase) {
            return res.status(404).json({
                success: false,
                error: "Purchase not found.",
            });
        }

        const hasMarketplace = hasDepartment(access, "marketplace");
        const hasScam = hasDepartment(access, "scam_investigation");

        if (action === "claim_marketplace") {
            if (purchase.status !== "DISPUTED" && !isSuperuser) {
                return res.status(400).json({
                    success: false,
                    error: "Only disputes can be claimed.",
                });
            }
            if (!hasMarketplace && !isSuperuser) {
                return res.status(403).json({
                    success: false,
                    error: "Marketplace staff access required.",
                });
            }
            const updated = await Prisma.assetPurchase.update({
                where: { id: purchaseId },
                data: {
                    disputeClaimedMarketplaceId:
                        purchase.disputeClaimedMarketplaceId ?? session.user.id,
                    disputeClaimedMarketplaceAt:
                        purchase.disputeClaimedMarketplaceAt ?? new Date(),
                },
            });
            return res.json({ success: true, purchase: updated });
        }

        if (action === "claim_scam") {
            if (purchase.status !== "DISPUTED" && !isSuperuser) {
                return res.status(400).json({
                    success: false,
                    error: "Only disputes can be claimed.",
                });
            }
            if (!hasScam && !isSuperuser) {
                return res.status(403).json({
                    success: false,
                    error: "Scam Investigation access required.",
                });
            }
            const updated = await Prisma.assetPurchase.update({
                where: { id: purchaseId },
                data: {
                    disputeClaimedScamId:
                        purchase.disputeClaimedScamId ?? session.user.id,
                    disputeClaimedScamAt:
                        purchase.disputeClaimedScamAt ?? new Date(),
                },
            });
            return res.json({ success: true, purchase: updated });
        }

        if (purchase.status !== "DISPUTED" && !isSuperuser) {
            return res.status(400).json({
                success: false,
                error: "This purchase is not in dispute.",
            });
        }

        if (
            !isSuperuser &&
            (!purchase.disputeClaimedMarketplaceId ||
                !purchase.disputeClaimedScamId)
        ) {
            return res.status(400).json({
                success: false,
                error:
                    "Both Marketplace and Scam Investigation must claim the dispute before resolution.",
            });
        }

        if (action === "refund") {
            if (!hasMarketplace && !hasScam && !isSuperuser) {
                return res.status(403).json({
                    success: false,
                    error: "Marketplace or Scam Investigation access required.",
                });
            }
            const updated = await releaseAssetPurchase({
                purchaseId,
                releaseToSeller: false,
            });

            if (revokeLicense) {
                await Prisma.assetSellerLicense.updateMany({
                    where: { sellerId: updated.sellerId },
                    data: { status: "REVOKED", reviewedAt: new Date() },
                });
            }

            return res.json({ success: true, purchase: updated });
        }

        if (action === "release") {
            if (!hasMarketplace && !hasScam && !isSuperuser) {
                return res.status(403).json({
                    success: false,
                    error: "Marketplace or Scam Investigation access required.",
                });
            }
            const updated = await releaseAssetPurchase({
                purchaseId,
                releaseToSeller: true,
            });
            return res.json({ success: true, purchase: updated });
        }

        return res.status(400).json({
            success: false,
            error: "Unknown action.",
        });
    } catch (error) {
        console.error("Failed to update asset purchase:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to update asset purchase.",
        });
    }
}
