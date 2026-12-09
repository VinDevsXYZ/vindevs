import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";

// Saves the profile's OWN identity text (headline + about/description). These
// fields live on UserProfile and are fully separate from the portfolio.
const clampText = (value: unknown, max: number): string | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, max) : null;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const headline = clampText(body.headline, 120);
    const about = clampText(body.about, 2000);

    try {
        await Prisma.userProfile.upsert({
            where: { discordId: session.user.id },
            create: {
                discordId: session.user.id,
                profileHeadline: headline,
                profileAboutText: about,
            },
            update: {
                profileHeadline: headline,
                profileAboutText: about,
            },
        });
        return res.json({ success: true, headline, about });
    } catch (error) {
        console.error("Failed to update profile identity:", error);
        return res
            .status(500)
            .json({ success: false, error: "Failed to save your profile." });
    }
}
