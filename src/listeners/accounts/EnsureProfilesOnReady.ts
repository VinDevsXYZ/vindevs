import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { getAllGuilds } from "@/services/GuildService";
import { logMessage } from "@/utils/logger";
import { VindbDatabase } from "@/utils/prisma";
import { Listener } from "@sapphire/framework";
import {
    DiscordAPIError,
    Events,
    RESTJSONErrorCodes,
    type Guild,
} from "discord.js";
import pLimit from "p-limit";

const parseBooleanEnv = (value: string | undefined) =>
    /^(1|true|yes|on)$/i.test(value?.trim() ?? "");

const parsePositiveIntegerEnv = (
    value: string | undefined,
    fallback: number
) => {
    const parsed = Number.parseInt(value?.trim() ?? "", 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const PROFILE_SYNC_ON_READY_ENABLED = parseBooleanEnv(
    process.env.PROFILE_SYNC_ON_READY
);
const PROFILE_SYNC_ON_READY_DELAY_MS = parsePositiveIntegerEnv(
    process.env.PROFILE_SYNC_ON_READY_DELAY_MS,
    60_000
);
const PROFILE_SYNC_ON_READY_CONCURRENCY = parsePositiveIntegerEnv(
    process.env.PROFILE_SYNC_ON_READY_CONCURRENCY,
    2
);
const PROFILE_SYNC_ON_READY_LIMIT = parsePositiveIntegerEnv(
    process.env.PROFILE_SYNC_ON_READY_LIMIT,
    100
);

export default class extends Listener {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options
    ) {
        super(context, {
            ...options,
            event: Events.ClientReady,
            once: true,
        });
    }

    public async run() {
        if (!PROFILE_SYNC_ON_READY_ENABLED) {
            logMessage(
                "[profiles-sync] Startup profile sync disabled. Set PROFILE_SYNC_ON_READY=1 to enable it.",
                "bot"
            );
            return;
        }

        if (VindbDatabase.shouldDeferPrimaryBackedStartupWork()) {
            logMessage(
                VindbDatabase.isLocalOnlyMode()
                    ? "[profiles-sync] Skipping startup profile sync while VinDB primary mode is active."
                    : "[profiles-sync] Skipping startup profile sync while database maintenance is deferred.",
                "bot"
            );
            return;
        }

        const guildIds = new Set<string>(
            (await getAllGuilds()).map((guild) => guild.id)
        );

        logMessage(
            `[profiles-sync] Scheduling startup profile sync in ${PROFILE_SYNC_ON_READY_DELAY_MS}ms (limit=${PROFILE_SYNC_ON_READY_LIMIT}, concurrency=${PROFILE_SYNC_ON_READY_CONCURRENCY}).`,
            "bot"
        );

        setTimeout(() => {
            void this.synchronizeProfiles(guildIds);
        }, PROFILE_SYNC_ON_READY_DELAY_MS);
    }

    private async synchronizeProfiles(guildIds: Set<string>) {
        const client = this.container.client;
        const limiter = pLimit(PROFILE_SYNC_ON_READY_CONCURRENCY);
        let remainingSyncBudget = PROFILE_SYNC_ON_READY_LIMIT;

        for (const guildId of guildIds) {
            if (remainingSyncBudget <= 0) {
                logMessage(
                    `[profiles-sync] Startup profile sync budget exhausted at ${PROFILE_SYNC_ON_READY_LIMIT} member(s).`,
                    "bot"
                );
                return;
            }

            if (VindbDatabase.shouldDeferPrimaryBackedStartupWork()) {
                logMessage(
                    VindbDatabase.isLocalOnlyMode()
                        ? "[profiles-sync] Aborting startup profile sync because VinDB primary mode is active."
                        : "[profiles-sync] Aborting startup profile sync because database maintenance is deferred.",
                    "bot"
                );
                return;
            }

            try {
                const guild = await this.resolveGuild(
                    client.guilds.cache.get(guildId),
                    guildId
                );
                if (!guild) continue;

                const members = await guild.members.fetch();
                const membersToSync = [...members.values()]
                    .filter((member) => !member.user.bot)
                    .slice(0, remainingSyncBudget);

                remainingSyncBudget -= membersToSync.length;

                await Promise.all(
                    membersToSync.map((member) =>
                        limiter(() =>
                            fetchProfile(member.id).catch((error) => {
                                console.error(
                                    "Failed to ensure profile for member:",
                                    member.id,
                                    error
                                );
                            })
                        )
                    )
                );
            } catch (error) {
                console.error(
                    "Failed to synchronize guild member profiles:",
                    guildId,
                    error
                );
            }
        }

        logMessage(
            `[profiles-sync] Startup profile sync finished. Remaining budget: ${remainingSyncBudget}.`,
            "bot"
        );
    }

    private async resolveGuild(
        cached: Guild | undefined,
        guildId: string
    ): Promise<Guild | null> {
        if (cached) return cached;
        try {
            return await this.container.client.guilds.fetch(guildId);
        } catch (error) {
            if (
                error instanceof DiscordAPIError &&
                error.code === RESTJSONErrorCodes.UnknownGuild
            ) {
                console.warn(
                    `[profiles-sync] Skipping unknown guild ${guildId}; update configuration if this server was removed.`
                );
                return null;
            }
            throw error;
        }
    }

}
