import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff, getGuildById } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { ASSET_FORUM_TAGS } from "@/services/AssetMarketplaceService";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

const slugify = (input: string) =>
    input
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 90);

const sanitizeCategoryName = (input: string) =>
    input
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 100);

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

    const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!rawName) {
        return res.status(400).json({
            success: false,
            error: "Channel name is required.",
        });
    }

    const channelName = slugify(rawName);
    if (!channelName) {
        return res.status(400).json({
            success: false,
            error: "Provide a channel name using letters or numbers.",
        });
    }

    try {
        const createForum = req.body?.type === "forum";
        const requestedParentId =
            typeof req.body?.parentId === "string" ? req.body.parentId.trim() : "";
        const requestedCategoryName =
            typeof req.body?.categoryName === "string"
                ? sanitizeCategoryName(req.body.categoryName)
                : "";

        if (isLocalDiscordDisabled()) {
            const localCategoryId = requestedCategoryName
                ? `local-category-${slugify(requestedCategoryName)}`
                : null;
            return res.json({
                success: true,
                channelId: `local-${createForum ? "forum" : "channel"}-${channelName}`,
                channelName: createForum ? `Forum: ${channelName}` : `#${channelName}`,
                categoryId: requestedParentId || localCategoryId,
                categoryName: requestedCategoryName || null,
                localOnly: true,
            });
        }

        const [{ container }, { ChannelType }] = await Promise.all([
            import("@sapphire/framework"),
            import("discord.js"),
        ]);
        const guildRecord = await getGuildById(guildId);
        if (!guildRecord) {
            return res.status(404).json({
                success: false,
                error: "Guild is not registered in setup.",
            });
        }

        const guild =
            container.client.guilds.cache.get(guildId) ??
            (await container.client.guilds.fetch(guildId));
        if (!guild) {
            return res.status(404).json({
                success: false,
                error: "Guild not found in Discord.",
            });
        }

        let parentId: string | undefined;
        let createdCategory: { id: string; name: string } | null = null;
        if (requestedParentId) {
            const parent =
                guild.channels.cache.get(requestedParentId) ??
                (await guild.channels.fetch(requestedParentId).catch(() => null));
            if (!parent || parent.type !== ChannelType.GuildCategory) {
                return res.status(400).json({
                    success: false,
                    error: "Pick a valid category or create a new one.",
                });
            }
            parentId = parent.id;
        } else if (requestedCategoryName) {
            createdCategory = await guild.channels.create({
                name: requestedCategoryName,
                type: ChannelType.GuildCategory,
                reason: `VinDevs dashboard category creation by ${session.user.username} (${session.user.id})`,
            });
            parentId = createdCategory.id;
        }

        const createdChannel = await guild.channels.create({
            name: channelName,
            type: createForum ? ChannelType.GuildForum : ChannelType.GuildText,
            ...(parentId ? { parent: parentId } : {}),
            ...(createForum
                ? {
                      topic: "Browse and purchase verified assets from the marketplace.",
                      availableTags: ASSET_FORUM_TAGS.map((name) => ({ name })),
                  }
                : {}),
            reason: `VinDevs dashboard channel creation by ${session.user.username} (${session.user.id})`,
        });

        return res.json({
            success: true,
            channelId: createdChannel.id,
            channelName: createForum
                ? `Forum: ${createdChannel.name}`
                : `#${createdChannel.name}`,
            categoryId: createdCategory?.id ?? parentId ?? null,
            categoryName: createdCategory?.name ?? null,
        });
    } catch (error: any) {
        console.error("Failed to create guild channel:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to create channel.",
        });
    }
}
