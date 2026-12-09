import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@utils/prisma";
import {
    MARKETPLACE_BOOKMARK_LIMIT,
    recordMarketplaceHistory,
} from "@/services/MarketplaceService/userData";
import { recordMarketplaceSignal } from "@/services/MarketplaceSignalService";
import {
    getPremiumState,
} from "@/services/PremiumService";
import { appendVisibleGuildFieldFilters } from "@/services/GuildVisibilityService";
import { fetchMarketplacePostById } from "@/services/MarketplaceService/web";
import {
    buildSavedSnapshot,
    isPassReason,
    NOTE_MAX_LENGTH,
} from "@/services/MarketplaceService/shortlist";

const withVisibleGuildScope = (where: Record<string, unknown>) =>
    appendVisibleGuildFieldFilters(where, ["guildId", "sourceGuildId"]) as any;

const ensurePremium = async (userId: string) => {
    const premium = await getPremiumState(userId).catch(() => ({
        active: false,
    }));
    if (!premium?.active) {
        throw new Error("Premium subscription required for bookmarks.");
    }
};

export async function GET(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const premium = await getPremiumState(session.user.id).catch(() => ({
        active: false,
    }));
    if (!premium?.active) {
        return res.status(403).json({
            success: false,
            error: "Premium subscription required for bookmarks.",
        });
    }

    const bookmarks = await Prisma.marketplaceBookmark.findMany({
        where: { userId: session.user.id },
        orderBy: { createdAt: "desc" },
        select: { postId: true, createdAt: true },
    });

    const bookmarkPostIds = Array.from(
        new Set(bookmarks.map((entry) => entry.postId).filter(Boolean))
    );
    const visiblePostIds = bookmarkPostIds.length
        ? new Set(
              (
                  await Prisma.marketplacePost.findMany({
                      where: withVisibleGuildScope({
                          post_id: { in: bookmarkPostIds },
                      }),
                      select: { post_id: true },
                  })
              ).map((entry) => entry.post_id)
          )
        : new Set<string>();

    return res.json({
        success: true,
        bookmarks: bookmarks.filter((entry) => visiblePostIds.has(entry.postId)),
    });
}

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    try {
        await ensurePremium(session.user.id);
    } catch (error: any) {
        return res.status(403).json({ success: false, error: error?.message ?? "Premium required." });
    }

    const postId =
        typeof req.body?.postId === "string" ? req.body.postId.trim() : "";
    if (!postId) {
        return res.status(400).json({
            success: false,
            error: "Missing postId.",
        });
    }

    const post = await Prisma.marketplacePost.findFirst({
        where: withVisibleGuildScope({
            post_id: postId,
            post_status: "Approved",
        }),
        select: { post_id: true },
    });

    if (!post) {
        return res.status(404).json({
            success: false,
            error: "Marketplace post not found.",
        });
    }

    const existingCount = await Prisma.marketplaceBookmark.count({
        where: { userId: session.user.id },
    });
    if (existingCount >= MARKETPLACE_BOOKMARK_LIMIT) {
        return res.status(400).json({
            success: false,
            error: `Shortlist is full at ${MARKETPLACE_BOOKMARK_LIMIT}. Pass on one to add another.`,
        });
    }

    // Capture listing state at save time. MarketplacePost is overwritten in
    // place on edit and MarketplaceHistoryEntry keeps status transitions only,
    // so this is the only record of what the buyer actually saved. A snapshot
    // failure must not block the save.
    const snapshot = await fetchMarketplacePostById(postId)
        .then((view) => (view ? buildSavedSnapshot(view, "Approved") : null))
        .catch(() => null);

    await Prisma.marketplaceBookmark.upsert({
        where: {
            userId_postId: {
                userId: session.user.id,
                postId,
            },
        },
        update: snapshot ? { savedSnapshot: snapshot as any } : {},
        create: {
            userId: session.user.id,
            postId,
            ...(snapshot ? { savedSnapshot: snapshot as any } : {}),
        },
    });
    await recordMarketplaceHistory(session.user.id, postId, "bookmarked");
    await recordMarketplaceSignal({
        postId,
        signalType: "SAVE",
        actorId: session.user.id,
        metadata: { source: "bookmark" },
    }).catch((error) =>
        console.error("Failed to record bookmark signal:", error)
    );

    return res.json({
        success: true,
        bookmarked: true,
    });
}

export async function DELETE(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const postId =
        typeof req.body?.postId === "string" ? req.body.postId.trim() : "";
    if (!postId) {
        return res.status(400).json({
            success: false,
            error: "Missing postId.",
        });
    }

    await Prisma.marketplaceBookmark.deleteMany({
        where: { userId: session.user.id, postId },
    });
    await recordMarketplaceHistory(session.user.id, postId, "bookmark_removed");

    return res.json({
        success: true,
        bookmarked: false,
    });
}

/**
 * Shortlist mutations that are not save/unsave.
 *
 * `pass` is deliberately NOT a delete: a passed listing stays saved, leaves the
 * active shortlist and the lens, and still informs the suggester (two price
 * passes tell it the buyer's ceiling). Nothing here destroys a row.
 */
export async function PATCH(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    try {
        await ensurePremium(session.user.id);
    } catch (error: any) {
        return res.status(403).json({
            success: false,
            error: error?.message ?? "Premium required.",
        });
    }

    const postId =
        typeof req.body?.postId === "string" ? req.body.postId.trim() : "";
    const action =
        typeof req.body?.action === "string" ? req.body.action.trim() : "";
    if (!postId || !action) {
        return res
            .status(400)
            .json({ success: false, error: "Missing postId or action." });
    }

    const existing = await Prisma.marketplaceBookmark.findFirst({
        where: { userId: session.user.id, postId },
        select: { id: true },
    });
    if (!existing) {
        return res
            .status(404)
            .json({ success: false, error: "Not on your shortlist." });
    }

    const applyUpdate = async (data: Record<string, unknown>) => {
        await Prisma.marketplaceBookmark.update({
            where: { id: existing.id },
            data: data as any,
        });
    };

    if (action === "note") {
        const raw = typeof req.body?.note === "string" ? req.body.note : "";
        const note = raw.trim().slice(0, NOTE_MAX_LENGTH);
        await applyUpdate({ note: note || null });
        return res.json({ success: true, note: note || null });
    }

    if (action === "pass") {
        const reason = isPassReason(req.body?.reason)
            ? req.body.reason
            : null;
        await applyUpdate({ passedAt: new Date(), passedReason: reason });
        return res.json({ success: true, passed: true, reason });
    }

    if (action === "unpass") {
        await applyUpdate({ passedAt: null, passedReason: null });
        return res.json({ success: true, passed: false });
    }

    if (action === "rebaseline") {
        // "Got it" on a change row: re-stamp the baseline so the same change
        // is not reported forever. If the listing is no longer readable the
        // baseline is left alone rather than being wiped.
        const view = await fetchMarketplacePostById(postId).catch(() => null);
        if (!view) {
            return res.status(404).json({
                success: false,
                error: "That listing is no longer available.",
            });
        }
        await applyUpdate({
            savedSnapshot: buildSavedSnapshot(view, "Approved") as any,
        });
        return res.json({ success: true, rebaselined: true });
    }

    return res
        .status(400)
        .json({ success: false, error: `Unknown action: ${action}` });
}
