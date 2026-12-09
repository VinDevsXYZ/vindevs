import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { Prisma } from "@/utils/prisma";

// Toggle an upvote on an asset listing comment. Voters are tracked by id so a
// member can only count once; the stored count is always derived from the
// unique voter list.
export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const commentId =
        typeof req.body?.commentId === "string" ? req.body.commentId.trim() : "";
    if (!commentId) {
        return res
            .status(400)
            .json({ success: false, error: "commentId is required." });
    }

    const comment = await Prisma.assetListingComment.findFirst({
        where: { id: commentId, status: "PUBLISHED" },
        select: { id: true, upvoterIds: true },
    });
    if (!comment) {
        return res
            .status(404)
            .json({ success: false, error: "Comment not found." });
    }

    const voters = Array.isArray(comment.upvoterIds) ? comment.upvoterIds : [];
    const hasVoted = voters.includes(session.user.id);
    const nextVoters = hasVoted
        ? voters.filter((id) => id !== session.user.id)
        : [...voters, session.user.id];

    const updated = await Prisma.assetListingComment.update({
        where: { id: comment.id },
        data: { upvoterIds: nextVoters, upvotes: nextVoters.length },
        select: { upvotes: true },
    });

    return res.json({
        success: true,
        upvotes: updated.upvotes,
        upvoted: !hasVoted,
    });
}
