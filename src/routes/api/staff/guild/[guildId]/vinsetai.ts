import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    canManageVinDevsStaff,
    getGuildById,
    getMarketplaceConfig,
} from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import {
    MARKETPLACE_CATEGORY_PRESETS,
    setGuildMarketplaceSettings,
} from "@/services/MarketplaceService/config";
import { SKILL_ROLES } from "@/services/SkillRoleService/config";

type LegacyAction = "archive" | "delete" | "keep";

const MARKETPLACE_CATEGORY_NAME = "VinDevs Marketplace";
const ARCHIVE_CATEGORY_NAME = "VinSetAI Archive";

const isTruthyEnv = (value: string | undefined) =>
    /^(1|true|yes|on)$/i.test(value ?? "");

const isLocalDiscordDisabled = () =>
    process.env.NODE_ENV === "development" &&
    isTruthyEnv(process.env.STARTUP_DISABLE_DISCORD_BOOT);

const slugify = (input: string) =>
    input
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 90);

const normalizeLegacyAction = (value: unknown): LegacyAction => {
    if (value === "delete" || value === "keep" || value === "archive") {
        return value;
    }
    return "archive";
};

const inferCategoryKey = (name: string) => {
    const slug = slugify(name);
    const tokens = slug.split("-").filter(Boolean);
    if (
        slug.includes("for-hire") ||
        slug.includes("forhire") ||
        tokens.includes("fh")
    ) {
        return "for-hire";
    }
    if (tokens.includes("hiring") || slug.includes("hiring")) {
        return "hiring";
    }
    return null;
};

const inferRoleKey = (name: string) => {
    const slug = slugify(name);
    const match = SKILL_ROLES.find((role) => {
        const roleSlug = slugify(role.key);
        const labelSlug = slugify(role.label);
        return (
            slug.split("-").includes(roleSlug) ||
            slug.includes(labelSlug) ||
            labelSlug.includes(slug)
        );
    });
    return match?.key ?? null;
};

const getRouteName = (categoryKey: string, roleKey: string) =>
    slugify(`${categoryKey}-${roleKey}`);

const buildRoutePlan = () =>
    Object.entries(MARKETPLACE_CATEGORY_PRESETS).flatMap(
        ([categoryKey, roleKeys]) =>
            roleKeys.map((roleKey) => ({
                categoryKey,
                roleKey,
                name: getRouteName(categoryKey, roleKey),
            }))
    );

const buildLocalPreview = () => {
    const routes = buildRoutePlan();
    return {
        candidates: [],
        routes,
        willCreate: routes.length,
        categoryName: MARKETPLACE_CATEGORY_NAME,
        archiveCategoryName: ARCHIVE_CATEGORY_NAME,
        localOnly: true,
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

    const dryRun = req.body?.dryRun !== false;
    const legacyAction = normalizeLegacyAction(req.body?.legacyAction);

    try {
        const guildRecord = await getGuildById(guildId);
        if (!guildRecord) {
            return res.status(404).json({
                success: false,
                error: "Guild is not registered in setup.",
            });
        }

        if (isLocalDiscordDisabled()) {
            const preview = buildLocalPreview();
            if (dryRun) {
                return res.json({ success: true, preview });
            }

            const categories: Record<string, Record<string, string>> = {};
            const targetChannels = preview.routes.map((route) => {
                categories[route.categoryKey] = categories[route.categoryKey] ?? {};
                const channelId = `local-vinsetai-${route.name}`;
                categories[route.categoryKey][route.roleKey] = channelId;
                return {
                    ...route,
                    channelId,
                    channelName: `#${route.name}`,
                    created: true,
                };
            });

            await setGuildMarketplaceSettings(guildId, { categories });

            return res.json({
                success: true,
                message: "VinSetAI prepared local setup routes.",
                targetChannels,
                legacyChannels: { archived: [], deleted: [], kept: [] },
                marketplace: { categories },
                localOnly: true,
            });
        }

        const [{ container }, discord] = await Promise.all([
            import("@sapphire/framework"),
            import("discord.js"),
        ]);
        const { ChannelType, PermissionFlagsBits } = discord;
        const guild =
            container.client.guilds.cache.get(guildId) ??
            (await container.client.guilds.fetch(guildId));
        if (!guild) {
            return res.status(404).json({
                success: false,
                error: "Guild not found in Discord.",
            });
        }

        const channels = await guild.channels.fetch();
        const marketplaceConfig = await getMarketplaceConfig(guildId);
        const existingTargetIds = new Set(
            Object.values(marketplaceConfig.categories ?? {}).flatMap((roleMap) =>
                Object.values(roleMap ?? {})
            )
        );
        const routes = buildRoutePlan();
        const routeNames = new Set(routes.map((route) => route.name));
        const legacyCandidates = Array.from(channels.values())
            .filter((channel: any) => {
                if (!channel) return false;
                if (routeNames.has(slugify(channel.name))) return false;
                if (
                    channel.type !== ChannelType.GuildText &&
                    channel.type !== ChannelType.GuildForum
                ) {
                    return false;
                }
                return Boolean(inferCategoryKey(channel.name));
            })
            .map((channel: any) => ({
                id: channel.id,
                name: channel.name,
                displayName:
                    channel.type === ChannelType.GuildForum
                        ? `Forum: ${channel.name}`
                        : `#${channel.name}`,
                categoryKey: inferCategoryKey(channel.name),
                roleKey: inferRoleKey(channel.name),
            }));

        const legacyIds = new Set(legacyCandidates.map((channel) => channel.id));
        const existingRouteChannels = new Map<string, any>();
        channels.forEach((channel: any) => {
            if (!channel || channel.type !== ChannelType.GuildText) return;
            if (legacyIds.has(channel.id) && !existingTargetIds.has(channel.id)) return;
            existingRouteChannels.set(slugify(channel.name), channel);
        });
        const willCreate = routes.filter(
            (route) => !existingRouteChannels.has(route.name)
        ).length;

        const preview = {
            candidates: legacyCandidates,
            routes,
            willCreate,
            categoryName: MARKETPLACE_CATEGORY_NAME,
            archiveCategoryName: ARCHIVE_CATEGORY_NAME,
        };

        if (dryRun) {
            return res.json({ success: true, preview });
        }

        const reason = `VinSetAI setup by ${session.user.username} (${session.user.id})`;
        const findCategoryByName = (name: string) =>
            Array.from(channels.values()).find(
                (channel: any) =>
                    channel?.type === ChannelType.GuildCategory &&
                    channel.name.toLowerCase() === name.toLowerCase()
            ) as any;

        const marketplaceCategory =
            findCategoryByName(MARKETPLACE_CATEGORY_NAME) ??
            (await guild.channels.create({
                name: MARKETPLACE_CATEGORY_NAME,
                type: ChannelType.GuildCategory,
                reason,
            }));
        const archiveCategory =
            legacyAction === "archive"
                ? findCategoryByName(ARCHIVE_CATEGORY_NAME) ??
                  (await guild.channels.create({
                      name: ARCHIVE_CATEGORY_NAME,
                      type: ChannelType.GuildCategory,
                      reason,
                  }))
                : null;

        const staffRoleIds = [
            guildRecord.staffRoleId,
            guildRecord.vinDevsStaffRoleId,
            guildRecord.managementRoleId,
        ].filter((value): value is string => Boolean(value));
        const permissionOverwrites = [
            {
                id: guild.roles.everyone.id,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                ],
            },
            ...staffRoleIds.map((roleId) => ({
                id: roleId,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                    PermissionFlagsBits.ManageMessages,
                ],
            })),
            ...(guild.members.me
                ? [
                      {
                          id: guild.members.me.id,
                          allow: [
                              PermissionFlagsBits.ViewChannel,
                              PermissionFlagsBits.SendMessages,
                              PermissionFlagsBits.ReadMessageHistory,
                              PermissionFlagsBits.ManageChannels,
                              PermissionFlagsBits.ManageMessages,
                          ],
                      },
                  ]
                : []),
        ];

        const categories: Record<string, Record<string, string>> = {};
        const targetChannels = [];

        for (const route of routes) {
            const existing = existingRouteChannels.get(route.name);
            const channel =
                existing ??
                (await guild.channels.create({
                    name: route.name,
                    type: ChannelType.GuildText,
                    parent: marketplaceCategory.id,
                    topic:
                        route.categoryKey === "for-hire"
                            ? `VinSetAI-managed for-hire posts for ${route.roleKey}.`
                            : `VinSetAI-managed hiring posts for ${route.roleKey}.`,
                    permissionOverwrites,
                    reason,
                }));

            if (existing && channel.parentId !== marketplaceCategory.id) {
                await channel
                    .setParent(marketplaceCategory.id, {
                        lockPermissions: false,
                        reason,
                    })
                    .catch(() => null);
            }

            categories[route.categoryKey] = categories[route.categoryKey] ?? {};
            categories[route.categoryKey][route.roleKey] = channel.id;
            targetChannels.push({
                ...route,
                channelId: channel.id,
                channelName: `#${channel.name}`,
                created: !existing,
            });
        }

        const targetIds = new Set(targetChannels.map((channel) => channel.channelId));
        const archived = [];
        const deleted = [];
        const kept = [];

        for (const legacy of legacyCandidates) {
            if (targetIds.has(legacy.id)) {
                kept.push({ ...legacy, reason: "Used as an active route" });
                continue;
            }
            const channel = channels.get(legacy.id) as any;
            if (!channel) continue;

            if (legacyAction === "delete") {
                await channel.delete(reason);
                deleted.push(legacy);
                continue;
            }

            if (legacyAction === "archive" && archiveCategory) {
                await channel
                    .setParent(archiveCategory.id, {
                        lockPermissions: false,
                        reason,
                    })
                    .catch(() => null);
                archived.push(legacy);
                continue;
            }

            kept.push(legacy);
        }

        await setGuildMarketplaceSettings(guildId, { categories });

        return res.json({
            success: true,
            message:
                "VinSetAI finished setup: " +
                `${targetChannels.filter((channel) => channel.created).length} created, ` +
                `${targetChannels.filter((channel) => !channel.created).length} reused, ` +
                `${archived.length} archived, ${deleted.length} deleted.`,
            targetChannels,
            legacyChannels: { archived, deleted, kept },
            marketplace: { categories },
            category: {
                id: marketplaceCategory.id,
                name: marketplaceCategory.name,
            },
            archiveCategory: archiveCategory
                ? { id: archiveCategory.id, name: archiveCategory.name }
                : null,
        });
    } catch (error: any) {
        console.error("VinSetAI setup failed:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "VinSetAI setup failed.",
        });
    }
}
