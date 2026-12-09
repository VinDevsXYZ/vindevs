/**
 * "Not for me" on a shortlist suggestion.
 *
 * Recorded as a MarketplaceMatchPreference with response "HIDE", note the
 * enum is MarketplaceMatchResponse { YES NO HIDE }; "MATCH_NO" is a
 * MarketplaceSignalType and would silently fail validation here.
 *
 * Side effect worth knowing: fetchMarketplaceMatches also hides any post with
 * a preference row. That is harmless, it returns [] for buyers anyway, but
 * it means a dismissal is product-wide, not shortlist-local.
 */
import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@utils/prisma";
import { getPremiumState } from "@/services/PremiumService";

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const premium = await getPremiumState(session.user.id).catch(() => ({
        active: false,
    }));
    if (!premium?.active) {
        return res.status(403).json({
            success: false,
            error: "Premium subscription required for the shortlist.",
        });
    }

    const postId =
        typeof req.body?.postId === "string" ? req.body.postId.trim() : "";
    if (!postId) {
        return res.status(400).json({ success: false, error: "Missing postId." });
    }

    await (Prisma as any).marketplaceMatchPreference.upsert({
        where: { userId_postId: { userId: session.user.id, postId } },
        update: { response: "HIDE" },
        create: { userId: session.user.id, postId, response: "HIDE" },
    });

    return res.json({ success: true, dismissed: true });
}
