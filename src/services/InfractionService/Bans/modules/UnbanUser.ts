import { Prisma } from "@/utils/prisma";
import { container } from "@sapphire/framework";
import { DiscordAPIError, type Guild } from "discord.js";

import { scheduledBans } from "../state";
import { recordModerationAudit } from "@/utils/moderation/commandSafety";

export const UnbanUser = async (
    userId: string,
    scope?: { infractionId?: string; guildId?: string | null }
) => {
    try {
        const client = container.client;
        // When an infractionId is known (scheduler / startup loader) target that
        // exact ban row; otherwise fall back to a recipient lookup.
        const selectedEntry = scope?.infractionId
            ? await Prisma.activeBan.findFirst({
                  where: { infractionId: scope.infractionId },
              })
            : await Prisma.activeBan.findFirst({
                  where: { infractionRecipientId: userId },
              });

        // If no active ban record in DB, there's nothing to do from our side.
        if (!selectedEntry) {
            console.log(`No active ban found in database for user ${userId}.`);
            return { success: true, removedCount: 0, failures: [] as string[] };
        }

        // The guild that owns this ban. Legacy rows have no guildId; those fall
        // back to the historical network-wide sweep so the expiry is honoured.
        const targetGuildId = scope?.guildId ?? selectedEntry.guildId ?? null;

        let removedCount = 0;
        const failures: string[] = [];

        const removeInGuild = async (guild: Guild) => {
            try {
                const ban = await guild.bans.fetch(userId);
                if (ban) {
                    await guild.bans.remove(userId, "AUTO: BAN EXPIRED");
                    removedCount += 1;
                }
            } catch (error) {
                // 10026 = Unknown Ban (user isn't banned here), nothing to do.
                if (error instanceof DiscordAPIError && error.code === 10026) {
                    return;
                }
                console.warn(
                    `Failed to remove expired ban for ${userId} in guild ${guild.id}:`,
                    error
                );
                failures.push(`${guild.id}: ${String(error)}`);
            }
        };

        if (targetGuildId) {
            // Scoped unban, only touch the guild that issued the ban so we never
            // lift an unrelated ban another guild placed on the same user.
            const guild = client.guilds.cache.get(targetGuildId);
            if (guild) {
                await removeInGuild(guild);
            } else {
                console.log(
                    `Guild ${targetGuildId} is not available for scoped unban of ${userId}; clearing stale record.`
                );
            }
        } else {
            // Legacy record with no captured guild, sweep every cached guild.
            for (const guild of client.guilds.cache.values()) {
                await removeInGuild(guild);
            }
        }

        console.log(
            removedCount
                ? `Successfully unbanned user ${userId} from ${removedCount} guild(s).`
                : `User ${userId} was not banned on the targeted guild(s), or already unbanned.`
        );

        if (failures.length) {
            await recordModerationAudit({
                guildId: targetGuildId ?? "global",
                actorId: client.user?.id ?? "system",
                action: "automatic_unban",
                targetId: userId,
                status: "partial",
                infractionId: selectedEntry.infractionId,
                details: { removedCount, failures },
            });
            return { success: false, removedCount, failures };
        }

        await Prisma.activeBan.delete({
            where: {
                infractionId: selectedEntry.infractionId,
            },
        });
        scheduledBans.delete(selectedEntry.infractionId);
        console.log(
            `Successfully cleaned up database entry for user ${userId}.`
        );
        await recordModerationAudit({
            guildId: targetGuildId ?? "global",
            actorId: client.user?.id ?? "system",
            action: "automatic_unban",
            targetId: userId,
            status: "success",
            infractionId: selectedEntry.infractionId,
            details: { removedCount },
        });
        return { success: true, removedCount, failures };
    } catch (e) {
        console.error(`Failed to process unban for user ${userId}: `, e);
        return { success: false, removedCount: 0, failures: [String(e)] };
    }
};
