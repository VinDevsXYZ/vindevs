import { container } from "@sapphire/framework";
import {
    normalizeRoleCategories,
    type GuildRoleCategoryConfig,
} from "./config";

export * from "./config";

export const provisionAndOrganizeRoleCategories = async (
    guildId: string,
    categories: GuildRoleCategoryConfig[]
) => {
    const normalized = normalizeRoleCategories(categories);
    if (!normalized.length) return normalized;

    const guild =
        container.client.guilds.cache.get(guildId) ??
        (await container.client.guilds.fetch(guildId).catch(() => null));
    if (!guild) return normalized;

    const roles = await guild.roles.fetch();
    const provisioned: GuildRoleCategoryConfig[] = [];

    for (const category of normalized) {
        let separator = category.separatorRoleId
            ? roles.get(category.separatorRoleId)
            : undefined;
        separator ??= roles.find(
            (role) => role.name.toLowerCase() === category.separatorName.toLowerCase()
        );

        if (!separator) {
            separator = await guild.roles.create({
                name: category.separatorName,
                reason: `VinDevs role category separator: ${category.label}`,
            });
            roles.set(separator.id, separator);
        }

        provisioned.push({
            ...category,
            separatorRoleId: separator.id,
        });
    }

    const botHighestPosition = guild.members.me?.roles.highest.position ?? 0;
    let nextPosition = botHighestPosition - 1;
    const positions: Array<{ role: string; position: number }> = [];
    const positionedRoleIds = new Set<string>();

    for (const category of provisioned) {
        const orderedIds = [category.separatorRoleId, ...category.roleIds].filter(
            (roleId): roleId is string => Boolean(roleId)
        );
        for (const roleId of orderedIds) {
            if (positionedRoleIds.has(roleId)) continue;
            const role = roles.get(roleId);
            if (!role || !role.editable || nextPosition < 1) continue;
            positions.push({ role: role.id, position: nextPosition });
            positionedRoleIds.add(role.id);
            nextPosition -= 1;
        }
    }

    if (positions.length) {
        await guild.roles.setPositions(positions);
    }

    return provisioned;
};
