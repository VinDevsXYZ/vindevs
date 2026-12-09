import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@/utils/prisma";
import { hasDepartment, resolveStaffAccessSnapshot } from "@/services/StaffService/permissions";
import { recordGrowthEvent } from "@/community/telemetry";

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

    const requestId = req.params.id;
    if (!requestId) {
        return res.status(400).json({
            success: false,
            error: "Missing payout request id.",
        });
    }

    const action =
        typeof req.body?.action === "string" ? req.body.action.trim().toLowerCase() : "";
    const notes =
        typeof req.body?.notes === "string"
            ? req.body.notes.trim().slice(0, 750)
            : "";
    if (action === "reject" && notes.length < 4) {
        return res.status(400).json({
            success: false,
            error: "Add a short reviewer note when rejecting payout requests.",
        });
    }

    try {
        const request = await Prisma.assetPayoutRequest.findUnique({
            where: { id: requestId },
        });
        if (!request) {
            return res.status(404).json({
                success: false,
                error: "Payout request not found.",
            });
        }

        // mark-paid operates on an APPROVED request; approve/reject only on a
        // PENDING one.
        if (action !== "mark-paid" && request.status !== "PENDING") {
            return res.status(400).json({
                success: false,
                error: "This payout request is already reviewed.",
            });
        }

        if (action === "approve") {
            const updated = await Prisma.$transaction(async (tx) => {
                const seller = await tx.userProfile.findUnique({
                    where: { discordId: request.sellerId },
                    select: { assetBalanceUsd: true },
                });
                if (!seller) {
                    throw new Error("Seller profile not found.");
                }
                const balance = seller.assetBalanceUsd ?? 0;
                if (balance < request.amountUsd) {
                    throw new Error("Seller balance is lower than the request amount.");
                }

                await tx.userProfile.update({
                    where: { discordId: request.sellerId },
                    data: {
                        assetBalanceUsd: {
                            decrement: request.amountUsd,
                        },
                    },
                });

                // Approval creates the OBLIGATION, not the payment. paidAt is
                // no longer stamped here: the old flow marked the seller paid
                // at the moment of approval, before any money moved, so paidAt
                // recorded an assertion. The payout row below becomes PAID only
                // when the mark-paid action supplies the transfer reference.
                await tx.sellerPayout.create({
                    data: {
                        payeeId: request.sellerId,
                        amountUsd: request.amountUsd,
                        source: "asset_balance",
                        payoutRequestId: request.id,
                        method:
                            request.payoutMethod === "ROBUX" ? "robux" : null,
                        status: "PROCESSING",
                        approvedBy: session.user.id,
                        notes: notes || null,
                    },
                });

                return tx.assetPayoutRequest.update({
                    where: { id: requestId },
                    data: {
                        status: "APPROVED",
                        reviewerId: session.user.id,
                        reviewNotes: notes || null,
                        reviewedAt: new Date(),
                    },
                });
            });

            return res.json({ success: true, request: updated });
        }

        if (action === "mark-paid") {
            const providerReference =
                typeof req.body?.providerReference === "string"
                    ? req.body.providerReference.trim().slice(0, 200)
                    : "";
            if (providerReference.length < 4) {
                return res.status(400).json({
                    success: false,
                    error: "Provide the transfer reference (PayPal transaction id, Robux payout id, …) that proves the money moved.",
                });
            }
            // Find the PROCESSING payout for this request; the request itself
            // must already be approved.
            if (request.status !== "APPROVED") {
                return res.status(409).json({
                    success: false,
                    error: "Approve the payout first, then mark it paid with its transfer reference.",
                });
            }
            const payout = await Prisma.sellerPayout.findFirst({
                where: { payoutRequestId: request.id, status: "PROCESSING" },
                orderBy: { createdAt: "desc" },
            });
            if (!payout) {
                return res.status(404).json({
                    success: false,
                    error: "No processing payout found for this request.",
                });
            }
            const paidAt = new Date();
            await Prisma.$transaction(async (tx) => {
                await tx.sellerPayout.update({
                    where: { id: payout.id },
                    data: {
                        status: "PAID",
                        providerReference,
                        paidAt,
                    },
                });
                await tx.assetPayoutRequest.update({
                    where: { id: request.id },
                    data: { paidAt },
                });
            });
            void recordGrowthEvent({
                userId: request.sellerId,
                type: "REVENUE",
                feature: "ASSET_MARKETPLACE",
                revenueFeature: "ASSET_MARKETPLACE",
                action: "payout_completed",
                valueUsd: -request.amountUsd,
                currency: "USD",
                metadata: {
                    payoutRequestId: request.id,
                    payoutId: payout.id,
                },
            }).catch(() => null);
            return res.json({ success: true, paidAt: paidAt.toISOString() });
        }

        if (action === "reject") {
            const updated = await Prisma.assetPayoutRequest.update({
                where: { id: requestId },
                data: {
                    status: "REJECTED",
                    reviewerId: session.user.id,
                    reviewNotes: notes || null,
                    reviewedAt: new Date(),
                },
            });
            return res.json({ success: true, request: updated });
        }

        return res.status(400).json({
            success: false,
            error: "Unknown action.",
        });
    } catch (error) {
        console.error("Failed to update asset payout request:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to update payout request.",
        });
    }
}
