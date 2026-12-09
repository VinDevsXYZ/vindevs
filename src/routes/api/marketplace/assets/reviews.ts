import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@/utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";

const parseScore = (value: unknown) => {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return null;
    const score = Math.trunc(parsed);
    return score >= 1 && score <= 5 ? score : null;
};

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const purchaseId =
        typeof req.body?.purchaseId === "string" ? req.body.purchaseId.trim() : "";
    const score = parseScore(req.body?.score);
    const body =
        typeof req.body?.body === "string"
            ? sanitizeUserText(req.body.body).trim().slice(0, 1200)
            : "";

    if (!purchaseId) {
        return res.status(400).json({
            success: false,
            error: "Missing purchase id.",
        });
    }
    if (score === null) {
        return res.status(400).json({
            success: false,
            error: "Review score must be from 1 to 5.",
        });
    }
    if (body.length < 8) {
        return res.status(400).json({
            success: false,
            error: "Review must be at least 8 characters.",
        });
    }

    try {
        const purchase = await Prisma.assetPurchase.findUnique({
            where: { id: purchaseId },
            include: {
                listing: {
                    select: {
                        id: true,
                        status: true,
                    },
                },
            },
        });

        if (!purchase || purchase.buyerId !== session.user.id) {
            return res.status(404).json({
                success: false,
                error: "Purchase not found.",
            });
        }
        if (purchase.sellerId === session.user.id) {
            return res.status(400).json({
                success: false,
                error: "You cannot review your own asset.",
            });
        }
        if (purchase.status !== "HELD" && purchase.status !== "RELEASED") {
            return res.status(400).json({
                success: false,
                error: "Only completed asset purchases can be reviewed.",
            });
        }
        if (purchase.listing?.status !== "APPROVED") {
            return res.status(400).json({
                success: false,
                error: "This asset is not currently reviewable.",
            });
        }

        const review = await Prisma.assetBuyerReview.upsert({
            where: { purchaseId: purchase.id },
            update: {
                score,
                body,
                status: "PUBLISHED",
            },
            create: {
                listingId: purchase.listingId,
                purchaseId: purchase.id,
                buyerId: purchase.buyerId,
                sellerId: purchase.sellerId,
                score,
                body,
                status: "PUBLISHED",
            },
        });

        return res.json({
            success: true,
            review,
        });
    } catch (error) {
        console.error("Failed to submit asset review:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to submit review.",
        });
    }
}
