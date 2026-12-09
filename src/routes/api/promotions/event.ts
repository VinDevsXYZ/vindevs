import type { Request, Response } from "express";
import { PermissionFlagsBits } from "discord.js";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { fetchDiscordMember } from "@/services/secondProfileService";
import {
    EVENT_TYPE_OTHER,
    createPromotionEvent,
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

const eventTypeMap: Record<string, string> = {
    game_jam: "Game Jam",
    gamenight: "Gamenight",
    promotional: "Promotional",
    other: EVENT_TYPE_OTHER,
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
    const title = normalizeAlphaNumeric(titleRaw);
    if (!title) {
        return res.status(400).json({
            success: false,
            error: "Title must be letters, numbers, spaces, or dashes.",
        });
    }

    const eventTypeRaw =
        typeof req.body?.eventType === "string" ? req.body.eventType : "";
    const eventTypeChoice = eventTypeMap[eventTypeRaw];
    if (!eventTypeChoice) {
        return res.status(400).json({
            success: false,
            error: "Invalid event type.",
        });
    }

    let eventType = eventTypeChoice;
    let requiresApproval = false;
    if (eventTypeChoice === EVENT_TYPE_OTHER) {
        const customRaw =
            typeof req.body?.eventTypeCustom === "string"
                ? req.body.eventTypeCustom
                : "";
        const custom = normalizeAlphaNumeric(customRaw);
        if (!custom) {
            return res.status(400).json({
                success: false,
                error: "Custom event type must be letters, numbers, spaces, or dashes.",
            });
        }
        eventType = custom;
        requiresApproval = true;
    }

    const prizeRaw =
        typeof req.body?.prize === "string" ? req.body.prize : "";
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
        const eventRecord = await createPromotionEvent({
            title,
            eventType,
            prize,
            winnersCount,
            splitWinners,
            startAt: schedule.startAt,
            endAt: schedule.endAt ?? null,
            scope,
            minMembers,
            hostGuildId: guildId,
            hostChannelId: announcementChannelId,
            createdBy: session.user.id,
            requiresApproval,
            thumbnailUrl,
        });

        return res.json({
            success: true,
            eventId: eventRecord.id,
            status: eventRecord.status,
            requiresApproval,
        });
    } catch (error) {
        console.error("Failed to create event:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to create event.",
        });
    }
}
