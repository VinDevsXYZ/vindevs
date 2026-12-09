import { clearTimeout } from "long-timeout";
import { scheduledMutes } from "../state";

/**
 * Cancel a pending scheduled unmute timer. Call this whenever a mute is cleared
 * early (manual /unmute, appeal accept, infraction removal) so the in-memory
 * timer does not later fire and log a spurious automatic_unmute failure against
 * an already-deleted ActiveMute row.
 */
export const ClearScheduledMute = (infractionId: string) => {
    const timer = scheduledMutes.get(infractionId);
    if (timer) {
        try {
            clearTimeout(timer);
        } catch (error) {
            console.warn(
                `Failed to clear scheduled unmute timer ${infractionId}:`,
                error
            );
        }
    }
    scheduledMutes.delete(infractionId);
};
