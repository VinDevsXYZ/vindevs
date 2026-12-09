import { Prisma } from "@/utils/prisma";
import { scheduledMutes } from "../state";
import { FetchInfraction } from "../../Infractions/modules/FetchInfraction";
import { setTimeout } from "long-timeout";
import { container } from "@sapphire/framework";
import { recordModerationAudit } from "@/utils/moderation/commandSafety";

export const ScheduleUnmute = async (infractionId: string) => {
    try {
        const getInfraction = await FetchInfraction(infractionId);
        if (!getInfraction) {
            throw new Error("Infraction doesn't exist.");
        }

        if (scheduledMutes.has(infractionId)) {
            return;
        }

        const endTimestamp = getInfraction.endTimestamp
            ? Number(getInfraction.endTimestamp)
            : null;
        if (!endTimestamp || Number.isNaN(endTimestamp)) {
            // No scheduled end for this mute.
            return;
        }

        const unmuteDelay = endTimestamp - Date.now();
        if (!Number.isFinite(unmuteDelay) || unmuteDelay <= 0) {
            await Prisma.activeMute
                .delete({
                    where: {
                        infractionId: infractionId,
                    },
                })
                .catch(() => null);
            scheduledMutes.delete(infractionId);
            return;
        }

        const unmuteTimer = setTimeout(async () => {
            try {
                await Prisma.activeMute.delete({
                    where: {
                        infractionId: infractionId,
                    },
                });
                await recordModerationAudit({
                    guildId: "global",
                    actorId: container.client.user?.id ?? "system",
                    action: "automatic_unmute",
                    targetId: getInfraction.infractionRecipientId,
                    status: "success",
                    infractionId,
                });
            } catch (error) {
                console.error("Failed to clean up expired mute:", error);
                await recordModerationAudit({
                    guildId: "global",
                    actorId: container.client.user?.id ?? "system",
                    action: "automatic_unmute",
                    targetId: getInfraction.infractionRecipientId,
                    status: "failure",
                    infractionId,
                    details: { error: String(error) },
                });
            } finally {
                scheduledMutes.delete(infractionId);
            }
        }, unmuteDelay);

        scheduledMutes.set(infractionId, unmuteTimer);
    } catch (e) {
        console.error("Failed to schedule unmute: ", e);
        return null;
    }
};
