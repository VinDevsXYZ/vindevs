import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@/utils/prisma";
import { createTicket } from "@/services/TicketService";
import { TicketType } from "@/../generated/prisma";
import { sanitizeUserText } from "@/utils/textFilter";

const normalizeReason = (value: unknown) => {
    if (typeof value !== "string") return "";
    return sanitizeUserText(value).trim().slice(0, 500);
};

const normalizeEvidenceUrl = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim().slice(0, 400);
    if (!trimmed) return null;
    return /^https?:\/\//i.test(trimmed) ? trimmed : null;
};

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const purchaseId =
        typeof req.body?.purchaseId === "string" ? req.body.purchaseId.trim() : "";
    const listingId =
        typeof req.body?.listingId === "string" ? req.body.listingId.trim() : "";
    const reason = normalizeReason(req.body?.reason);
    const evidenceUrl = normalizeEvidenceUrl(req.body?.evidenceUrl);

    if (!reason || (!purchaseId && !listingId)) {
        return res.status(400).json({
            success: false,
            error: "Missing report target or reason.",
        });
    }

    try {
        if (purchaseId) {
            const purchase = await Prisma.assetPurchase.findUnique({
                where: { id: purchaseId },
                include: {
                    listing: true,
                },
            });
            if (!purchase || purchase.buyerId !== session.user.id) {
                return res.status(404).json({
                    success: false,
                    error: "Purchase not found.",
                });
            }
            if (purchase.status === "REFUNDED" || purchase.status === "CANCELLED") {
                return res.status(400).json({
                    success: false,
                    error: "This purchase is already closed.",
                });
            }
            const disputeDeadline = new Date(
                purchase.createdAt.getTime() + 7 * 24 * 60 * 60 * 1000
            );
            if (Date.now() > disputeDeadline.getTime()) {
                return res.status(400).json({
                    success: false,
                    error: "Refund disputes must be opened within 7 days of purchase.",
                });
            }

            if (purchase.disputeTicketId) {
                return res.json({
                    success: true,
                    ticketId: purchase.disputeTicketId,
                });
            }

            const listingTitle = purchase.listing?.title ?? "Asset purchase";
            const ticket = await createTicket({
                type: TicketType.MARKETPLACE,
                title: `Asset dispute: ${listingTitle}`,
                description: `Purchase ID: ${purchase.id}\nListing: ${purchase.listingId}\nReason: ${reason}`,
                createdById: session.user.id,
                subjectId: purchase.sellerId,
                assignedQueue: "asset-dispute",
                turnOwnerId: session.user.id,
            });

            await Prisma.assetPurchase.update({
                where: { id: purchase.id },
                data: {
                    status: "DISPUTED",
                    disputeTicketId: ticket.id,
                },
            });

            return res.json({
                success: true,
                ticketId: ticket.id,
            });
        }

        const listing = await Prisma.assetListing.findUnique({
            where: { id: listingId },
            select: {
                id: true,
                title: true,
                sellerId: true,
            },
        });
        if (!listing) {
            return res.status(404).json({
                success: false,
                error: "Asset listing not found.",
            });
        }
        if (listing.sellerId === session.user.id) {
            return res.status(400).json({
                success: false,
                error: "You cannot report your own listing.",
            });
        }

        const ticket = await createTicket({
            type: TicketType.USER_REPORT,
            title: `Asset listing report: ${listing.title ?? listing.id}`,
            description: [
                `Listing ID: ${listing.id}`,
                `Reporter: ${session.user.id}`,
                `Seller: ${listing.sellerId}`,
                `Reason: ${reason}`,
                evidenceUrl ? `Evidence: ${evidenceUrl}` : null,
            ]
                .filter(Boolean)
                .join("\n"),
            createdById: session.user.id,
            subjectId: listing.sellerId,
            assignedQueue: "asset-listing-report",
            turnOwnerId: session.user.id,
        });

        return res.json({
            success: true,
            ticketId: ticket.id,
        });
    } catch (error) {
        console.error("Failed to submit asset report:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to submit asset report.",
        });
    }
}
