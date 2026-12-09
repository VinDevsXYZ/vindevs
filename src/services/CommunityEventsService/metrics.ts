/**
 * CE metrics.
 *
 * Aggregates are computed by reading rows and folding them here rather than in
 * the database: the store this runs on has no aggregation pipeline, and the CE
 * collections are small enough that the honest read is also the fast one.
 */

import { Prisma } from "@/utils/prisma";
import { CE_ACTIVE_STATES } from "./definitions";
import { monthKey, shiftMonth } from "./calendar";

export type CeMetrics = {
    events: {
        total: number;
        active: number;
        archived: number;
        thisMonth: number;
        lastMonth: number;
    };
    participation: {
        participants: number;
        preRegistered: number;
        submissions: number;
        votes: number;
    };
    giveaways: {
        live: number;
        awaitingReview: number;
        entries: number;
        delivered: number;
    };
    prizes: {
        delivered: number;
        openTasks: number;
        failed: number;
        vinylsPaid: number;
        vinTokensPaid: number;
    };
    queue: {
        pending: number;
        reviewed: number;
    };
};

export const getCeMetrics = async (now = new Date()): Promise<CeMetrics> => {
    const thisMonth = monthKey(now);
    const lastMonth = shiftMonth(thisMonth, -1);

    const [events, participants, submissions, votes, giveaways, entries, awards, requests] =
        await Promise.all([
            Prisma.ceEvent.findMany({
                select: { state: true, cycleMonth: true },
                take: 2000,
            }),
            Prisma.ceEventParticipant.findMany({
                where: { withdrawnAt: null },
                select: { kind: true },
                take: 20000,
            }),
            Prisma.ceSubmission.count({ where: { status: { not: "WITHDRAWN" } } }),
            Prisma.ceVote.count(),
            Prisma.ceGiveaway.findMany({ select: { status: true }, take: 2000 }),
            Prisma.ceGiveawayEntry.count(),
            Prisma.cePrizeAward.findMany({
                select: { status: true, prizeKind: true, amount: true },
                take: 5000,
            }),
            Prisma.ceRequest.findMany({ select: { status: true }, take: 2000 }),
        ]);

    const paidOfKind = (kind: string) =>
        awards
            .filter((row) => row.status === "DELIVERED" && row.prizeKind === kind)
            .reduce((sum, row) => sum + (row.amount ?? 0), 0);

    return {
        events: {
            total: events.length,
            active: events.filter((row) => CE_ACTIVE_STATES.includes(row.state as never)).length,
            archived: events.filter((row) => row.state === "ARCHIVED").length,
            thisMonth: events.filter((row) => row.cycleMonth === thisMonth).length,
            lastMonth: events.filter((row) => row.cycleMonth === lastMonth).length,
        },
        participation: {
            participants: participants.filter((row) => row.kind === "PARTICIPANT").length,
            preRegistered: participants.filter((row) => row.kind === "PRE_REGISTERED").length,
            submissions,
            votes,
        },
        giveaways: {
            live: giveaways.filter((row) => row.status === "LIVE").length,
            awaitingReview: giveaways.filter((row) =>
                ["SUBMITTED", "UNDER_REVIEW"].includes(row.status),
            ).length,
            entries,
            delivered: giveaways.filter((row) => row.status === "ENDED").length,
        },
        prizes: {
            delivered: awards.filter((row) => row.status === "DELIVERED").length,
            openTasks: awards.filter((row) => row.status === "MANUAL_TASK").length,
            failed: awards.filter((row) => row.status === "FAILED").length,
            vinylsPaid: paidOfKind("VINYLS"),
            vinTokensPaid: paidOfKind("VINTOKENS"),
        },
        queue: {
            pending: requests.filter((row) => row.status === "PENDING").length,
            reviewed: requests.filter((row) => row.status === "REVIEWED").length,
        },
    };
};

/** Per-event numbers for the archived record and the metrics table. */
export const getEventMetrics = async (eventId: string) => {
    const [event, submissions, votes, awards] = await Promise.all([
        Prisma.ceEvent.findUnique({ where: { id: eventId } }),
        Prisma.ceSubmission.findMany({ where: { eventId }, select: { status: true } }),
        Prisma.ceVote.findMany({ where: { eventId }, select: { phase: true } }),
        Prisma.cePrizeAward.findMany({ where: { eventId }, select: { status: true } }),
    ]);

    return {
        event,
        submissions: {
            total: submissions.length,
            approved: submissions.filter((row) => row.status === "APPROVED").length,
            shortlisted: submissions.filter((row) => row.status === "SHORTLISTED").length,
            rejected: submissions.filter((row) => row.status === "REJECTED").length,
            winners: submissions.filter((row) => row.status === "WINNER").length,
        },
        votes: {
            total: votes.length,
            shortlistRound: votes.filter((row) => row.phase !== "PUBLIC").length,
            publicRound: votes.filter((row) => row.phase === "PUBLIC").length,
        },
        prizes: {
            total: awards.length,
            delivered: awards.filter((row) => row.status === "DELIVERED").length,
            outstanding: awards.filter((row) => row.status !== "DELIVERED").length,
        },
    };
};
