import type { Request, Response } from "express";
import { PermissionFlagsBits } from "discord.js";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { fetchDiscordMember } from "@/services/secondProfileService";
import {
    createGiveaway,
    normalizeAlphaNumeric,
    resolveSchedule,
    type PromotionScope,
} from "@/services/PromotionService";
import { getChannelDirectory } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

const scopeMap: Record<string, PromotionScope> = {
    local: "LOCAL",
    global: "GLOBAL",
    limit_to: "LIMITED",
};

const toNumber = (value: unknown) => {
    const numeric =
        typeof value === "number"
            ? value
            : typeof value === "string"
              ? Number.parseInt(value, 10)
              : NaN;
    return Number.isFinite(numeric) ? numeric : null;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Login required." });
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const canAccessActivities =
        hasDepartment(access, "community_representatives") ||
        hasDepartment(access, "administration");
    if (!canAccessActivities) {
        return res.status(403).json({
            success: false,
            error: "Community Representatives or Administration access required.",
        });
    }

    const guildId =
        typeof req.body?.guildId === "string" ? req.body.guildId.trim() : "";
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guild." });
    }

    const member = await fetchDiscordMember(session.user.id, guildId);
    if (!member || !member.permissions.has(PermissionFlagsBits.ManageChannels)) {
        return res.status(403).json({
            success: false,
            error: "Manage Channels permission required.",
        });
    }

    const channelDirectory = await getChannelDirectory(guildId);
    const announcementChannelId =
        channelDirectory.activitiesAnnouncements ?? null;
    if (!announcementChannelId) {
        return res.status(400).json({
            success: false,
            error:
                "Set an Activities announcements channel in Staff Setup before posting.",
        });
    }

    const scopeValue =
        typeof req.body?.scope === "string" ? req.body.scope.trim() : "";
    const scope = scopeMap[scopeValue];
    if (!scope) {
        return res.status(400).json({ success: false, error: "Invalid scope." });
    }

    const titleRaw =
        typeof req.body?.title === "string" ? req.body.title : "";
    const prizeRaw =
        typeof req.body?.prize === "string" ? req.body.prize : "";

    const title = normalizeAlphaNumeric(titleRaw);
    if (!title) {
        return res.status(400).json({
            success: false,
            error: "Title must be letters, numbers, spaces, or dashes.",
        });
    }
    const prize = normalizeAlphaNumeric(prizeRaw);
    if (!prize) {
        return res.status(400).json({
            success: false,
            error: "Prize must be letters, numbers, spaces, or dashes.",
        });
    }

    const winnersCount = toNumber(req.body?.winnersCount);
    if (!winnersCount || winnersCount < 1) {
        return res.status(400).json({
            success: false,
            error: "Winners count must be at least 1.",
        });
    }

    const entriesPerPremium = Math.min(
        5,
        Math.max(1, toNumber(req.body?.entriesPerPremium) ?? 1)
    );

    const splitWinners = Boolean(req.body?.splitWinners);

    const schedule = resolveSchedule({
        startDate: req.body?.startDate,
        endDate: req.body?.endDate,
        duration: req.body?.duration,
    });
    if ("error" in schedule) {
        return res.status(400).json({ success: false, error: schedule.error });
    }

    const minMembers =
        scope === "LIMITED" ? toNumber(req.body?.minMembers) : null;
    if (scope === "LIMITED" && !minMembers) {
        return res.status(400).json({
            success: false,
            error: "Limit scope needs a minimum member count.",
        });
    }

    const thumbnailUrl =
        typeof req.body?.thumbnailUrl === "string"
            ? req.body.thumbnailUrl.trim()
            : null;

    try {
        const giveaway = await createGiveaway({
            title,
            prize,
            winnersCount,
            splitWinners,
            entriesPerPremium,
            startAt: schedule.startAt,
            endAt: schedule.endAt ?? null,
            scope,
            minMembers,
            hostGuildId: guildId,
            hostChannelId: announcementChannelId,
            createdBy: session.user.id,
            thumbnailUrl,
        });

        return res.json({
            success: true,
            giveawayId: giveaway.id,
        });
    } catch (error) {
        console.error("Failed to create giveaway:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to create giveaway.",
        });
    }
}
