import type { Request, Response } from "express";
import Configuration from "@/Configuration";
import { Prisma } from "@utils/prisma";
import { creditVinTokens } from "@/services/ExperienceService";
import { resolvePackForRobuxConfirmation } from "@/services/Payments/robux";

const readBearerToken = (header: string | undefined) => {
    if (!header) return null;
    const [scheme, token] = header.split(" ");
    if (!scheme || !token) return null;
    if (scheme.toLowerCase() !== "bearer") return null;
    return token.trim() || null;
};

const asObject = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

export async function POST(req: Request, res: Response) {
    const configuredToken = Configuration.thirdParty.robuxPayments.webhookSecret;
    if (!configuredToken) {
        return res.status(503).json({
            success: false,
            error: "Robux webhook integration is not configured.",
        });
    }

    const bearerToken = readBearerToken(req.headers.authorization);
    if (!bearerToken || bearerToken !== configuredToken) {
        return res.status(401).json({
            success: false,
            error: "Unauthorized Robux confirmation request.",
        });
    }

    const receiptIdRaw = String(req.body?.receiptId ?? "").trim();
    const orderIdRaw = String(req.body?.orderId ?? "").trim();
    const robloxUserIdRaw = Number(req.body?.robloxUserId);
    const packIdRaw =
        typeof req.body?.packId === "string" ? req.body.packId.trim() : "";
    const gamePassIdRaw =
        typeof req.body?.gamePassId === "string"
            ? req.body.gamePassId.trim()
            : "";
    const amountRobuxRaw = Number(req.body?.amountRobux);
    const requiresStaffReview = Boolean(
        Configuration.thirdParty.robuxPayments.requireStaffReview
    );

    if (!receiptIdRaw) {
        return res.status(400).json({
            success: false,
            error: "receiptId is required for idempotency.",
        });
    }

    if (!Number.isFinite(robloxUserIdRaw) || robloxUserIdRaw <= 0) {
        return res.status(400).json({
            success: false,
            error: "Invalid robloxUserId.",
        });
    }

    const pack = resolvePackForRobuxConfirmation({
        packId: packIdRaw || null,
        gamePassId: gamePassIdRaw || null,
    });
    if (!pack) {
        return res.status(400).json({
            success: false,
            error: "Unable to resolve VinToken pack from this purchase.",
        });
    }

    const requiredRobux = pack.tax.totalRobux;
    if (Number.isFinite(amountRobuxRaw) && amountRobuxRaw + 1e-6 < requiredRobux) {
        return res.status(400).json({
            success: false,
            error: "Robux amount does not meet the required total for this pack.",
            requiredRobux,
        });
    }

    const robloxIdString = String(Math.floor(robloxUserIdRaw));
    const linkedProfile = await Prisma.userProfile.findFirst({
        where: {
            OR: [
                { robloxId: robloxIdString },
                { previousRobloxIds: { has: robloxIdString } },
            ],
        },
        select: {
            discordId: true,
        },
    });

    if (!linkedProfile?.discordId) {
        return res.status(404).json({
            success: false,
            error: "No linked VinDevs account found for this Roblox user.",
        });
    }

    const receiptProviderId = `robux_receipt_${receiptIdRaw}`;
    const existingByReceipt = await Prisma.paymentTransaction.findUnique({
        where: { providerId: receiptProviderId },
    });

    if (existingByReceipt?.status === "completed") {
        return res.json({
            success: true,
            duplicate: true,
            transactionId: existingByReceipt.id,
            userId: existingByReceipt.userId,
        });
    }
    if (existingByReceipt?.status === "pending_review") {
        return res.json({
            success: true,
            duplicate: true,
            pendingReview: true,
            transactionId: existingByReceipt.id,
            userId: existingByReceipt.userId,
            requiredRobux,
            amountRobux: Number.isFinite(amountRobuxRaw)
                ? amountRobuxRaw
                : requiredRobux,
        });
    }

    const existingByOrder = orderIdRaw
        ? await Prisma.paymentTransaction.findUnique({
              where: { providerId: orderIdRaw },
          })
        : null;
    const initialStatus = requiresStaffReview ? "pending_review" : "processing";

    const transaction = await Prisma.paymentTransaction.upsert({
        where: {
            providerId: existingByReceipt?.providerId ?? receiptProviderId,
        },
        update: {
            userId: linkedProfile.discordId,
            type: "vintokens",
            status: initialStatus,
            amountUsd: pack.amountUsd,
            vinTokens: pack.tokens,
            metadata: {
                ...asObject(existingByReceipt?.metadata),
                orderId: orderIdRaw || null,
                receiptId: receiptIdRaw,
                robloxUserId: robloxIdString,
                gamePassId: gamePassIdRaw || pack.gamePassId || null,
                packId: pack.id,
                packLabel: pack.label,
                amountRobux: Number.isFinite(amountRobuxRaw)
                    ? amountRobuxRaw
                    : requiredRobux,
                requiredRobux,
                taxBreakdown: pack.tax,
            },
        },
        create: {
            provider: "roblox",
            providerId: receiptProviderId,
            userId: linkedProfile.discordId,
            type: "vintokens",
            status: initialStatus,
            amountUsd: pack.amountUsd,
            vinTokens: pack.tokens,
            metadata: {
                orderId: orderIdRaw || null,
                receiptId: receiptIdRaw,
                robloxUserId: robloxIdString,
                gamePassId: gamePassIdRaw || pack.gamePassId || null,
                packId: pack.id,
                packLabel: pack.label,
                amountRobux: Number.isFinite(amountRobuxRaw)
                    ? amountRobuxRaw
                    : requiredRobux,
                requiredRobux,
                taxBreakdown: pack.tax,
            },
        },
    });

    const syncOrderStatus = async (
        status: "pending_review" | "processing" | "completed" | "failed",
        metadataPatch: Record<string, unknown> = {}
    ) => {
        if (!existingByOrder || existingByOrder.id === transaction.id) return;
        await Prisma.paymentTransaction
            .update({
                where: { id: existingByOrder.id },
                data: {
                    status,
                    metadata: {
                        ...asObject(existingByOrder.metadata),
                        reconciledTo: transaction.id,
                        receiptId: receiptIdRaw,
                        ...metadataPatch,
                    },
                },
            })
            .catch(() => null);
    };

    if (existingByOrder && existingByOrder.id !== transaction.id) {
        await syncOrderStatus(initialStatus, {
            awaitingStaffReview: requiresStaffReview,
        });
    }

    if (requiresStaffReview) {
        return res.json({
            success: true,
            pendingReview: true,
            transactionId: transaction.id,
            userId: linkedProfile.discordId,
            vinTokensQueued: pack.tokens,
            requiredRobux,
            amountRobux: Number.isFinite(amountRobuxRaw)
                ? amountRobuxRaw
                : requiredRobux,
            message:
                "Robux purchase verified and queued for staff review before VinTokens are credited.",
        });
    }

    try {
        const result = await creditVinTokens(linkedProfile.discordId, pack.tokens);
        const completed = await Prisma.paymentTransaction.update({
            where: { id: transaction.id },
            data: {
                status: "completed",
                metadata: {
                    ...asObject(transaction.metadata),
                    creditedVinTokens: pack.tokens,
                    balanceAfter: result.vinTokens,
                    confirmedAt: new Date().toISOString(),
                },
            },
        });
        await syncOrderStatus("completed", {
            creditedVinTokens: pack.tokens,
            balanceAfter: result.vinTokens,
            confirmedAt:
                typeof completed.updatedAt?.toISOString === "function"
                    ? completed.updatedAt.toISOString()
                    : new Date().toISOString(),
        });

        return res.json({
            success: true,
            transactionId: transaction.id,
            userId: linkedProfile.discordId,
            vinTokensAdded: pack.tokens,
            requiredRobux,
            amountRobux: Number.isFinite(amountRobuxRaw)
                ? amountRobuxRaw
                : requiredRobux,
        });
    } catch (error: any) {
        console.error("Failed to process Robux VinToken confirmation:", error);
        const failureMessage = error?.message ?? "Unknown error";
        await Prisma.paymentTransaction
            .update({
                where: { id: transaction.id },
                data: {
                    status: "failed",
                    metadata: {
                        ...asObject(transaction.metadata),
                        error: failureMessage,
                    },
                },
            })
            .catch(() => null);
        await syncOrderStatus("failed", { error: failureMessage });

        return res.status(500).json({
            success: false,
            error: failureMessage ?? "Failed to credit VinTokens from Robux.",
        });
    }
}
