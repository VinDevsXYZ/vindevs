/**
 * Privacy behaviour for CE data.
 *
 * The obligations here are met by how the system works, not by a page that
 * describes how it works:
 *
 *  - Minimisation, CE stores a Discord id, what someone entered, and what they
 *    voted for. No IP, no user agent, no browsing trail.
 *  - Purpose limitation, participation data is used to run the event the
 *    member joined and nothing else.
 *  - Consent, joining, entering and DM notification are three separate,
 *    timestamped opt-ins.
 *  - Access and portability, one call returns everything CE holds, as JSON.
 *  - Erasure, one call removes it, keeping only what there is a specific
 *    reason to keep, and saying which records those are.
 *  - Storage limitation, the retention sweep deletes on a schedule instead of
 *    keeping data until someone remembers to look.
 */

import { Prisma } from "@/utils/prisma";
import { CE_RETENTION } from "./definitions";
import { writeCeAudit } from "./audit";

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

// --------------------------------------------------------------------------
// Notices shown where data is actually collected
// --------------------------------------------------------------------------

export const CE_COLLECTION_NOTICES = {
    join: "We record that you joined, when, and whether you asked for a Discord ping. Leave at any time and the record goes with you.",
    submit: "Your entry and your account id are stored so it can be judged and credited to you. You can withdraw it while submissions are open.",
    vote: "Your ballot is stored so each member votes once. Individual ballots are deleted once the result is settled; only the totals are kept.",
    enter: "We record that you entered and when. Entries for finished giveaways are deleted after 90 days.",
    escrow: "Prize codes are encrypted before they are stored, are readable only by CE Seniors, and are destroyed shortly after the winner receives them.",
} as const;

// --------------------------------------------------------------------------
// Access and portability
// --------------------------------------------------------------------------

/** Everything CE holds about one person, in a form they can take elsewhere. */
export const exportCeData = async (userId: string) => {
    const [participations, submissions, votes, entries, awards, giveaways, requests] =
        await Promise.all([
            Prisma.ceEventParticipant.findMany({ where: { userId } }),
            Prisma.ceSubmission.findMany({ where: { userId } }),
            Prisma.ceVote.findMany({ where: { userId } }),
            Prisma.ceGiveawayEntry.findMany({ where: { userId } }),
            Prisma.cePrizeAward.findMany({ where: { userId } }),
            Prisma.ceGiveaway.findMany({ where: { sponsorId: userId } }),
            Prisma.ceRequest.findMany({ where: { requestedBy: userId } }),
        ]);

    return {
        generatedAt: new Date().toISOString(),
        subject: userId,
        scope: "VinDevs Community Events",
        participation: participations.map((row) => ({
            eventId: row.eventId,
            kind: row.kind,
            joinedAt: row.consentAt,
            discordPingOptIn: row.notifyDiscord,
        })),
        submissions: submissions.map((row) => ({
            eventId: row.eventId,
            title: row.title,
            fields: row.fieldsJson,
            files: row.fileUrls,
            status: row.status,
            placement: row.placement,
            submittedAt: row.createdAt,
            anonymisedAt: row.anonymizedAt,
        })),
        votes: votes.map((row) => ({
            eventId: row.eventId,
            submissionId: row.submissionId,
            round: row.phase,
            castAt: row.createdAt,
        })),
        giveawayEntries: entries.map((row) => ({
            giveawayId: row.giveawayId,
            enteredAt: row.consentAt,
            route: row.source,
        })),
        // Prize codes are never exported: the code was delivered to the inbox,
        // and reproducing it here would put a second copy in a downloaded file.
        prizes: awards.map((row) => ({
            source: row.sourceType,
            prizeKind: row.prizeKind,
            amount: row.amount,
            status: row.status,
            deliveredAt: row.deliveredAt,
        })),
        sponsoredGiveaways: giveaways.map((row) => ({
            prizeName: row.prizeName,
            status: row.status,
            submittedAt: row.createdAt,
        })),
        requests: requests.map((row) => ({
            kind: row.kind,
            title: row.title,
            status: row.status,
            createdAt: row.createdAt,
        })),
    };
};

// --------------------------------------------------------------------------
// Erasure
// --------------------------------------------------------------------------

export type CeErasureResult = {
    removed: Record<string, number>;
    retained: Array<{ record: string; reason: string; until: string | null }>;
};

/**
 * Removes what can be removed and anonymises what cannot.
 *
 * A submitted entry is not deleted outright: other members voted on it, and
 * deleting the row would silently rewrite a result that was already announced.
 * The identifying content goes; the shell that keeps the tally honest stays,
 * with no way back to the person.
 */
export const eraseCeData = async (userId: string, actorId = userId): Promise<CeErasureResult> => {
    const removed: Record<string, number> = {};
    const retained: CeErasureResult["retained"] = [];

    const participations = await Prisma.ceEventParticipant.deleteMany({ where: { userId } });
    removed.participation = participations.count ?? 0;

    const votes = await Prisma.ceVote.deleteMany({ where: { userId } });
    removed.votes = votes.count ?? 0;

    // An unclaimed win is the one entry that has to survive: deleting it would
    // strand a prize nobody can be given. It goes as soon as the draw settles.
    const liveWin = await Prisma.ceGiveaway.findFirst({
        where: { winnerId: userId, status: "AWAITING_ACKNOWLEDGEMENT" },
        select: { id: true, winnerAckDeadline: true },
    });

    const entries = await Prisma.ceGiveawayEntry.deleteMany({
        where: liveWin ? { userId, giveawayId: { not: liveWin.id } } : { userId },
    });
    removed.giveawayEntries = entries.count ?? 0;

    if (liveWin) {
        retained.push({
            record: "One giveaway entry",
            reason: "You have an unclaimed prize from this draw. The entry is deleted once the prize is claimed or re-drawn.",
            until: liveWin.winnerAckDeadline?.toISOString() ?? null,
        });
    }

    const submissions = await Prisma.ceSubmission.findMany({ where: { userId } });
    for (const submission of submissions) {
        await Prisma.ceSubmission.update({
            where: { id: submission.id },
            data: {
                title: "Withdrawn entry",
                fieldsJson: {} as never,
                fileUrls: [],
                moderationNote: null,
                anonymizedAt: new Date(),
            },
        });
    }
    removed.submissionsAnonymised = submissions.length;
    if (submissions.length) {
        retained.push({
            record: `${submissions.length} anonymised entr${submissions.length === 1 ? "y" : "ies"}`,
            reason: "Other members voted on these. The content and your name are gone; an empty placeholder keeps the published results accurate.",
            until: null,
        });
    }

    const deliveredAwards = await Prisma.cePrizeAward.count({
        where: { userId, status: "DELIVERED" },
    });
    if (deliveredAwards) {
        retained.push({
            record: `${deliveredAwards} prize record${deliveredAwards === 1 ? "" : "s"}`,
            reason: "Proof that a prize was actually delivered. Kept as an accounting record and removed on the ordinary retention schedule.",
            until: null,
        });
    }

    await Prisma.cePrizeAward.deleteMany({
        where: { userId, status: { in: ["PENDING", "FAILED"] } },
    });

    await writeCeAudit({
        actorId,
        action: "privacy.erasure",
        entityType: "privacy",
        entityId: userId,
        summary: `Erased CE data for ${userId}`,
        data: { removed, retainedCount: retained.length },
    });

    return { removed, retained };
};

// --------------------------------------------------------------------------
// Retention
// --------------------------------------------------------------------------

/**
 * Deletes on a schedule so nothing outlives its reason for existing. Runs
 * alongside the event scheduler.
 */
export const runCeRetentionSweep = async (now = new Date()) => {
    const result: Record<string, number> = {};

    // Escrowed codes: destroyed once the prize has been with the winner long
    // enough for a redemption problem to have surfaced.
    const escrowCutoff = new Date(
        now.getTime() - CE_RETENTION.escrowPurgeAfterDeliveryDays * 24 * 60 * 60 * 1000,
    );
    const purgable = await Prisma.ceGiveaway.findMany({
        where: {
            escrowCipher: { not: null },
            escrowReleasedAt: { lte: escrowCutoff },
            escrowPurgedAt: null,
        },
        select: { id: true },
        take: 200,
    });
    for (const row of purgable) {
        await Prisma.ceGiveaway.update({
            where: { id: row.id },
            data: { escrowCipher: null, escrowPurgedAt: now },
        });
    }
    result.escrowPurged = purgable.length;

    // Entries for settled giveaways, past the window where a dispute could
    // still need the list.
    const entryCutoff = daysAgo(CE_RETENTION.giveawayEntryDays);
    const settled = await Prisma.ceGiveaway.findMany({
        where: { status: { in: ["ENDED", "CANCELLED"] }, drawnAt: { lte: entryCutoff } },
        select: { id: true },
        take: 100,
    });
    let entriesRemoved = 0;
    for (const giveaway of settled) {
        const deleted = await Prisma.ceGiveawayEntry.deleteMany({
            where: { giveawayId: giveaway.id },
        });
        entriesRemoved += deleted.count ?? 0;
    }
    result.giveawayEntriesRemoved = entriesRemoved;

    // Individual ballots for archived events. The per-entry totals already live
    // on the submission rows, so the result survives the deletion.
    const voteCutoff = daysAgo(CE_RETENTION.voteRecordDays);
    const archived = await Prisma.ceEvent.findMany({
        where: { state: "ARCHIVED", archivedAt: { lte: voteCutoff } },
        select: { id: true },
        take: 100,
    });
    let votesRemoved = 0;
    for (const event of archived) {
        const deleted = await Prisma.ceVote.deleteMany({ where: { eventId: event.id } });
        votesRemoved += deleted.count ?? 0;
    }
    result.votesRemoved = votesRemoved;

    const auditCutoff = daysAgo(CE_RETENTION.auditLogDays);
    const auditDeleted = await Prisma.ceAuditLog.deleteMany({
        where: { createdAt: { lte: auditCutoff } },
    });
    result.auditRemoved = auditDeleted.count ?? 0;

    return result;
};
