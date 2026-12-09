import {
    getMarketplaceConfig,
    updateMarketplaceConfig,
    type GuildMarketplaceConfig,
    getGuildById,
} from "@/services/GuildService";
import { SKILL_ROLE_KEYS } from "@/services/SkillRoleService/config";

const DEFAULT_MARKETPLACE_ROLES = [...SKILL_ROLE_KEYS];

export const MARKETPLACE_CATEGORY_PRESETS: Record<string, string[]> = {
    hiring: [...DEFAULT_MARKETPLACE_ROLES],
    "for-hire": [...DEFAULT_MARKETPLACE_ROLES],
};

export const getGuildMarketplaceSettings = async (guildId: string) => {
    return await getMarketplaceConfig(guildId);
};

export const setGuildMarketplaceSettings = async (
    guildId: string,
    updates: Partial<GuildMarketplaceConfig>
) => {
    return updateMarketplaceConfig(guildId, updates);
};

export const resolveMarketplaceChannelId = async (
    guildId: string,
    category: string,
    role: string
) => {
    const config = await getMarketplaceConfig(guildId);
    return (
        config.categories?.[category]?.[role] ??
        config.categories?.[category]?.[role.toLowerCase()] ??
        null
    );
};

export const resolveReviewChannelId = async (guildId: string) => {
    const config = await getMarketplaceConfig(guildId);
    if (config.reviewChannelId) return config.reviewChannelId;
    const guild = await getGuildById(guildId);
    return guild?.staffChannelId ?? null;
};

export const resolveLoggingChannelId = async (guildId: string) => {
    const config = await getMarketplaceConfig(guildId);
    return config.loggingChannelId ?? null;
};
