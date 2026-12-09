// The CE workspace rail's badge counts.
//
// Moved out of src/routes/staff/events/_shell.ts in Phase 2 of
// docs/frontend-rebuild-plan.md: it is four database counts, and the view
// loaders need them while the shell that used to own them is deleted in
// Phase 3.

import { Prisma } from "@/utils/prisma";

export type CeShellCounts = {
    openRequests: number;
    activeEvents: number;
    openGiveaways: number;
    openPrizeTasks: number;
};

export const loadCeShellCounts = async (): Promise<CeShellCounts> => {
    const [openRequests, activeEvents, openGiveaways, openPrizeTasks] = await Promise.all([
        Prisma.ceRequest.count({ where: { status: { in: ["PENDING", "REVIEWED"] } } }),
        Prisma.ceEvent.count({
            where: {
                state: {
                    in: ["DRAFT", "SCHEDULED", "LIVE", "SUBMISSIONS_OPEN", "SUBMISSIONS_CLOSED", "VOTING"],
                },
            },
        }),
        Prisma.ceGiveaway.count({
            where: { status: { in: ["SUBMITTED", "UNDER_REVIEW", "APPROVED", "LIVE", "AWAITING_ACKNOWLEDGEMENT"] } },
        }),
        Prisma.cePrizeAward.count({ where: { status: { in: ["MANUAL_TASK", "FAILED"] } } }),
    ]);

    return { openRequests, activeEvents, openGiveaways, openPrizeTasks };
};
