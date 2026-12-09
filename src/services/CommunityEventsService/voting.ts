/**
 * Two-phase voting.
 *
 * Phase 1 narrows the pool: staff and premium members vote on everything that
 * was submitted. Phase 2 puts the shortlist in front of the whole community.
 * Game jams skip phase 1 entirely and go to a judge panel instead.
 *
 * Running totals exist from the first ballot but are not readable by anyone
 * until the host closes voting, a visible tally turns the second half of a
 * contest into a bandwagon.
 */

import { Prisma } from "@/utils/prisma";
import { assertCe, isCeSeniorOrAbove, type CeAccess } from "./access";
import { writeCeAudit } from "./audit";
import { refreshEventCounters, requireEvent } from "./events";
import { resolveMembership } from "./membership";
import { awardPrize } from "./prizes";
import { notifyCeAudience, postCeAnnouncement, resolveEventAudience } from "./announce";
import type { CePrizeKind } from "./definitions";

export type CeVotePhase = "STAFF_PREMIUM" | "PUBLIC" | "JUDGE";

type EventLike = Awaited<ReturnType<typeof requireEvent>>;

// --------------------------------------------------------------------------
// Phase resolution
// --------------------------------------------------------------------------

/**
 * The phase is derived from the data rather than stored, so it cannot drift out
 * of step with the shortlist that defines it.
 */
export const resolveVotingPhase = async (event: EventLike): Promise<CeVotePhase | null> => {
    if (event.state !== "VOTING") return null;

    const shortlisted = await Prisma.ceSubmission.count({
        where: { eventId: event.id, status: { in: ["SHORTLISTED", "WINNER"] } },
    });

    if (shortlisted > 0) return "PUBLIC";
    return event.judgePanelOnly ? "JUDGE" : "STAFF_PREMIUM";
};

export const votableSubmissions = async (event: EventLike, phase: CeVotePhase) => {
    if (phase === "PUBLIC") {
        return Prisma.ceSubmission.findMany({
            where: { eventId: event.id, status: { in: ["SHORTLISTED", "WINNER"] } },
            orderBy: { createdAt: "asc" },
        });
    }
    return Prisma.ceSubmission.findMany({
        where: { eventId: event.id, status: "APPROVED" },
        orderBy: { createdAt: "asc" },
    });
};

const votesAllowed = (event: EventLike, phase: CeVotePhase) =>
    phase === "PUBLIC" ? event.publicVotesPerUser : event.staffVotesPerUser;

// --------------------------------------------------------------------------
// Eligibility
// --------------------------------------------------------------------------

export type CeVoteEligibility = {
    phase: CeVotePhase | null;
    eligible: boolean;
    reason: string | null;
    votesAllowed: number;
    votesUsed: number;
};

export const resolveVoteEligibility = async (
    userId: string | null,
    event: EventLike,
): Promise<CeVoteEligibility> => {
    const phase = await resolveVotingPhase(event);
    if (!phase) {
        return { phase: null, eligible: false, reason: "Voting is not open.", votesAllowed: 0, votesUsed: 0 };
    }
    if (!userId) {
        return { phase, eligible: false, reason: "Sign in to vote.", votesAllowed: 0, votesUsed: 0 };
    }

    const membership = await resolveMembership(userId);
    const allowed = votesAllowed(event, phase);
    const used = await Prisma.ceVote.count({ where: { eventId: event.id, phase, userId } });

    if (phase === "JUDGE") {
        const isJudge = event.hostId === userId || event.coHostIds.includes(userId);
        return {
            phase,
            eligible: isJudge,
            reason: isJudge ? null : "This round is scored by the judge panel.",
            votesAllowed: allowed,
            votesUsed: used,
        };
    }

    if (phase === "STAFF_PREMIUM") {
        const eligible = membership.isStaff || membership.isPremium;
        return {
            phase,
            eligible,
            reason: eligible ? null : "The shortlist round is voted by staff and premium members.",
            votesAllowed: allowed,
            votesUsed: used,
        };
    }

    return {
        phase,
        eligible: membership.isVerified,
        reason: membership.isVerified ? null : "Link your Roblox account to vote.",
        votesAllowed: allowed,
        votesUsed: used,
    };
};

// --------------------------------------------------------------------------
// Casting
// --------------------------------------------------------------------------

/** Recomputes from the ballots rather than incrementing, so a retraction, a
 *  double submit and a replay all converge on the same number. */
const recountSubmission = async (submissionId: string) => {
    const [staffVotes, publicVotes] = await Promise.all([
        Prisma.ceVote.count({
            where: { submissionId, phase: { in: ["STAFF_PREMIUM", "JUDGE"] } },
        }),
        Prisma.ceVote.count({ where: { submissionId, phase: "PUBLIC" } }),
    ]);

    await Prisma.ceSubmission.update({
        where: { id: submissionId },
        data: {
            staffScore: Math.max(0, staffVotes),
            publicScore: Math.max(0, publicVotes),
        },
    });
};

export const castVote = async (userId: string, eventId: string, submissionId: string) => {
    const event = await requireEvent(eventId);
    const eligibility = await resolveVoteEligibility(userId, event);

    assertCe(eligibility.phase, "Voting is not open for this event.", 409, "CE_VOTING_CLOSED");
    assertCe(eligibility.eligible, eligibility.reason ?? "You cannot vote in this round.", 403, "CE_VOTE_DENIED");

    const submission = await Prisma.ceSubmission.findUnique({ where: { id: submissionId } });
    assertCe(submission && submission.eventId === eventId, "That entry is not in this event.", 404);
    assertCe(submission!.userId !== userId, "You cannot vote for your own entry.", 403, "CE_SELF_VOTE");

    const valid =
        eligibility.phase === "PUBLIC"
            ? ["SHORTLISTED", "WINNER"].includes(submission!.status)
            : submission!.status === "APPROVED";
    assertCe(valid, "That entry is not in this voting round.", 409);

    const existing = await Prisma.ceVote.findUnique({
        where: {
            eventId_phase_userId_submissionId: {
                eventId,
                phase: eligibility.phase!,
                userId,
                submissionId,
            },
        },
    });

    if (existing) {
        // A second click on the same entry is a retraction, which is the
        // behaviour people expect from a toggle.
        await Prisma.ceVote.delete({ where: { id: existing.id } });
        await recountSubmission(submissionId);
        await refreshEventCounters(eventId);
        return { voted: false, votesUsed: eligibility.votesUsed - 1 };
    }

    assertCe(
        eligibility.votesUsed < eligibility.votesAllowed,
        `You have used all ${eligibility.votesAllowed} of your votes in this round.`,
        409,
        "CE_VOTE_LIMIT",
    );

    await Prisma.ceVote.create({
        data: { eventId, submissionId, userId, phase: eligibility.phase! },
    });

    await recountSubmission(submissionId);
    await refreshEventCounters(eventId);
    return { voted: true, votesUsed: eligibility.votesUsed + 1 };
};

export const listMyVotes = async (userId: string, eventId: string, phase: CeVotePhase) =>
    Prisma.ceVote.findMany({ where: { userId, eventId, phase }, select: { submissionId: true } });

// --------------------------------------------------------------------------
// Closing phase 1
// --------------------------------------------------------------------------

/**
 * Cuts the pool down to the shortlist and opens the public round. Ties at the
 * cut line are all kept: dropping one of two equal entries because of row order
 * is the kind of arbitrary result that ends up in a ticket.
 */
export const closeShortlistPhase = async (access: CeAccess, eventId: string) => {
    const event = await requireEvent(eventId);
    assertCe(
        isCeSeniorOrAbove(access) || event.hostId === access.userId,
        "The host or a CE Senior closes the shortlist round.",
        403,
    );
    assertCe(event.state === "VOTING", "The event is not in its voting stage.", 409);

    const phase = await resolveVotingPhase(event);
    assertCe(phase !== "PUBLIC", "The public round has already started.", 409);

    const candidates = await Prisma.ceSubmission.findMany({
        where: { eventId, status: "APPROVED" },
        orderBy: [{ staffScore: "desc" }, { createdAt: "asc" }],
    });
    assertCe(candidates.length > 0, "There are no approved entries to shortlist.", 409);

    const cutoffIndex = Math.min(event.shortlistSize, candidates.length) - 1;
    const cutoffScore = candidates[cutoffIndex]?.staffScore ?? 0;
    const shortlist = candidates.filter(
        (entry, index) => index <= cutoffIndex || entry.staffScore === cutoffScore,
    );

    for (const entry of shortlist) {
        await Prisma.ceSubmission.update({
            where: { id: entry.id },
            data: { status: "SHORTLISTED", shortlistedAt: new Date() },
        });
    }

    await writeCeAudit({
        actorId: access.userId,
        action: "event.shortlisted",
        entityType: "event",
        entityId: eventId,
        summary: `Shortlisted ${shortlist.length} of ${candidates.length} entries`,
        data: { shortlistSize: event.shortlistSize, cutoffScore },
    });

    return { shortlisted: shortlist.length, of: candidates.length };
};

// --------------------------------------------------------------------------
// Results
// --------------------------------------------------------------------------

export type CeTallyRow = {
    submissionId: string;
    title: string;
    userId: string;
    staffScore: number;
    publicScore: number;
    status: string;
    placement: number | null;
};

export const tallyEvent = async (eventId: string): Promise<CeTallyRow[]> => {
    const rows = await Prisma.ceSubmission.findMany({
        where: { eventId, status: { in: ["APPROVED", "SHORTLISTED", "WINNER"] } },
        orderBy: [{ publicScore: "desc" }, { staffScore: "desc" }, { createdAt: "asc" }],
    });

    return rows.map((row) => ({
        submissionId: row.id,
        title: row.title,
        userId: row.userId,
        staffScore: row.staffScore,
        publicScore: row.publicScore,
        status: row.status,
        placement: row.placement,
    }));
};

/** Tallies are only readable once the host has closed voting. */
export const resultsVisible = (
    event: EventLike,
    viewer: { isCeStaff: boolean } | null,
) => Boolean(event.resultsRevealedAt) || Boolean(viewer?.isCeStaff);

/**
 * Confirms the winners, releases their prizes, tells everyone who entered, and
 * posts the winner announcement. This is the one call that turns a tally into
 * an outcome, so it does all four or none of them.
 */
export const confirmWinners = async (
    access: CeAccess,
    eventId: string,
    placements: Array<{ submissionId: string; placement: number }>,
) => {
    const event = await requireEvent(eventId);
    assertCe(
        isCeSeniorOrAbove(access),
        "Winners are confirmed by a CE Senior or Management.",
        403,
        "CE_CONFIRM_DENIED",
    );
    assertCe(placements.length > 0, "Select at least one winner.", 400);
    assertCe(
        placements.length <= event.winnersCount,
        `This event is set to ${event.winnersCount} winner(s).`,
        400,
    );

    const submissions = await Prisma.ceSubmission.findMany({
        where: { id: { in: placements.map((row) => row.submissionId) } },
    });
    assertCe(
        submissions.length === placements.length,
        "One of the selected entries no longer exists.",
        404,
    );
    assertCe(
        submissions.every((row) => row.eventId === eventId),
        "An entry from another event was selected.",
        400,
    );

    const awarded = [];
    for (const { submissionId, placement } of placements) {
        const submission = submissions.find((row) => row.id === submissionId)!;

        await Prisma.ceSubmission.update({
            where: { id: submissionId },
            data: { status: "WINNER", placement },
        });

        const award = await awardPrize({
            sourceType: "EVENT",
            eventId,
            userId: submission.userId,
            prizeKind: event.prizeKind as CePrizeKind,
            amount: event.prizeAmount,
            placement,
            label: `${event.title}, place ${placement}`,
            targetHref: `/events/${event.slug}`,
            actorId: access.userId,
        });
        awarded.push(award);
    }

    const updated = await Prisma.ceEvent.update({
        where: { id: eventId },
        data: {
            resultsRevealedAt: event.resultsRevealedAt ?? new Date(),
            ...(event.state === "VOTING" || event.state === "LIVE" ? { state: "ENDED" } : {}),
        },
    });

    const audience = await resolveEventAudience(eventId, "ENTRANTS");
    await notifyCeAudience({
        userIds: audience.userIds,
        dmUserIds: audience.dmUserIds,
        kind: "CE_WINNERS_ANNOUNCED",
        title: `${event.title}: winners announced`,
        body: "Results are live on the event page.",
        targetHref: `/events/${event.slug}`,
    });

    const winnerLines = placements
        .sort((a, b) => a.placement - b.placement)
        .map((row) => {
            const submission = submissions.find((entry) => entry.id === row.submissionId)!;
            return `**${row.placement}.** <@${submission.userId}> - ${submission.title}`;
        })
        .join("\n");

    await postCeAnnouncement({
        channelId: event.discordChannelId,
        markdown: `Results are in for **${event.title}**.\n\n${winnerLines}`,
        linkPath: `/events/${event.slug}`,
    });

    await writeCeAudit({
        actorId: access.userId,
        action: "event.winners_confirmed",
        entityType: "event",
        entityId: eventId,
        summary: `Confirmed ${placements.length} winner(s) for "${event.title}"`,
        data: { placements },
    });

    return { event: updated, awards: awarded };
};
