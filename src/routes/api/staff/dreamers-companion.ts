import type { Request, Response } from "express";
import {
    DREAMERS_SECRET_GUILD_ID,
    getDreamersCompanionBotIdentity,
    getDreamersCompanionClientGate,
    getDreamersCompanionGatewayClient,
    getDreamersCompanionInstanceGate,
    getDreamersCompanionConfig,
    getDreamersCompanionRuntimeGate,
    initializeDreamersCompanionDedicatedClient,
    isDreamersCompanionRuntimeEnabled,
    isDreamersCompanionDedicatedClientMode,
    upsertDreamersCompanionConfig,
} from "@/services/DreamersCompanionService";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { fetchDiscordGuilds } from "@/services/AuthService/discord";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    ChannelType,
    DiscordAPIError,
    PermissionFlagsBits,
    RESTJSONErrorCodes,
} from "discord.js";

const hasManageChannels = (permissions?: string | null) => {
    if (!permissions) return false;
    try {
        const bitfield = BigInt(permissions);
        return (
            (bitfield & PermissionFlagsBits.ManageChannels) ===
            PermissionFlagsBits.ManageChannels
        );
    } catch {
        return false;
    }
};

const normalizeChannelId = (value: unknown) =>
    typeof value === "string" && value.trim().length > 0
        ? value.trim()
        : null;

const resolveGuildAccess = async (req: Request, res: Response) => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({ success: false, error: "Authentication required." });
        return null;
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const canConfigure = hasDepartment(access, "administration");
    if (!canConfigure) {
        res.status(403).json({
            success: false,
            error: "Administration access required.",
        });
        return null;
    }

    let guildMembership: Awaited<ReturnType<typeof fetchDiscordGuilds>>[number] | null =
        null;
    try {
        const oauthGuilds = await fetchDiscordGuilds(session.accessToken);
        guildMembership =
            oauthGuilds.find((guild) => guild.id === DREAMERS_SECRET_GUILD_ID) ?? null;
    } catch (error) {
        console.error("Failed to verify secret guild membership:", error);
        res.status(502).json({
            success: false,
            error: "Failed to verify guild membership with Discord.",
        });
        return null;
    }

    if (!guildMembership || !hasManageChannels(guildMembership.permissions)) {
        res.status(403).json({
            success: false,
            error: "Manage Channels permission is required in the secret guild.",
        });
        return null;
    }

    return {
        session,
    };
};

const fetchGuildTextChannels = async (guildId: string) => {
    const client = getDreamersCompanionGatewayClient();
    const botIdentity = getDreamersCompanionBotIdentity();
    if (!client || !botIdentity.ready) {
        const tokenHint = isDreamersCompanionDedicatedClientMode()
            ? " Check SECRET_BOT_TOKEN/SECRET_CLIENT_ID for the dedicated Dreamer's Companion bot."
            : " Check DISCORD_TOKEN for this environment.";
        const tokenIssue = botIdentity.dedicatedTokenIssue
            ? ` ${botIdentity.dedicatedTokenIssue}`
            : "";
        return {
            botHasAccess: false,
            channels: [] as Array<{ id: string; name: string }>,
            accessState: "client_not_ready" as const,
            accessHint: `Bot client is not ready.${tokenHint}${tokenIssue} Restart the process after updating env.`,
            discordErrorCode: null as number | null,
        };
    }

    try {
        const guild =
            client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));

        const channels = await guild.channels.fetch();
        const rows: Array<{ id: string; name: string }> = [];

        channels.forEach((channel: any) => {
            if (!channel) return;
            if (
                channel.type !== ChannelType.GuildText &&
                channel.type !== ChannelType.GuildAnnouncement
            ) {
                return;
            }

            rows.push({
                id: channel.id,
                name: `#${channel.name}`,
            });
        });

        rows.sort((a, b) => a.name.localeCompare(b.name));
        return {
            botHasAccess: true,
            channels: rows,
            accessState: "ok" as const,
            accessHint: null as string | null,
            discordErrorCode: null as number | null,
        };
    } catch (error) {
        if (
            error instanceof DiscordAPIError &&
            (error.code === RESTJSONErrorCodes.MissingAccess ||
                error.code === RESTJSONErrorCodes.UnknownGuild ||
                error.code === RESTJSONErrorCodes.MissingPermissions)
        ) {
            const accessState =
                error.code === RESTJSONErrorCodes.UnknownGuild
                    ? "unknown_guild"
                    : error.code === RESTJSONErrorCodes.MissingPermissions
                      ? "missing_permissions"
                      : "missing_access";
            const accessHint =
                accessState === "unknown_guild"
                    ? "This bot is not in the secret guild, or this site is running a different bot token."
                    : accessState === "missing_permissions"
                      ? "Bot is in the guild but missing required permissions to read channels."
                      : "Bot cannot access this guild. Verify the bot is invited and has View Channels/Admin.";
            return {
                botHasAccess: false,
                channels: [] as Array<{ id: string; name: string }>,
                accessState,
                accessHint,
                discordErrorCode: error.code as number,
            };
        }
        throw error;
    }
};

export async function GET(req: Request, res: Response) {
    const resolved = await resolveGuildAccess(req, res);
    if (!resolved) return;

    try {
        await initializeDreamersCompanionDedicatedClient();
        const runtimeGate = getDreamersCompanionRuntimeGate();
        const clientGate = runtimeGate.clientGate;
        const instanceGate = runtimeGate.instanceGate;
        const botIdentity = getDreamersCompanionBotIdentity();
        const [config, channelData] = await Promise.all([
            getDreamersCompanionConfig(DREAMERS_SECRET_GUILD_ID),
            !clientGate.clientMatches
                ? Promise.resolve({
                      botHasAccess: false,
                      channels: [] as Array<{ id: string; name: string }>,
                      accessState: "client_mismatch" as const,
                      accessHint: `SECRET_CLIENT_ID is set to ${clientGate.expectedClientId ?? "unset"}, but Dreamer's Companion is currently running bot ${clientGate.activeClientId ?? "unknown"}.${botIdentity.dedicatedTokenIssue ? ` ${botIdentity.dedicatedTokenIssue}` : ""}`,
                      discordErrorCode: null as number | null,
                  })
                : !instanceGate.instanceMatches
                  ? Promise.resolve({
                        botHasAccess: false,
                        channels: [] as Array<{ id: string; name: string }>,
                        accessState: "instance_mismatch" as const,
                        accessHint: `SECRET_INSTANCE_ID is set to ${instanceGate.expectedInstanceId ?? "unset"}, but this process has INSTANCE_ID=${instanceGate.activeInstanceId ?? "unknown"}.`,
                        discordErrorCode: null as number | null,
                    })
                  : fetchGuildTextChannels(DREAMERS_SECRET_GUILD_ID),
        ]);

        return res.json({
            success: true,
            runtimeEnabled: runtimeGate.runtimeEnabled,
            envEnabled: runtimeGate.envEnabled,
            botReady: runtimeGate.botReady,
            guildId: DREAMERS_SECRET_GUILD_ID,
            botHasAccess: channelData.botHasAccess,
            botIdentity,
            expectedClientId: clientGate.expectedClientId,
            primaryClientId: clientGate.primaryClientId,
            clientMatches: clientGate.clientMatches,
            runningPrimaryFallback: clientGate.runningPrimaryFallback,
            expectedInstanceId: instanceGate.expectedInstanceId,
            currentInstanceId: instanceGate.activeInstanceId,
            instanceMatches: instanceGate.instanceMatches,
            accessState: channelData.accessState,
            accessHint: channelData.accessHint,
            discordErrorCode: channelData.discordErrorCode,
            config,
            channels: channelData.channels,
        });
    } catch (error) {
        console.error("Failed to load Dreamer's Companion settings:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to load Dreamer's Companion settings.",
        });
    }
}

export async function POST(req: Request, res: Response) {
    const resolved = await resolveGuildAccess(req, res);
    if (!resolved) return;
    await initializeDreamersCompanionDedicatedClient();
    const clientGate = getDreamersCompanionClientGate();
    if (!clientGate.clientMatches) {
        return res.status(409).json({
            success: false,
            error: `Dreamer's Companion is locked to client ${clientGate.expectedClientId ?? "unset"}, but current bot is ${clientGate.activeClientId ?? "unknown"}.`,
        });
    }
    const instanceGate = getDreamersCompanionInstanceGate();
    if (!instanceGate.instanceMatches) {
        return res.status(409).json({
            success: false,
            error: `Dreamer's Companion is locked to instance ${instanceGate.expectedInstanceId ?? "unset"}, but current INSTANCE_ID is ${instanceGate.activeInstanceId ?? "unknown"}.`,
        });
    }

    try {
        const updated = await upsertDreamersCompanionConfig({
            guildId: DREAMERS_SECRET_GUILD_ID,
            enabled: Boolean(req.body?.enabled),
            dreamsChannelId: normalizeChannelId(req.body?.dreamsChannelId),
            talkOutLoudChannelId: normalizeChannelId(req.body?.talkOutLoudChannelId),
            tomorrowChannelId: normalizeChannelId(req.body?.tomorrowChannelId),
            achievementsChannelId: normalizeChannelId(
                req.body?.achievementsChannelId
            ),
            actorId: resolved.session.user.id,
        });

        return res.json({
            success: true,
            runtimeEnabled: isDreamersCompanionRuntimeEnabled(),
            guildId: DREAMERS_SECRET_GUILD_ID,
            config: updated,
        });
    } catch (error) {
        console.error("Failed to save Dreamer's Companion settings:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to save Dreamer's Companion settings.",
        });
    }
}
