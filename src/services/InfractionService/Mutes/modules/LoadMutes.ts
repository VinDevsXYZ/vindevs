import { logMessage } from "@/utils/logger";
import { Prisma } from "@/utils/prisma";
import { scheduledMutes } from "../state";
import { ScheduleUnmute } from "./ScheduleUnmute";

export const LoadMutes = async () => {
    try {
        logMessage("Loading Active Mutes...", "mute_scheduler");
        const activeMutes = await Prisma.activeMute.findMany();

        for (const mute of activeMutes) {
            const currentTimestamp = Date.now();
            if (!mute.endTimestamp) {
                continue;
            }

            if (Number(mute.endTimestamp) <= currentTimestamp) {
                logMessage(
                    `Expired Mute: ${mute.infractionRecipientId}`,
                    "mute_scheduler"
                );

                await Prisma.activeMute.delete({
                    where: {
                        infractionId: mute.infractionId,
                    },
                });
                scheduledMutes.delete(mute.infractionId);
            } else {
                await ScheduleUnmute(mute.infractionId);
            }
        }

        logMessage(
            `Loaded & Scheduled ${activeMutes.length} Mute(s).`,
            "mute_scheduler"
        );
    } catch (e) {
        console.error("Failed to load mutes: ", e);
        return null;
    }
};
