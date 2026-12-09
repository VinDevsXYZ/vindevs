import { scheduledBans } from "../state";
import { FetchInfraction } from "../../Infractions/modules/FetchInfraction";
import { UnbanUser } from "./UnbanUser";
import { Prisma } from "@/utils/prisma";
import { setTimeout, clearTimeout } from "long-timeout";

export const ScheduleUnban = async (infractionId: string) => {
    try {
        const getInfraction = await FetchInfraction(infractionId);
        if (!getInfraction) {
            await Prisma.activeBan.deleteMany({
                where: { infractionId },
            });
            scheduleDelete(infractionId);
            return;
        }

        if (scheduledBans.has(getInfraction.infractionId)) {
            return;
        }

        if (
            !getInfraction.endTimestamp ||
            isNaN(Number(getInfraction.endTimestamp))
        ) {
            // Permanent ban, do not schedule unban
            return;
        }

        const banDelay = Number(getInfraction.endTimestamp) - Date.now();
        const unbanScope = {
            infractionId: getInfraction.infractionId,
            guildId: getInfraction.guildId,
        };

        if (banDelay <= 0) {
            const outcome = await UnbanUser(
                getInfraction.infractionRecipientId,
                unbanScope
            );
            if (outcome.success) {
                scheduleDelete(infractionId);
            } else {
                scheduleRetry(infractionId);
            }
            return;
        }

        const unbanTimer = setTimeout(async () => {
            const outcome = await UnbanUser(
                getInfraction.infractionRecipientId,
                unbanScope
            );
            if (outcome.success) {
                scheduleDelete(infractionId);
            } else {
                scheduleRetry(infractionId);
            }
        }, banDelay);

        scheduledBans.set(infractionId, unbanTimer);
    } catch (e) {
        console.error("Failed to schedule unban: ", e);
        return null;
    }
};

const scheduleRetry = (infractionId: string) => {
    scheduleDelete(infractionId);
    const retryTimer = setTimeout(() => {
        scheduledBans.delete(infractionId);
        void ScheduleUnban(infractionId);
    }, 60_000);
    scheduledBans.set(infractionId, retryTimer);
};

const scheduleDelete = (infractionId: string) => {
    const timer = scheduledBans.get(infractionId);
    if (timer) {
        try {
            clearTimeout(timer);
        } catch (error) {
            console.warn(`Failed to clear scheduled unban timer ${infractionId}:`, error);
        }
    }
    scheduledBans.delete(infractionId);
};

/**
 * Cancel a pending scheduled unban timer. Call this when a ban is lifted early
 * (manual /unban, appeal accept, infraction removal) so the timer does not later
 * fire against an already-cleaned-up record.
 */
export const ClearScheduledUnban = (infractionId: string) => {
    scheduleDelete(infractionId);
};
