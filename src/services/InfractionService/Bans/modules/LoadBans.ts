import { logMessage } from "@/utils/logger";
import { Prisma } from "@/utils/prisma";
import { UnbanUser } from "./UnbanUser";
import { ScheduleUnban } from "./ScheduleUnban";

export const LoadBans = async () => {
    try {
        logMessage("Loading Active Bans...", "ban_scheduler");
        const activeBans = await Prisma.activeBan.findMany();

        for (const ban of activeBans) {
            const currentTimestamp = Date.now();
            if (!ban.endTimestamp) {
                continue;
            }

            if (Number(ban.endTimestamp) <= currentTimestamp) {
                logMessage(
                    `Expired Ban: ${ban.infractionRecipientId}`,
                    "ban_scheduler"
                );
                await UnbanUser(ban.infractionRecipientId, {
                    infractionId: ban.infractionId,
                    guildId: ban.guildId,
                });
            } else {
                await ScheduleUnban(ban.infractionId);
            }
        }

        logMessage(
            `Loaded & Scheduled ${activeBans.length} Bans.`,
            "ban_scheduler"
        );
    } catch (e) {
        console.error("Failed to load bans: ", e);
        return null;
    }
};
