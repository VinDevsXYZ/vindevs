import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@/utils/prisma";
import {
    PromotionInputError,
    preparePromotionFromUrl,
} from "@/services/PromotedGamesService";
import { logError } from "@/utils/logger";
import { createStripePromotionCheckoutSession } from "@/services/Payments/stripe";
import { assertOfferSellable } from "@/services/Payments/offerAvailability";
import { createTicket } from "@/services/TicketService";
import { TicketType } from "@/../generated/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import { isPromotionTierKey } from "@/services/Payments/promotionTiers";

const PROMOTION_CATEGORIES = new Set(["game", "website", "other"]);

const normalizeOption = (value: unknown, allowed: Set<string>, fallback: string) => {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    return allowed.has(normalized) ? normalized : fallback;
};

const createSponsorshipTicket = async ({
    userId,
    category,
    tier,
    targetUrl,
    title,
    notes,
    promotionId,
}: {
    userId: string;
    category: string;
    tier: string;
    targetUrl: string;
    title?: string | null;
    notes?: string | null;
    promotionId?: string;
}) =>
    createTicket({
        type: TicketType.MARKETPLACE,
        title: sanitizeUserText(
            `${
                category === "game" ? "Promotion request" : "Sponsorship request"
            }: ${title?.trim() || targetUrl || category}`
        ).slice(0, 140),
        description: sanitizeUserText(
            [
                `Category: ${category}`,
                `Tier: ${tier}`,
                `Target: ${targetUrl}`,
                notes ? `Notes: ${notes}` : "",
                "Source: promotions page",
            ]
                .filter(Boolean)
                .join("\n")
        ),
        createdById: userId,
        // Every sibling report/dispute flow sets a queue. Without one these land
        // in an unrouted pile, while the page tells the buyer they were "sent to
        // sponsorships".
        assignedQueue: "sponsorships",
        // The promotion is the subject of the ticket. It used to be pasted into
        // the description as free text, where nothing could join on it.
        subjectId: promotionId ?? null,
    });

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Your session has expired. Sign in again and resubmit this form.",
        });
    }

    const category = normalizeOption(
        req.body?.category,
        PROMOTION_CATEGORIES,
        "game"
    );

    // Promotions sell a listing plus impression and click reporting that does
    // not exist yet. Until it does, a sponsorship request is routed to staff
    // instead of a checkout, the interest is captured, the money is not.
    //
    // The guard gates the paid game path, which is the one that would charge a
    // card. The website/other path takes no money at all: it only files a staff
    // ticket, so pausing it captured nothing and told the buyer their request
    // had failed. That contradicted the paragraph above it.
    const promotionsPaused =
        category === "game" ? assertOfferSellable("promoted_game") : null;
    if (promotionsPaused) {
        return res
            .status(promotionsPaused.status)
            .json(promotionsPaused.body);
    }

    // Never guess a tier: the cards pre-select weekly, so silently defaulting a
    // missing or unrecognised value to monthly would bill $30/month to a buyer
    // who was looking at a $15/week card. The requirement belongs to the paid
    // path only, while promotions are paused the tier radios render disabled,
    // so the browser omits the field entirely, and a website request is never
    // billed for anything.
    const rawTier =
        typeof req.body?.tier === "string" ? req.body.tier.trim().toLowerCase() : "";
    const tier = isPromotionTierKey(rawTier) ? rawTier : null;
    const targetUrl =
        typeof req.body?.promotionUrl === "string"
            ? req.body.promotionUrl.trim()
            : typeof req.body?.gameUrl === "string"
              ? req.body.gameUrl.trim()
              : "";
    const promotionTitle =
        typeof req.body?.promotionTitle === "string"
            ? req.body.promotionTitle.trim()
            : "";
    const notes = typeof req.body?.notes === "string" ? req.body.notes.trim() : "";

    if (!targetUrl) {
        return res.status(400).json({
            success: false,
            error: "Add the link you want to promote.",
        });
    }

    try {
        if (category !== "game") {
            const ticket = await createSponsorshipTicket({
                userId: session.user.id,
                category,
                tier: tier ?? "not billed",
                targetUrl,
                title: promotionTitle,
                notes,
            });

            return res.json({
                success: true,
                ticketId: ticket.id,
                ticketUrl: `/tickets/${ticket.id}`,
            });
        }

        if (!tier) {
            return res.status(400).json({
                success: false,
                error: "Choose how often you want to be billed, then submit again.",
            });
        }

        const gameData = await preparePromotionFromUrl(targetUrl);

        const promotion = await Prisma.gamePromotion.create({
            data: {
                ownerId: session.user.id,
                status: "PENDING_PAYMENT",
                placeId: gameData.placeId,
                universeId: gameData.universeId ?? undefined,
                gameName: gameData.gameName ?? undefined,
                creatorName: gameData.creatorName ?? undefined,
                creatorId: gameData.creatorId ?? undefined,
                activePlayers: gameData.activePlayers ?? undefined,
                visits: gameData.visits ?? undefined,
                favorites: gameData.favorites ?? undefined,
                maxPlayers: gameData.maxPlayers ?? undefined,
                gameCreatedAt: gameData.gameCreatedAt ?? undefined,
                gameUpdatedAt: gameData.gameUpdatedAt ?? undefined,
                thumbnailUrl: gameData.thumbnailUrl ?? undefined,
                statsFetchedAt: gameData.statsFetchedAt ?? undefined,
            },
        });

        // A Stripe failure used to leave the PENDING_PAYMENT row above stranded
        // forever: it renders in the owner's list and pays the Roblox refresh
        // cost on every page load, with no path to ever become ACTIVE.
        let stripeSession;
        try {
            stripeSession = await createStripePromotionCheckoutSession({
                userId: session.user.id,
                promotionId: promotion.id,
                tier,
                category,
            });
        } catch (stripeError) {
            await Prisma.gamePromotion
                .delete({ where: { id: promotion.id } })
                .catch(() => undefined);
            throw stripeError;
        }

        void createSponsorshipTicket({
            userId: session.user.id,
            category,
            tier,
            targetUrl,
            title: gameData.gameName ?? promotionTitle,
            notes,
            promotionId: promotion.id,
        }).catch((ticketError) => {
            // Silent staff-facing failure: if this breaks, requests stop
            // arriving and nobody finds out. It goes to the platform logger, not
            // to stdout.
            logError("Failed to file a promotion request ticket", ticketError, {
                promotionId: promotion.id,
                userId: session.user.id,
            });
        });

        return res.json({
            success: true,
            url: stripeSession.url,
            sessionId: stripeSession.id,
            promotionId: promotion.id,
        });
    } catch (error: unknown) {
        // Only errors that are explicitly about the buyer's input are shown to
        // the buyer. The previous version forwarded whatever Prisma, Stripe or
        // undici threw, and picked its status code by substring: a Stripe
        // "Invalid API Key provided: sk_live_…" contains "valid", so a server
        // misconfiguration was reported as a 400 the buyer had caused, with the
        // key prefix echoed into the browser.
        if (error instanceof PromotionInputError) {
            return res.status(400).json({
                success: false,
                error: error.message,
            });
        }
        logError("Failed to start promotion checkout", error, {
            userId: session.user.id,
            category,
            tier,
        });
        return res.status(500).json({
            success: false,
            // This catch also covers the non-game branch, where no Stripe call
            // exists and "checkout" would name something never attempted.
            error:
                category === "game"
                    ? "We could not start checkout. Nothing was charged. Try again shortly."
                    : "We could not send your request to staff. Try again shortly.",
        });
    }
}
