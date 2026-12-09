import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    loadGuildProfile,
    saveGuildProfile,
} from "@/services/GuildProfileService";

const isGuildOwner = (session: any, guildId: string) =>
    Boolean(
        session?.guilds?.some(
            (guild: { id: string; owner?: boolean }) =>
                guild.id === guildId && Boolean(guild.owner)
        )
    );

export async function GET(req: Request, res: Response) {
    const guildId = req.params.id;
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guild id." });
    }
    const profile = await loadGuildProfile(guildId);
    return res.json({ success: true, profile });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const guildId = req.params.id;
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guild id." });
    }

    const canEdit =
        isGuildOwner(session, guildId) || canManageVinDevsStaff(session.user.id);
    if (!canEdit) {
        return res
            .status(403)
            .json({ success: false, error: "Guild owner access required." });
    }

    const payload = req.body ?? {};
    const profile = await saveGuildProfile(guildId, {
        heroTitle: payload.heroTitle,
        heroBlurb: payload.heroBlurb,
        overview: payload.overview,
        highlights: payload.highlights,
        images: payload.images,
        links: payload.links,
        updatedBy: session.user.id,
    });

    return res.json({ success: true, profile });
}
