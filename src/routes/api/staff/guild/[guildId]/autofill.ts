import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

const isTruthyEnv = (value: string | undefined) =>
    /^(1|true|yes|on)$/i.test(value ?? "");

const isLocalDiscordDisabled = () =>
    process.env.NODE_ENV === "development" &&
    isTruthyEnv(process.env.STARTUP_DISABLE_DISCORD_BOOT);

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

    try {
        if (isLocalDiscordDisabled()) {
            return res.json({
                success: true,
                suggestions: {
                    usedAi: false,
                    roles: {},
                    verification: {},
                    channels: {},
                    channelDirectory: {},
                    skillReviewerRoleIds: [],
                    skillRoles: {},
                    staffServers: { departmentServers: {} },
                    marketplace: { categories: {} },
                    localOnly: true,
                },
            });
        }
        const { buildStaffSetupAutofillSuggestions } = await import(
            "@/services/StaffSetupService/autofill"
        );
        const suggestions = await buildStaffSetupAutofillSuggestions(guildId);
        return res.json({
            success: true,
            suggestions,
        });
    } catch (error: any) {
        console.error("Failed to build staff setup autofill suggestions:", error);
        return res.status(500).json({
            success: false,
            error:
                error?.message ?? "Failed to generate staff setup suggestions.",
        });
    }
}
