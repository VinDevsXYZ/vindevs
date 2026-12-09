import type { Request, Response } from "express";
import Configuration from "@/Configuration";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import {
    buildRobuxCheckoutUrl,
    generateRobuxOrderId,
} from "@/services/Payments/robux";

export async function POST(req: Request, res: Response) {
    if (!Configuration.thirdParty.robuxPayments.enabled) {
        return res.status(503).json({
            success: false,
            error: "Robux purchases are currently disabled.",
        });
    }

    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const packId =
        typeof req.body?.packId === "string" ? req.body.packId.trim() : "";
    if (!packId) {
        return res.status(400).json({
            success: false,
            error: "Missing packId.",
        });
    }

    const profile = await Prisma.userProfile.findUnique({
        where: { discordId: session.user.id },
        select: {
            robloxId: true,
            previousRobloxIds: true,
        },
    });

    const robloxIdRaw =
        typeof profile?.robloxId === "string" && profile.robloxId.trim().length
            ? profile.robloxId.trim()
            : "";

    if (!robloxIdRaw) {
        return res.status(403).json({
            success: false,
            error:
                "Link your Roblox account before purchasing VinTokens with Robux.",
        });
    }

    const orderId = generateRobuxOrderId(session.user.id, packId);

    let checkout:
        | {
              pack: {
                  id: string;
                  label: string;
                  tokens: number;
                  amountUsd: number;
                  tax: {
                      baseRobux: number;
                      marketplaceTaxRate: number;
                      marketplaceTaxRobux: number;
                      devexTaxRate: number;
                      devexTaxRobux: number;
                      totalRobux: number;
                  };
              };
              url: string;
          }
        | null = null;

    try {
        checkout = buildRobuxCheckoutUrl({
            packId,
            orderId,
            robloxId: robloxIdRaw,
        });
    } catch (error: any) {
        return res.status(400).json({
            success: false,
            error: error?.message ?? "Unable to prepare Robux checkout.",
        });
    }

    try {
        await Prisma.paymentTransaction.create({
            data: {
                provider: "roblox",
                providerId: orderId,
                userId: session.user.id,
                type: "vintokens",
                status: "pending",
                amountUsd: checkout.pack.amountUsd,
                vinTokens: checkout.pack.tokens,
                metadata: {
                    packId: checkout.pack.id,
                    packLabel: checkout.pack.label,
                    robloxId: robloxIdRaw,
                    requiredRobux: checkout.pack.tax.totalRobux,
                    taxBreakdown: checkout.pack.tax,
                    source: "currency_page",
                },
            },
        });
    } catch (error) {
        console.error("Failed to create Robux transaction placeholder:", error);
    }

    return res.json({
        success: true,
        orderId,
        packId: checkout.pack.id,
        packLabel: checkout.pack.label,
        vinTokens: checkout.pack.tokens,
        requiredRobux: checkout.pack.tax.totalRobux,
        taxBreakdown: checkout.pack.tax,
        purchaseUrl: checkout.url,
        warningMessage: Configuration.thirdParty.robuxPayments.warningMessage,
    });
}
