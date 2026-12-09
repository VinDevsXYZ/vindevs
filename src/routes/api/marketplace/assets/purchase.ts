import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@/utils/prisma";
import { createStripeAssetCheckoutSession } from "@/services/Payments/stripe";

const normalizeListingIds = (input: unknown) => {
    if (Array.isArray(input)) {
        return input
            .map((value) => String(value))
            .filter(Boolean);
    }
    if (typeof input === "string") {
        return input
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean);
    }
    return [];
};

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const listingIds = Array.from(new Set(normalizeListingIds(req.body?.items)));
    if (!listingIds.length) {
        return res.status(400).json({
            success: false,
            error: "Select at least one asset.",
        });
    }

    try {
        const listings = await Prisma.assetListing.findMany({
            where: {
                id: { in: listingIds },
                status: "APPROVED",
            },
        });

        if (listings.length !== listingIds.length) {
            return res.status(404).json({
                success: false,
                error: "One or more assets could not be found.",
            });
        }

        const disallowed = listings.find((listing) => listing.sellerId === session.user.id);
        if (disallowed) {
            return res.status(400).json({
                success: false,
                error: "You cannot purchase your own asset.",
            });
        }

        // Refuse to sell what the buyer already owns. Fulfillment skips
        // creating a second AssetPurchase row but still marks the payment
        // completed, so without this check the buyer is charged again and
        // receives nothing at all.
        const ownedPurchases = await Prisma.assetPurchase.findMany({
            where: {
                listingId: { in: listingIds },
                buyerId: session.user.id,
            },
            select: { listingId: true, status: true },
        });
        // A refunded purchase is no longer owned, so it may be bought again.
        const ownedListingIds = new Set(
            ownedPurchases
                .filter(
                    (purchase) =>
                        String(purchase.status ?? "").toUpperCase() !== "REFUNDED"
                )
                .map((purchase) => purchase.listingId)
        );
        if (ownedListingIds.size) {
            const ownedTitles = listings
                .filter((listing) => ownedListingIds.has(listing.id))
                .map((listing) => listing.title ?? "Asset");
            return res.status(409).json({
                success: false,
                alreadyOwned: [...ownedListingIds],
                error:
                    ownedTitles.length === 1
                        ? `You already own ${ownedTitles[0]}. Download it from your library instead of buying it again.`
                        : `You already own: ${ownedTitles.join(", ")}. Download them from your library instead of buying them again.`,
            });
        }

        const missingPrice = listings.find((listing) => !listing.priceUsd);
        if (missingPrice) {
            return res.status(400).json({
                success: false,
                error: "One or more assets do not have USD pricing yet.",
            });
        }

        const items = listings.map((listing) => ({
            id: listing.id,
            title: listing.title ?? "Asset",
            description: listing.shortDescription ?? listing.description ?? null,
            amountUsd: listing.priceUsd ?? 0,
        }));

        const stripeSession = await createStripeAssetCheckoutSession({
            userId: session.user.id,
            items,
        });

        return res.json({
            success: true,
            url: stripeSession.url,
            sessionId: stripeSession.id,
        });
    } catch (error) {
        console.error("Failed to process asset purchase:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to process asset purchase.",
        });
    }
}
