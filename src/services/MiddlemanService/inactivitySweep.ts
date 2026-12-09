import { Prisma } from "@utils/prisma";
import { createUserNotification } from "@/services/UserNotificationService";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

/** Storage-cost policy: deal workspaces idle past this threshold are flagged
 *  for removal and every participant is warned. */
export const WORKSPACE_INACTIVITY_THRESHOLD_MS = 14 * 24 * 60 * 60 * 1000;
export const WORKSPACE_INACTIVITY_THRESHOLD_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

const toTime = (value: Date | string | null | undefined) =>
    value ? new Date(value).getTime() : 0;

/** A workspace is "active" when anything inside it moved: the case row
 *  itself, chat messages, workspace docs, file uploads, or task updates.
 *  Posting a message does not bump the case row, so the max across all of
 *  them is required (same derivation CaseService and dealHealth use). */
const resolveWorkspaceLastActivity = async (record: {
    id: string;
    updatedAt: Date;
}) => {
    const [lastMessage, lastDoc, lastFile, lastTask] = await Promise.all([
        Prisma.middlemanMessage.findFirst({
            where: { caseId: record.id },
            orderBy: { createdAt: "desc" },
            select: { createdAt: true },
        }),
        Prisma.middlemanWorkspaceDoc.findFirst({
            where: { caseId: record.id },
            orderBy: { updatedAt: "desc" },
            select: { updatedAt: true },
        }),
        Prisma.middlemanFile.findFirst({
            where: { caseId: record.id },
            orderBy: { uploadedAt: "desc" },
            select: { uploadedAt: true },
        }),
        Prisma.middlemanTask.findFirst({
            where: { caseId: record.id },
            orderBy: { updatedAt: "desc" },
            select: { updatedAt: true },
        }),
    ]);

    return Math.max(
        toTime(record.updatedAt),
        toTime(lastMessage?.createdAt),
        toTime(lastDoc?.updatedAt),
        toTime(lastFile?.uploadedAt),
        toTime(lastTask?.updatedAt)
    );
};

/** Warn every participant of a deal workspace that has been inactive for
 *  more than 14 days that it is scheduled for removal. Warnings repeat at
 *  most once per threshold window per user per case, tracked through the
 *  durable UserNotification rows themselves. The threshold is injectable
 *  for tests; production callers use the 14-day policy default. */
let inactivitySweepInFlight = false;

export const sweepMiddlemanWorkspaceInactivity = async (options?: {
    thresholdMs?: number;
}) => {
    if (inactivitySweepInFlight) {
        return { scanned: 0, inactive: 0, notificationsSent: 0 };
    }
    inactivitySweepInFlight = true;
    try {
        return await runWorkspaceInactivitySweep(options);
    } finally {
        inactivitySweepInFlight = false;
    }
};

const runWorkspaceInactivitySweep = async (options?: {
    thresholdMs?: number;
}) => {
    const thresholdMs = Math.max(
        1,
        options?.thresholdMs ?? WORKSPACE_INACTIVITY_THRESHOLD_MS
    );
    const now = Date.now();
    const cutoff = new Date(now - thresholdMs);

    // The case row bumps on any status/payment write, so updatedAt <= cutoff
    // is a cheap superset pre-filter; per-case activity is derived below.
    const candidates = await Prisma.middlemanCase.findMany({
        where: {
            status: { notIn: ["COMPLETED", "CANCELLED"] },
            updatedAt: { lte: cutoff },
        },
        select: {
            id: true,
            guildId: true,
            paymentStatus: true,
            requesterId: true,
            clientId: true,
            developerId: true,
            assignedMiddlemanId: true,
            updatedAt: true,
        },
    });

    let inactive = 0;
    let notificationsSent = 0;

    for (const record of candidates) {
        try {
            if (isHiddenGuildId(record.guildId)) continue;
            // Disputes are staff-managed; never threaten those with removal.
            const paymentStatus = String(record.paymentStatus ?? "")
                .trim()
                .toUpperCase();
            if (paymentStatus === "DISPUTED") continue;

            const lastActivity = await resolveWorkspaceLastActivity(record);
            if (lastActivity > cutoff.getTime()) continue;

            inactive += 1;
            const idleDays = Math.max(
                Math.floor(thresholdMs / DAY_MS),
                Math.floor((now - lastActivity) / DAY_MS)
            );
            const targetHref = `/cases/${record.id}`;
            const participants = new Set(
                [
                    record.clientId,
                    record.developerId,
                    record.requesterId,
                    record.assignedMiddlemanId,
                ].filter((value): value is string => Boolean(value))
            );

            for (const userId of participants) {
                // Manual dedupe against the durable notification rows: warn a
                // participant at most once per threshold window per case.
                // (Filtered in memory, VinDB equality filters on nullable
                // fields are unreliable.)
                const recent = await Prisma.userNotification
                    .findMany({
                        where: {
                            userId,
                            kind: "CASE_INACTIVITY_WARNING",
                            createdAt: {
                                gte: new Date(now - thresholdMs),
                            },
                        },
                        select: { targetHref: true },
                    })
                    .catch(() => []);
                if (recent.some((entry) => entry.targetHref === targetHref)) {
                    continue;
                }

                const created = await createUserNotification({
                    userId,
                    kind: "CASE_INACTIVITY_WARNING",
                    title: "Workspace scheduled for removal",
                    // Only real writes (chat, docs, tasks, files) reset the
                    // inactivity clock, the copy must not suggest that
                    // merely opening the page keeps the workspace.
                    body: `Your deal workspace (case ${record.id}) has been inactive for ${idleDays} days. Workspaces idle for more than ${WORKSPACE_INACTIVITY_THRESHOLD_DAYS} days are removed soon after, send a message or update a doc or task to keep it.`,
                    targetHref,
                    metadata: {
                        caseId: record.id,
                        idleDays,
                        thresholdDays: WORKSPACE_INACTIVITY_THRESHOLD_DAYS,
                        warnedAt: new Date(now).toISOString(),
                    },
                    dm: true,
                }).catch(() => null);
                if (created) notificationsSent += 1;
            }
        } catch (error) {
            console.warn(
                `Failed to process workspace inactivity for case ${record.id}:`,
                error
            );
        }
    }

    return {
        scanned: candidates.length,
        inactive,
        notificationsSent,
    };
};
