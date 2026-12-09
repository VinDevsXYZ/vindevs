import type { Command } from "@sapphire/framework";
import { container } from "@sapphire/framework";
import {
    SlashCommandBuilder,
    type SlashCommandOptionsOnlyBuilder,
    type SlashCommandSubcommandsOnlyBuilder,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";
import { getAllGuilds } from "@/services/GuildService";

type RegistryLike = Pick<Command.Registry, "registerChatInputCommand">;

type ChatInputBuilder =
    | SlashCommandBuilder
    | SlashCommandOptionsOnlyBuilder
    | SlashCommandSubcommandsOnlyBuilder;

type BuilderCallback = (
    builder: SlashCommandBuilder,
) => ChatInputBuilder | void;

type RegisterOptions = {
    includeWebsiteGuilds?: boolean;
    additionalGuildIds?: Array<string | null | undefined>;
};

const WEBSITE_GUILD_ID_CACHE_TTL_MS = 60_000;

const normalizeGuildIds = (ids: Array<string | null | undefined>) => {
    const filtered = ids.filter(
        (value): value is string =>
            typeof value === "string" && value.trim().length > 0,
    );
    return Array.from(new Set(filtered.map((value) => value.trim())));
};

const applyBuilder = (build: BuilderCallback, builder: SlashCommandBuilder) => {
    const result = build(builder);
    return result ?? builder;
};

let websiteGuildIdsCache: { expiresAt: number; ids: string[] } | null = null;
let websiteGuildIdsInFlight: Promise<string[]> | null = null;
let loggedFallbackGuildIds: string | null = null;
let loggedGlobalRegistrationFallback = false;

const loadWebsiteGuildIds = async () => {
    try {
        const guilds = await getAllGuilds();
        return guilds
            .map((guild) => guild.id)
            .filter(
                (value): value is string =>
                    typeof value === "string" && value.length > 0,
            );
    } catch (error) {
        console.error("Failed to load website guild registry:", error);
        return [];
    }
};

const fetchWebsiteGuildIds = async () => {
    const cached = websiteGuildIdsCache;
    if (cached && cached.expiresAt > Date.now()) {
        return cached.ids;
    }
    if (websiteGuildIdsInFlight) {
        return websiteGuildIdsInFlight;
    }

    websiteGuildIdsInFlight = loadWebsiteGuildIds()
        .then((ids) => {
            websiteGuildIdsCache = {
                ids,
                expiresAt: Date.now() + WEBSITE_GUILD_ID_CACHE_TTL_MS,
            };
            return ids;
        })
        .finally(() => {
            websiteGuildIdsInFlight = null;
        });
    return websiteGuildIdsInFlight;
};

const guildAccessCache = new Map<string, boolean>();
const loggedMissingAccessGuilds = new Set<string>();

const filterAccessibleGuildIds = async (ids: string[]) => {
    if (!ids.length) return [];

    const client = container.client;
    const accessible = new Set<string>();

    for (const id of ids) {
        if (accessible.has(id)) continue;

        if (guildAccessCache.has(id)) {
            if (guildAccessCache.get(id)) {
                accessible.add(id);
            }
            continue;
        }

        if (client.guilds.cache.has(id)) {
            accessible.add(id);
            guildAccessCache.set(id, true);
            continue;
        }

        try {
            await client.guilds.fetch(id);
            accessible.add(id);
            guildAccessCache.set(id, true);
        } catch (error) {
            if (
                error instanceof DiscordAPIError &&
                (error.code === RESTJSONErrorCodes.MissingAccess ||
                    error.code === RESTJSONErrorCodes.UnknownGuild)
            ) {
                guildAccessCache.set(id, false);
                if (!loggedMissingAccessGuilds.has(id)) {
                    console.warn(
                        `[CommandRegistry] Skipping guild registration for ${id}: missing access.`,
                    );
                    loggedMissingAccessGuilds.add(id);
                }
            } else {
                console.error(
                    `[CommandRegistry] Failed to verify guild ${id} for registration:`,
                    error,
                );
            }
        }
    }

    return Array.from(accessible);
};

export const registerGuildChatInputCommand = async (
    registry: RegistryLike,
    build: BuilderCallback,
    options?: RegisterOptions,
) => {
    const resolvedOptions: Required<RegisterOptions> = {
        includeWebsiteGuilds: true,
        additionalGuildIds: [],
        ...options,
    };

    const guildIdSet = new Set<string>();

    if (resolvedOptions.includeWebsiteGuilds) {
        const websiteGuildIds = await fetchWebsiteGuildIds();
        websiteGuildIds.forEach((id) => guildIdSet.add(id));
    }

    normalizeGuildIds(resolvedOptions.additionalGuildIds).forEach((id) =>
        guildIdSet.add(id),
    );

    const candidateGuildIds = Array.from(guildIdSet);

    if (!candidateGuildIds.length) {
        registry.registerChatInputCommand((builder) =>
            applyBuilder(build, builder),
        );
        return;
    }

    const accessibleGuildIds =
        await filterAccessibleGuildIds(candidateGuildIds);

    let registrationGuildIds = accessibleGuildIds;
    if (!registrationGuildIds.length) {
        registrationGuildIds = Array.from(container.client.guilds.cache.keys());
        if (registrationGuildIds.length) {
            const fallbackKey = registrationGuildIds.join(",");
            if (fallbackKey !== loggedFallbackGuildIds) {
                console.warn(
                    `[CommandRegistry] No configured target guilds are accessible; falling back to connected guild(s): ${registrationGuildIds.join(", ")}.`,
                );
                loggedFallbackGuildIds = fallbackKey;
            }
        }
    }

    if (!registrationGuildIds.length) {
        if (!loggedGlobalRegistrationFallback) {
            console.warn(
                "[CommandRegistry] No accessible guilds detected for targeted registration; registering command globally.",
            );
            loggedGlobalRegistrationFallback = true;
        }
        registry.registerChatInputCommand((builder) =>
            applyBuilder(build, builder),
        );
        return;
    }

    for (const guildId of registrationGuildIds) {
        registry.registerChatInputCommand(
            (builder) => applyBuilder(build, builder),
            { guildIds: [guildId] },
        );
    }
};
