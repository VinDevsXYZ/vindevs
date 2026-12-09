import { container } from "@sapphire/framework";
import {
    canManageVinDevsStaff,
    getAllGuilds,
    getSkillRoleConfig,
    loadGuildCache,
} from "@/services/GuildService";
import { isAdmissionsEvaluator } from "@/services/AdmissionsService";
import {
    sendUserDirectMessage,
    buildStandardDmEmbed,
} from "@/services/MessagingService";
import { fetchDiscordMember } from "@/services/secondProfileService";
import { Prisma } from "@utils/prisma";
import { SKILL_ROLES, type SkillRoleDefinition } from "./config";

const isValidSnowflake = (value: string | undefined | null) =>
    typeof value === "string" && /^\d{17,20}$/.test(value);

const enrichRolesWithConfig = async (guildId: string) => {
    const config = await getSkillRoleConfig(guildId);
    return SKILL_ROLES.map(
        (role) => {
            const configured = config[role.key];
            const candidate = configured;
            const sanitized = isValidSnowflake(candidate) ? candidate : "";
            return {
                ...role,
                guildId,
                roleId: sanitized,
            };
        }
    );
};

export const listSkillRoles = () => SKILL_ROLES;

export const listSkillRolesByGuild = (guildId: string) =>
    SKILL_ROLES.map((role) => ({ ...role, guildId }));

export const listSkillRolesByGuildWithConfig = async (guildId: string) =>
    await enrichRolesWithConfig(guildId);

export const findSkillRole = async (guildId: string, key: string) => {
    const roles = await enrichRolesWithConfig(guildId);
    return roles.find((role) => role.key === key) ?? null;
};

export const getSkillRoleKeyLabel = async (guildId: string, key: string) => {
    const role = await findSkillRole(guildId, key);
    return role ? role.label : key;
};

export const isSkillReviewer = async (
    userId: string,
    guildId: string
): Promise<boolean> => {
    if (canManageVinDevsStaff(userId)) return true;
    return await isAdmissionsEvaluator(userId);
};

export const assignSkillRole = async (
    userId: string,
    definition: SkillRoleDefinition
) => {
    if (!definition.roleId) {
        throw new Error("Skill role mapping is not configured.");
    }

    const guild =
        container.client.guilds.cache.get(definition.guildId) ??
        (await container.client.guilds.fetch(definition.guildId));
    if (!guild) throw new Error("Guild not found when assigning skill role.");

    const member =
        guild.members.cache.get(userId) ?? (await guild.members.fetch(userId));
    if (!member) throw new Error("Applicant is not in the guild.");

    if (!member.roles.cache.has(definition.roleId)) {
        await member.roles.add(definition.roleId);
    }
};

export const assignSkillRoleAcrossGuilds = async (
    userId: string,
    roleKey: string
) => {
    const blueprint = SKILL_ROLES.find((role) => role.key === roleKey);
    const definitions = blueprint
        ? (await getAllGuilds()).map((guild) => ({ ...blueprint, guildId: guild.id }))
        : [];

    const results = await Promise.all(
        definitions.map(async (definition) => {
            const resolved = await findSkillRole(definition.guildId, roleKey);
            const roleId = resolved?.roleId;
            if (!roleId) return null;

            try {
                const guild =
                    container.client.guilds.cache.get(definition.guildId) ??
                    (await container.client.guilds.fetch(definition.guildId));
                if (!guild) return null;

                const member =
                    guild.members.cache.get(userId) ??
                    (await guild.members.fetch(userId).catch(() => null));
                if (!member) return null;

                if (!member.roles.cache.has(roleId)) {
                    await member.roles.add(roleId);
                }
                return { guildId: definition.guildId, roleId };
            } catch (error) {
                console.error(
                    "Failed to assign skill role in guild:",
                    definition.guildId,
                    error
                );
                return null;
            }
        })
    );

    return results.filter(
        (entry): entry is { guildId: string; roleId: string } => Boolean(entry)
    );
};

export const removeSkillRole = async (
    userId: string,
    definition: SkillRoleDefinition
) => {
    if (!definition.roleId) {
        return;
    }

    try {
        const guild =
            container.client.guilds.cache.get(definition.guildId) ??
            (await container.client.guilds.fetch(definition.guildId));
        if (!guild) return;
        const member =
            guild.members.cache.get(userId) ?? (await guild.members.fetch(userId));
        if (!member) return;
        if (member.roles.cache.has(definition.roleId)) {
            await member.roles.remove(definition.roleId);
        }
    } catch (error) {
        console.error("Failed to remove skill role:", error);
    }
};

export const removeSkillRoleAcrossGuilds = async (
    userId: string,
    roleKey: string
) => {
    const blueprint = SKILL_ROLES.find((role) => role.key === roleKey);
    const definitions = blueprint
        ? (await getAllGuilds()).map((guild) => ({ ...blueprint, guildId: guild.id }))
        : [];

    await Promise.all(
        definitions.map(async (definition) => {
            const resolved = await findSkillRole(definition.guildId, roleKey);
            const roleId = resolved?.roleId;
            if (!roleId) return;

            try {
                const guild =
                    container.client.guilds.cache.get(definition.guildId) ??
                    (await container.client.guilds.fetch(definition.guildId));
                if (!guild) return;
                const member =
                    guild.members.cache.get(userId) ??
                    (await guild.members.fetch(userId).catch(() => null));
                if (!member) return;
                if (member.roles.cache.has(roleId)) {
                    await member.roles.remove(roleId);
                }
            } catch (error) {
                console.error(
                    "Failed to remove skill role in guild:",
                    definition.guildId,
                    error
                );
            }
        })
    );
};

export const notifySkillApplication = async (
    userId: string,
    payload: {
        title: string;
        lines: string[];
        footer?: string[];
        colour?: number;
    }
) => {
    try {
        const embed = buildStandardDmEmbed(payload);
        await sendUserDirectMessage({
            userId,
            embed,
        });
    } catch (error) {
        console.error("Failed to send skill application DM:", error);
    }
};

export const recordSkillDecision = async (
    applicationId: string,
    status: "Approved" | "Denied",
    reviewerId: string,
    reviewerMessage?: string,
    assignedRoleId?: string
) => {
    return Prisma.skillApplication.update({
        where: { id: applicationId },
        data: {
            status,
            reviewerId,
            reviewerMessage,
            assignedRoleId,
            approvedAt: status === "Approved" ? new Date() : null,
        },
    });
};

export const ensureSkillRolesForGuild = async (guildId: string) => {
    const definitions = listSkillRolesByGuild(guildId);
    if (!definitions.length) {
        throw new Error("No skill role definitions are registered for this guild.");
    }

    const guild =
        container.client.guilds.cache.get(guildId) ??
        (await container.client.guilds.fetch(guildId));
    if (!guild) {
        throw new Error("Guild not found when seeding skill roles.");
    }

    const existingConfig = (await getSkillRoleConfig(guildId)) ?? {};
    const updatedConfig: Record<string, string> = {
        ...(existingConfig as Record<string, string>),
    };
    const created: string[] = [];
    const verified: string[] = [];

    const accessibleRoles = await guild.roles.fetch();

    for (const definition of definitions) {
        const configuredRoleId = updatedConfig[definition.key] ?? definition.roleId;
        let role = configuredRoleId
            ? accessibleRoles.get(configuredRoleId)
            : undefined;

        if (!role) {
            role = accessibleRoles.find(
                (candidate) =>
                    candidate.name.toLowerCase() === definition.label.toLowerCase()
            );
        }

        if (!role) {
            role = await guild.roles.create({
                name: definition.label,
                reason: "VinDevs skill role seeding",
            });
            created.push(role.name);
        } else {
            verified.push(role.name);
        }

        updatedConfig[definition.key] = role.id;
    }

    await Prisma.guild.upsert({
        where: { id: guildId },
        update: {
            skillRoleConfig: updatedConfig,
            name: guild.name,
        },
        create: {
            id: guildId,
            name: guild.name,
            ownerId: guild.ownerId ?? "",
            slug: guild.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
            skillRoleConfig: updatedConfig,
        },
    });

    await loadGuildCache(true);

    const parts = [] as string[];
    if (created.length) {
        parts.push(`${created.length} role${created.length === 1 ? "" : "s"} created`);
    }
    const verifiedCount = verified.filter((name) => !created.includes(name)).length;
    if (verifiedCount) {
        parts.push(`${verifiedCount} role${verifiedCount === 1 ? "" : "s"} verified`);
    }

    return {
        created,
        updated: verified,
        message: parts.length ? parts.join(" - ") : "Skill roles are up to date.",
    };
};

export const getSkillRoleLabel = (key: string) => {
    const definition = SKILL_ROLES.find((role) => role.key === key);
    return definition?.label ?? key;
};

export const resolveSkillRoleKey = (input: string) => {
    const match = SKILL_ROLES.find(
        (role) =>
            role.key === input ||
            role.label.toLowerCase() === input.toLowerCase()
    );
    return match?.key ?? input;
};

export const userHasSkillRole = async (
    userId: string,
    roleKey: string,
    guildScope?: string
): Promise<boolean> => {
    const guildIds = guildScope
        ? [guildScope]
        : (await getAllGuilds()).map((guild) => guild.id);
    const blueprint = SKILL_ROLES.find((role) => role.key === roleKey);
    const definitions = blueprint
        ? guildIds.map((guildId) => ({ ...blueprint, guildId }))
        : [];
    if (!definitions.length) {
        return false;
    }

    for (const definition of definitions) {
        const resolved = await findSkillRole(definition.guildId, roleKey);
        const roleId = resolved?.roleId;
        if (!roleId) continue;

        const member = await fetchDiscordMember(userId, definition.guildId);
        if (member && member.roles.cache.has(roleId)) {
            return true;
        }
    }

    return false;
};
