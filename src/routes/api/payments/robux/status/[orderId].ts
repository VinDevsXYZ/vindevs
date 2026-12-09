import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";

const asObject = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const orderId =
        typeof req.params.orderId === "string" ? req.params.orderId.trim() : "";
    if (!orderId) {
        return res.status(400).json({
            success: false,
            error: "Missing order id.",
        });
    }

    const transaction = await Prisma.paymentTransaction.findFirst({
        where: {
            provider: "roblox",
            userId: session.user.id,
            providerId: orderId,
        },
    });

    if (!transaction) {
        return res.status(404).json({
            success: false,
            error: "Robux order not found.",
        });
    }

    const metadata = asObject(transaction.metadata);
    const reviewNote =
        typeof metadata.reviewNote === "string"
            ? metadata.reviewNote
            : typeof metadata.reviewerNote === "string"
            ? metadata.reviewerNote
            : null;

    return res.json({
        success: true,
        orderId,
        status: transaction.status,
        type: transaction.type,
        vinTokens: transaction.vinTokens ?? null,
        amountUsd: transaction.amountUsd ?? null,
        requiredRobux:
            typeof metadata.requiredRobux === "number"
                ? metadata.requiredRobux
                : null,
        reviewNote,
        updatedAt: transaction.updatedAt,
    });
}
