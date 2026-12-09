import type { Request, Response } from "express";
import { Prisma } from "@utils/prisma";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const portfolioId = req.params.id;
    if (!portfolioId) {
        return res.status(400).json({ success: false, error: "Missing portfolio id." });
    }

    const portfolio = await Prisma.portfolio.findUnique({ where: { id: portfolioId } });
    if (!portfolio) {
        return res.status(404).json({ success: false, error: "Portfolio not found." });
    }

    const existing = await Prisma.portfolioLike.findUnique({
        where: {
            portfolioId_userId: {
                portfolioId,
                userId: session.user.id,
            },
        },
    });

    if (existing) {
        await Prisma.portfolioLike.delete({ where: { id: existing.id } });
    } else {
        await Prisma.portfolioLike.create({
            data: {
                portfolioId,
                userId: session.user.id,
            },
        });
    }

    const likeCount = await Prisma.portfolioLike.count({
        where: { portfolioId },
    });

    return res.json({
        success: true,
        liked: !existing,
        likes: likeCount,
    });
}
