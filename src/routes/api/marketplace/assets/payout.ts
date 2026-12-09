import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@/utils/prisma";
import Configuration from "@/Configuration";
import {
    isRobloxUserInGroup,
    resolveRobuxPayoutGroup,
} from "@/services/Payments/robuxGroup";

const MIN_PAYOUT_USD = 10;
const PAYOUT_METHODS = ["usd", "robux"] as const;

const parsePayoutMethod = (value: unknown) => {
    if (typeof value !== "string") return "usd";
    const normalized = value.trim().toLowerCase();
    return PAYOUT_METHODS.find((entry) => entry === normalized) ?? "usd";
};

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const payoutMethod = parsePayoutMethod(req.body?.method);

    try {
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const [profile, pendingRequest, disputeCount, recentDispute] = await Promise.all([
            Prisma.userProfile.findUnique({
                where: { discordId: session.user.id },
                select: { assetBalanceUsd: true, robloxId: true },
            }),
            Prisma.assetPayoutRequest.findFirst({
                where: { sellerId: session.user.id, status: "PENDING" },
                orderBy: { requestedAt: "desc" },
            }),
            Prisma.assetPurchase.count({
                where: { sellerId: session.user.id, status: "DISPUTED" },
            }),
            Prisma.assetPurchase.findFirst({
                where: {
                    sellerId: session.user.id,
                    disputeTicketId: { not: null },
                    updatedAt: { gt: sevenDaysAgo },
                },
                select: { id: true },
            }),
        ]);

        if (!profile) {
            return res.status(404).json({
                success: false,
                error: "Profile not found.",
            });
        }

        if (pendingRequest) {
            return res.status(400).json({
                success: false,
                error: "You already have a pending payout request.",
            });
        }

        if (disputeCount > 0) {
            return res.status(400).json({
                success: false,
                error: "Payouts are locked while disputes are open.",
            });
        }

        if (recentDispute) {
            return res.status(400).json({
                success: false,
                error: "Payouts require 7 days with no disputes.",
            });
        }

        const balance = profile.assetBalanceUsd ?? 0;
        if (balance < MIN_PAYOUT_USD) {
            return res.status(400).json({
                success: false,
                error: `A minimum of $${MIN_PAYOUT_USD.toFixed(2)} is required to request a payout.`,
            });
        }

        const amountUsd = Number(balance.toFixed(2));
        let robuxAmount: number | null = null;
        let payoutRobloxId: string | null = null;
        let payoutGroupId: string | null = null;
        let groupMembershipVerified = false;

        if (payoutMethod === "robux") {
            const payoutGroup = resolveRobuxPayoutGroup();
            if (!payoutGroup?.groupId) {
                return res.status(503).json({
                    success: false,
                    error:
                        "Robux payouts are not configured yet. Ask staff to set a payout group first.",
                });
            }
            const linkedRobloxId =
                typeof profile.robloxId === "string" ? profile.robloxId.trim() : "";
            if (!linkedRobloxId) {
                return res.status(400).json({
                    success: false,
                    error:
                        "Link your Roblox account before requesting a Robux payout.",
                });
            }

            if (Configuration.thirdParty.robuxPayments.requireGroupMembershipForPayout) {
                const isMember = await isRobloxUserInGroup({
                    robloxUserId: linkedRobloxId,
                    groupId: payoutGroup.groupId,
                });
                if (!isMember) {
                    return res.status(400).json({
                        success: false,
                        error:
                            "Join the Roblox payout group before requesting Robux payout.",
                        joinGroupUrl: payoutGroup.groupUrl,
                    });
                }
                groupMembershipVerified = true;
            }

            const usdPerRobux = Math.max(
                0.0001,
                Configuration.thirdParty.robuxPayments.usdPerRobux ?? 0.0035
            );
            robuxAmount = Math.max(1, Math.ceil(amountUsd / usdPerRobux));
            payoutRobloxId = linkedRobloxId;
            payoutGroupId = payoutGroup.groupId;
        }

        const request = await Prisma.assetPayoutRequest.create({
            data: {
                sellerId: session.user.id,
                amountUsd,
                payoutMethod: payoutMethod === "robux" ? "ROBUX" : "USD",
                robuxAmount,
                robloxId: payoutRobloxId,
                robloxGroupId: payoutGroupId,
                groupMembershipVerified,
            },
        });

        return res.json({
            success: true,
            request,
            method: payoutMethod,
            robuxAmount,
            message:
                payoutMethod === "robux"
                    ? "Robux payout request submitted for staff review."
                    : "Paycheck request submitted for staff review.",
        });
    } catch (error) {
        console.error("Failed to create asset payout request:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to create payout request.",
        });
    }
}
