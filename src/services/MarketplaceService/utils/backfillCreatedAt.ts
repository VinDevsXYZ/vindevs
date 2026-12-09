import { Prisma, VindbDatabase } from "@utils/prisma";

const BACKFILL_COOLDOWN_MS = 15 * 60 * 1000;

let lastBackfillAttemptAt = 0;
let backfillInFlight: Promise<void> | null = null;

const shouldSkipBackfill = () => {
    // This repair only makes sense against a genuine external Mongo primary:
    // it uses raw commands ($exists/$type/pipeline updates) that the delegate
    // layer cannot express, and $runCommandRaw is intentionally a no-op in
    // VinDB local-only mode. VinDB itself normalizes DateTime fields and fills
    // defaults on its own rows, so there is nothing to backfill there.
    if (VindbDatabase.isLocalOnlyMode() || VindbDatabase.isInFailoverMode()) {
        return true;
    }

    const now = Date.now();
    return now - lastBackfillAttemptAt < BACKFILL_COOLDOWN_MS;
};

/**
 * Legacy VinDB records may have marketplace posts without createdAt.
 * Backfill them so Prisma stops throwing on DateTime fields.
 */
export const backfillMarketplaceCreatedAt = async () => {
    if (shouldSkipBackfill()) {
        return;
    }

    if (backfillInFlight) {
        await backfillInFlight;
        return;
    }

    lastBackfillAttemptAt = Date.now();
    backfillInFlight = (async () => {
        try {
            const now = new Date();
            await Prisma.$runCommandRaw({
                update: "MarketplacePost",
                updates: [
                    {
                        q: { createdAt: { $exists: false } },
                        u: { $set: { createdAt: now } },
                        multi: true,
                    },
                    {
                        q: { createdAt: null },
                        u: { $set: { createdAt: now } },
                        multi: true,
                    },
                    {
                        q: { createdAt: { $type: "string" } },
                        u: [
                            {
                                $set: {
                                    createdAt: { $toDate: "$createdAt" },
                                },
                            },
                        ],
                        multi: true,
                    },
                    {
                        q: { updatedAt: { $exists: false } },
                        u: [
                            {
                                $set: {
                                    updatedAt: { $ifNull: ["$createdAt", now] },
                                },
                            },
                        ],
                        multi: true,
                    },
                    {
                        q: { updatedAt: null },
                        u: [
                            {
                                $set: {
                                    updatedAt: { $ifNull: ["$createdAt", now] },
                                },
                            },
                        ],
                        multi: true,
                    },
                    {
                        q: { updatedAt: { $type: "string" } },
                        u: [
                            {
                                $set: {
                                    updatedAt: { $toDate: "$updatedAt" },
                                },
                            },
                        ],
                        multi: true,
                    },
                ],
            });
        } catch (error) {
            console.error("Failed to backfill marketplace timestamps:", error);
        } finally {
            backfillInFlight = null;
        }
    })();

    await backfillInFlight;
};
