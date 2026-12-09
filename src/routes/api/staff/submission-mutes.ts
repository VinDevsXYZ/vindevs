import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    hasDepartments,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { Prisma } from "@/utils/prisma";
import ms from "ms";

const normalizeScope = (value: unknown) => {
    const normalized = String(value || "").toLowerCase();
    if (normalized === "portfolio") return "portfolio";
    return "marketplace";
};

const parseDuration = (value: unknown) => {
    if (!value || typeof value !== "string") return null;
    const trimmed = value.trim().toLowerCase();
    if (!trimmed.length) return null;
    if (trimmed === "perm" || trimmed === "permanent") {
        return ms("365d");
    }
    const parsed = ms(trimmed as ms.StringValue);
    return parsed && Number.isFinite(parsed) ? parsed : null;
};

const ensureStaffAccess = async (userId: string, scope: "portfolio" | "marketplace") => {
    if (canManageVinDevsStaff(userId)) return true;
    const access = await resolveStaffAccessSnapshot(userId);
    if (scope === "portfolio") {
        return hasDepartments(access, ["marketplace", "admissions_evaluators"]);
    }
    return hasDepartment(access, "marketplace");
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const scope = normalizeScope(req.query.scope);
    const hasAccess = await ensureStaffAccess(session.user.id, scope);
    if (!hasAccess) {
        return res.status(403).json({ success: false, error: "Staff access required." });
    }

    const now = new Date();
    const where =
        scope === "portfolio"
            ? { portfolioMuteUntil: { gt: now } }
            : { marketplaceMuteUntil: { gt: now } };

    const records = await Prisma.userProfile.findMany({
        where,
        select: {
            discordId: true,
            marketplaceMuteUntil: true,
            marketplaceMuteReason: true,
            marketplaceMuteById: true,
            portfolioMuteUntil: true,
            portfolioMuteReason: true,
            portfolioMuteById: true,
        },
        take: 200,
    });

    const payload = records.map((record) => {
        const isPortfolio = scope === "portfolio";
        return {
            userId: record.discordId,
            scope,
            until: isPortfolio ? record.portfolioMuteUntil : record.marketplaceMuteUntil,
            reason: isPortfolio ? record.portfolioMuteReason : record.marketplaceMuteReason,
            byId: isPortfolio ? record.portfolioMuteById : record.marketplaceMuteById,
        };
    });

    return res.json({ success: true, mutes: payload });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const scope = normalizeScope(req.body?.scope);
    const hasAccess = await ensureStaffAccess(session.user.id, scope);
    if (!hasAccess) {
        return res.status(403).json({ success: false, error: "Staff access required." });
    }

    const targetId = typeof req.body?.userId === "string" ? req.body.userId.trim() : "";
    const reason =
        typeof req.body?.reason === "string"
            ? req.body.reason.trim().slice(0, 240)
            : null;
    const action = String(req.body?.action || "set").toLowerCase();

    if (!targetId) {
        return res.status(400).json({ success: false, error: "Missing userId." });
    }

    if (canManageVinDevsStaff(targetId)) {
        return res.status(403).json({
            success: false,
            error: "Superusers cannot be moderated.",
        });
    }

    if (action === "clear") {
        const cleared = await Prisma.userProfile.upsert({
            where: { discordId: targetId },
            update:
                scope === "portfolio"
                    ? {
                          portfolioMuteUntil: null,
                          portfolioMuteReason: null,
                          portfolioMuteById: null,
                      }
                    : {
                          marketplaceMuteUntil: null,
                          marketplaceMuteReason: null,
                          marketplaceMuteById: null,
                      },
            create: { discordId: targetId },
        });
        return res.json({ success: true, cleared: cleared.discordId });
    }

    const durationMs = parseDuration(req.body?.duration);
    if (!durationMs || durationMs < ms("5m")) {
        return res.status(400).json({
            success: false,
            error: "Provide a mute duration of at least 5 minutes (e.g., 2h, 3d).",
        });
    }

    const until = new Date(Date.now() + durationMs);
    const updated = await Prisma.userProfile.upsert({
        where: { discordId: targetId },
        update:
            scope === "portfolio"
                ? {
                      portfolioMuteUntil: until,
                      portfolioMuteReason: reason,
                      portfolioMuteById: session.user.id,
                  }
                : {
                      marketplaceMuteUntil: until,
                      marketplaceMuteReason: reason,
                      marketplaceMuteById: session.user.id,
                  },
        create: {
            discordId: targetId,
            ...(scope === "portfolio"
                ? {
                      portfolioMuteUntil: until,
                      portfolioMuteReason: reason,
                      portfolioMuteById: session.user.id,
                  }
                : {
                      marketplaceMuteUntil: until,
                      marketplaceMuteReason: reason,
                      marketplaceMuteById: session.user.id,
                  }),
        },
    });

    return res.json({
        success: true,
        userId: updated.discordId,
        scope,
        until,
    });
}
