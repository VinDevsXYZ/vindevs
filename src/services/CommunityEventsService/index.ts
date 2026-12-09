/**
 * Community Events (CE).
 *
 * The website is the system of record for events, submissions, voting,
 * giveaways and prizes; the Discord bot is the messenger. Surfaces import from
 * here rather than reaching into the individual modules.
 */

export * from "./definitions";
export * from "./access";
export * from "./audit";
export * from "./announce";
export * from "./membership";
export * from "./events";
export * from "./triggers";
export * from "./requests";
export * from "./submissions";
export * from "./voting";
export * from "./prizes";
export * from "./giveaways";
export * from "./calendar";
export * from "./metrics";
export * from "./privacy";

import { runGiveawayMaintenance } from "./giveaways";
import { runCeRetentionSweep } from "./privacy";
import { startCeScheduler, stopCeScheduler } from "./triggers";

let maintenanceTimer: NodeJS.Timeout | null = null;

const MAINTENANCE_INTERVAL_MS = 5 * 60 * 1000;
const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;
let lastRetentionRun = 0;

/**
 * Starts the two background loops CE needs: the per-minute trigger scheduler
 * that runs event timelines, and a slower loop that draws due giveaways and
 * enforces retention. Both are idempotent, so a double call is harmless.
 */
export const startCommunityEvents = () => {
    startCeScheduler();

    if (maintenanceTimer) return;

    const tick = async () => {
        try {
            await runGiveawayMaintenance();
        } catch (error) {
            console.warn("[ce] giveaway maintenance failed", error);
        }

        if (Date.now() - lastRetentionRun < RETENTION_INTERVAL_MS) return;
        lastRetentionRun = Date.now();
        try {
            await runCeRetentionSweep();
        } catch (error) {
            console.warn("[ce] retention sweep failed", error);
        }
    };

    maintenanceTimer = setInterval(tick, MAINTENANCE_INTERVAL_MS);
    maintenanceTimer.unref?.();
    void tick();
};

export const stopCommunityEvents = () => {
    stopCeScheduler();
    if (maintenanceTimer) {
        clearInterval(maintenanceTimer);
        maintenanceTimer = null;
    }
};
export * from "./shellCounts";
