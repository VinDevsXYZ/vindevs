import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    canManageVinDevsStaff,
    getGuildById,
    setGuildClassHostingConfig,
    setGuildVerificationConfig,
    setGuildStaffDepartmentConfig,
    updateGuildChannelDirectory,
} from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    setGuildMarketplaceSettings,
} from "@services/MarketplaceService/config";
import { Prisma } from "@utils/prisma";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_RANK_DEFINITIONS,
} from "@/services/StaffService/definitions";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { normalizeRoleCategories } from "@/services/RoleCategoryService";

const toOptionalString = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
};

const normalizeCategories = (input: unknown) => {
    const categories: Record<string, Record<string, string>> = {};
    if (!input || typeof input !== "object") return categories;

    for (const [categoryKey, roles] of Object.entries(input as Record<string, unknown>)) {
        if (!roles || typeof roles !== "object") continue;
        const roleMap: Record<string, string> = {};
        for (const [roleKey, channelValue] of Object.entries(roles as Record<string, unknown>)) {
            if (typeof channelValue === "string" && channelValue.trim().length) {
                roleMap[roleKey] = channelValue.trim();
            }
        }
        if (Object.keys(roleMap).length) {
            categories[categoryKey] = roleMap;
        }
    }

    return categories;
};

const normalizeChannels = (input: unknown) => {
    const channels: Record<string, string | undefined> = {};
    if (!input || typeof input !== "object") return channels;

    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
        if (typeof value === "string") {
            const trimmed = value.trim();
            channels[key] = trimmed.length ? trimmed : undefined;
        }
    }

    return channels;
};

const parseCheckbox = (value: unknown) => {
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        return (
            normalized === "true" ||
            normalized === "on" ||
            normalized === "1" ||
            normalized === "yes"
        );
    }
    return false;
};

const normalizeStaffDepartments = (input: unknown) => {
    if (!input || typeof input !== "object") {
        return { departments: {}, staffServers: { departmentServers: {} } };
    }

    const departments: Record<string, Record<string, string[]>> = {};
    const rawInput = input as Record<string, unknown>;

    for (const department of STAFF_DEPARTMENT_DEFINITIONS) {
        const rawDept = rawInput[department.key];
        if (!rawDept || typeof rawDept !== "object") continue;

        const rankRoles: Record<string, string[]> = {};
        for (const rank of STAFF_RANK_DEFINITIONS) {
            const roleId =
                typeof (rawDept as Record<string, unknown>)[rank.key] === "string"
                    ? (rawDept as Record<string, unknown>)[rank.key]?.toString().trim()
                    : "";
            if (roleId) {
                rankRoles[rank.key] = [roleId];
            }
        }

        if (Object.keys(rankRoles).length) {
            departments[department.key] = rankRoles;
        }
    }

    const staffServersInput =
        rawInput.staffServers && typeof rawInput.staffServers === "object"
            ? (rawInput.staffServers as Record<string, unknown>)
            : {};
    const rawDepartmentServers =
        staffServersInput.departmentServers &&
        typeof staffServersInput.departmentServers === "object"
            ? (staffServersInput.departmentServers as Record<string, unknown>)
            : {};
    const departmentServers: Record<
        string,
        { serverId?: string; logChannelId?: string }
    > = {};

    for (const department of STAFF_DEPARTMENT_DEFINITIONS) {
        const rawServer = rawDepartmentServers[department.key];
        if (!rawServer || typeof rawServer !== "object") continue;
        const serverId = toOptionalString(
            (rawServer as Record<string, unknown>).serverId
        );
        const logChannelId = toOptionalString(
            (rawServer as Record<string, unknown>).logChannelId
        );
        if (serverId || logChannelId) {
            departmentServers[department.key] = {
                ...(serverId ? { serverId } : {}),
                ...(logChannelId ? { logChannelId } : {}),
            };
        }
    }

    const allStaffServerId = toOptionalString(staffServersInput.allStaffServerId);
    const allStaffLogChannelId = toOptionalString(
        staffServersInput.allStaffLogChannelId
    );

    return {
        departments,
        staffServers: {
            ...(allStaffServerId ? { allStaffServerId } : {}),
            ...(allStaffLogChannelId ? { allStaffLogChannelId } : {}),
            departmentServers,
        },
    };
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const guildId = req.params.guildId;
    if (!guildId) {
        return res.status(400).json({
            success: false,
            error: "Missing guildId.",
        });
    }
    if (isHiddenGuildId(guildId)) {
        return res.status(404).json({
            success: false,
            error: "Guild not found.",
        });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const hasAdminAccess =
        isSuperuser ||
        hasDepartment(access, "administration", { guildId });

    if (!hasAdminAccess) {
        return res.status(403).json({
            success: false,
            error: "Administration access required.",
        });
    }

    const staffRoleId = toOptionalString(req.body?.staffRoleId);
    const middlemanRoleId = toOptionalString(req.body?.middlemanRoleId);
    const classHostRoleId = toOptionalString(req.body?.classHostRoleId);
    const vinDevsStaffRoleId = toOptionalString(req.body?.vinDevsStaffRoleId);
    const managementRoleId = toOptionalString(req.body?.managementRoleId);
    const verifiedRoleId = toOptionalString(req.body?.verifiedRoleId);
    const unverifiedRoleId = toOptionalString(req.body?.unverifiedRoleId);
    const verifiedSeparatorRoleId = toOptionalString(req.body?.verifiedSeparatorRoleId);
    const unverifiedSeparatorRoleId = toOptionalString(req.body?.unverifiedSeparatorRoleId);
    const rawSeparatorRoleIds = req.body?.separatorRoleIds;
    const separatorRoleIds = Array.from(
        new Set(
            (Array.isArray(rawSeparatorRoleIds)
                ? rawSeparatorRoleIds
                : typeof rawSeparatorRoleIds === "string"
                ? rawSeparatorRoleIds.split(",")
                : []
            )
                .map((roleId: unknown) => String(roleId ?? "").trim())
                .filter((roleId: string) => roleId.length > 0)
        )
    );
    const roleCategories = normalizeRoleCategories(req.body?.roleCategories);
    const rawAutoAssign = req.body?.autoAssignUnverified;
    const autoAssignUnverified =
        typeof rawAutoAssign === "boolean"
            ? rawAutoAssign
            : typeof rawAutoAssign === "string"
            ? rawAutoAssign.toLowerCase() === "true"
            : undefined;
    const staffChannelId = toOptionalString(req.body?.staffChannelId);
    const scamLogChannelId = toOptionalString(req.body?.scamLogChannelId);
    const reviewChannelId = toOptionalString(req.body?.reviewChannelId);
    const loggingChannelId = toOptionalString(req.body?.loggingChannelId);
    const assetsChannelId = toOptionalString(req.body?.assetsChannelId);

    const categories = normalizeCategories(req.body?.categories);
    const channels = normalizeChannels(req.body?.channels);
    const classHosting =
        req.body?.classHosting && typeof req.body.classHosting === "object"
            ? (req.body.classHosting as Record<string, unknown>)
            : null;
    const staffDepartments = normalizeStaffDepartments(
        {
            ...(req.body?.staffDepartments &&
            typeof req.body.staffDepartments === "object"
                ? req.body.staffDepartments
                : {}),
            staffServers: req.body?.staffServers,
        }
    );

    try {
        const guildRecord = await getGuildById(guildId);
        if (!guildRecord) {
            return res.status(404).json({
                success: false,
                error: "Guild is not registered in setup.",
            });
        }

        await Prisma.guild.update({
            where: { id: guildId },
            data: {
                staffRoleId,
                middlemanRoleId,
                classHostRoleId,
                vinDevsStaffRoleId,
                managementRoleId,
                staffChannelId,
                scamLogChannelId,
            },
        });

        await setGuildMarketplaceSettings(guildId, {
            reviewChannelId: reviewChannelId ?? undefined,
            loggingChannelId: loggingChannelId ?? undefined,
            assetsChannelId: assetsChannelId ?? undefined,
            categories,
        });

        await setGuildVerificationConfig(guildId, {
            verifiedRoleId: verifiedRoleId ?? undefined,
            unverifiedRoleId: unverifiedRoleId ?? undefined,
            verifiedSeparatorRoleId: verifiedSeparatorRoleId ?? undefined,
            unverifiedSeparatorRoleId: unverifiedSeparatorRoleId ?? undefined,
            separatorRoleIds: separatorRoleIds.length ? separatorRoleIds : undefined,
            roleCategories,
            autoAssignUnverified:
                autoAssignUnverified !== undefined
                    ? autoAssignUnverified
                    : undefined,
        });

        await setGuildStaffDepartmentConfig(guildId, staffDepartments);

        if (classHosting) {
            await setGuildClassHostingConfig(guildId, {
                enabled: parseCheckbox(classHosting.enabled),
                botAutoJoin: parseCheckbox(classHosting.botAutoJoin),
                checkStream: parseCheckbox(classHosting.checkStream),
                checkAudio: parseCheckbox(classHosting.checkAudio),
                showStreamOnWebsite: parseCheckbox(
                    classHosting.showStreamOnWebsite
                ),
                showAttendees: parseCheckbox(classHosting.showAttendees),
                collectRatings: parseCheckbox(classHosting.collectRatings),
                autoLogOnEnd: parseCheckbox(classHosting.autoLogOnEnd),
                streamPreviewUrl:
                    toOptionalString(classHosting.streamPreviewUrl) ?? undefined,
                logChannelId:
                    toOptionalString(classHosting.logChannelId) ?? undefined,
            });
        }

        await updateGuildChannelDirectory(guildId, channels);

        return res.json({
            success: true,
            message: "Configuration saved successfully.",
        });
    } catch (error: any) {
        console.error("Failed to update guild configuration:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to update guild configuration.",
        });
    }
}
